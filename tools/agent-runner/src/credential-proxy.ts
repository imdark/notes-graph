/**
 * A local HTTPS proxy that puts real API keys into a run's requests, so the
 * run itself holds only a placeholder (credential-policy.ts). One proxy is
 * shared by the runner's runs; each run signs in to it with its own
 * credentials (HTTPS_PROXY=http://<run>:<token>@127.0.0.1:<port>), which
 * stop working when the run ends.
 *
 * For a CONNECT to a host with a secret, the proxy ends the run's TLS with a
 * certificate from its own CA (NODE_EXTRA_CA_CERTS), reads the secret, sets
 * the header and sends the request on over TLS to the real host. A host with
 * a tunnel-only rule is tunnelled untouched. It refuses rather than guesses:
 * 407 for a run it doesn't know, 403 for a host no rule allows, 503 when the
 * secret can't be read, 502 when the host can't be reached.
 *
 * By itself nothing makes a run use the proxy: a process that ignores
 * HTTPS_PROXY goes straight out. RUNNER_ISOLATE=1 (start.sh, agent-user.ts)
 * closes that on Linux: runs get their own user, and a firewall rule lets
 * that user reach only this proxy. NotesGraph and OmniSeek, plain HTTP next
 * door, then go through it too (`forwardHttp`).
 */
import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  request as httpRequest,
  type Server,
  type ServerResponse,
} from 'node:http';
import { Agent, request as httpsRequest } from 'node:https';
import { connect as netConnect, type Socket } from 'node:net';
import { join } from 'node:path';
import {
  type ConnectionOptions,
  createSecureContext,
  type SecureContext,
  TLSSocket,
} from 'node:tls';
import { promisify } from 'node:util';

import {
  type CredentialPolicy,
  type CredentialRule,
  injectSecret,
  matchRule,
  normalizeHost,
  placeholderEnv,
} from './credential-policy';

const exec = promisify(execFile);

/** Reads a rule's secret; throws when it can't. */
export type SecretReader = (rule: CredentialRule) => Promise<string>;

/**
 * Secrets from the macOS Keychain, through `security`: the generic password
 * whose service is the rule's `keychain` (and account, if given).
 */
export const keychainReader: SecretReader = async rule => {
  const args = ['find-generic-password', '-s', rule.keychain!];
  if (rule.account) args.push('-a', rule.account);
  args.push('-w');
  const { stdout } = await exec('security', args, { timeout: 10_000 });
  const secret = stdout.replace(/\n$/, '');
  if (!secret) throw new Error(`Keychain item ${rule.keychain} is empty`);
  return secret;
};

/** Secrets from this process's environment, for rules with `env`. */
export const envReader =
  (env: Record<string, string | undefined>): SecretReader =>
  async rule => {
    const secret = env[rule.env!]?.trim();
    if (!secret) throw new Error(`${rule.env} is not set`);
    return secret;
  };

/** Each rule's secret from wherever the rule says it is. */
export const secretReader =
  (env: Record<string, string | undefined>): SecretReader =>
  rule =>
    rule.env ? envReader(env)(rule) : keychainReader(rule);

/** Keeps each secret a minute, so a busy run doesn't spawn `security` per call. */
export function cachedReader(read: SecretReader, ttlMs = 60_000): SecretReader {
  const cache = new Map<string, { secret: string; until: number }>();
  return async rule => {
    const key = `${rule.env ?? ''}\0${rule.keychain ?? ''}\0${rule.account ?? ''}`;
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return hit.secret;
    const secret = await read(rule);
    cache.set(key, { secret, until: Date.now() + ttlMs });
    return secret;
  };
}

const CA_CONF = `[req]
distinguished_name = dn
[dn]
[v3_ca]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
`;

const leafExt = (host: string) => `basicConstraints = CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:${host}
authorityKeyIdentifier = keyid
`;

/**
 * The proxy's CA and the certificates it signs per host, made with `openssl`
 * and kept in `dir` (mode 0700) so runs keep trusting the same CA.
 */
export class CertAuthority {
  readonly caPath: string;
  private readonly contexts = new Map<string, Promise<SecureContext>>();
  private ready: Promise<void> | null = null;

  constructor(private readonly dir: string) {
    this.caPath = join(dir, 'ca.pem');
  }

  private openssl(args: string[]) {
    return exec('openssl', args, { cwd: this.dir, timeout: 30_000 });
  }

  /** Makes the CA and the key every host certificate shares, if not there. */
  ensure(): Promise<void> {
    this.ready ??= (async () => {
      await mkdir(join(this.dir, 'hosts'), { recursive: true, mode: 0o700 });
      await chmod(this.dir, 0o700);
      if (!existsSync(join(this.dir, 'ca.key')) || !existsSync(this.caPath)) {
        await writeFile(join(this.dir, 'ca.cnf'), CA_CONF);
        await this.openssl(['genrsa', '-out', 'ca.key', '2048']);
        await this.openssl([
          'req', '-x509', '-new', '-key', 'ca.key', '-sha256',
          '-days', '3650', '-subj', '/CN=NotesGraph agent credential proxy',
          '-config', 'ca.cnf', '-extensions', 'v3_ca', '-out', 'ca.pem',
        ]); // prettier-ignore
      }
      if (!existsSync(join(this.dir, 'host.key'))) {
        await this.openssl(['genrsa', '-out', 'host.key', '2048']);
      }
      await chmod(join(this.dir, 'ca.key'), 0o600);
      await chmod(join(this.dir, 'host.key'), 0o600);
    })();
    return this.ready;
  }

  /** The TLS context that presents a certificate for `host`. */
  contextFor(host: string): Promise<SecureContext> {
    const name = normalizeHost(host);
    if (!/^[a-z0-9.-]+$/.test(name)) {
      return Promise.reject(new Error(`not a host name: ${host}`));
    }
    let context = this.contexts.get(name);
    if (!context) {
      context = this.issue(name);
      this.contexts.set(name, context);
      context.catch(() => this.contexts.delete(name));
    }
    return context;
  }

  private async issue(host: string): Promise<SecureContext> {
    await this.ensure();
    const base = join('hosts', host);
    const cert = join(this.dir, `${base}.pem`);
    if (!existsSync(cert)) {
      await writeFile(join(this.dir, `${base}.ext`), leafExt(host));
      await this.openssl([
        'req', '-new', '-key', 'host.key', '-subj', `/CN=${host}`,
        '-config', 'ca.cnf', '-out', `${base}.csr`,
      ]); // prettier-ignore
      await this.openssl([
        'x509', '-req', '-in', `${base}.csr`, '-CA', 'ca.pem', '-CAkey', 'ca.key',
        '-set_serial', `0x${randomBytes(12).toString('hex')}`, '-days', '397',
        '-sha256', '-extfile', `${base}.ext`, '-out', `${base}.pem`,
      ]); // prettier-ignore
    }
    return createSecureContext({
      key: await readFile(join(this.dir, 'host.key')),
      cert: await readFile(cert),
    });
  }
}

/** A run signed in to the proxy. */
export interface ProxyRun {
  /** What the run's env needs: the proxy, its CA, the placeholders. */
  env: Record<string, string>;
  /** Ends the run's access; its credentials are refused from now on. */
  dispose(): void;
}

interface RunEntry {
  id: string;
  token: Buffer;
  say: (line: string) => void;
}

interface Intercepted {
  run: RunEntry;
  rule: CredentialRule;
  host: string;
  port: number;
}

export interface CredentialProxyOptions {
  policy: CredentialPolicy;
  /** Where the CA lives. */
  dir: string;
  readSecret: SecretReader;
  /** The runner's own log. */
  log?: (line: string) => void;
  /** The port to listen on, when a firewall rule names it; any by default. */
  port?: number;
  /**
   * Where to put a copy of the CA's certificate for runs to read, when `dir`
   * is closed to them.
   */
  publicCa?: string;
  /** Forward plain HTTP to hosts with a tunnel-only rule, not just HTTPS. */
  forwardHttp?: boolean;
  /** Extra TLS options for calls to the real hosts; tests trust their own CA. */
  upstreamTls?: ConnectionOptions;
}

// Headers about this hop, not the request; never forwarded.
const HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'upgrade',
]);

const endToEnd = (headers: IncomingHttpHeaders): IncomingHttpHeaders =>
  Object.fromEntries(Object.entries(headers).filter(([key]) => !HOP.has(key)));

function refuse(socket: Socket, status: number, reason: string, extra = '') {
  if (socket.destroyed) return;
  const body = `credential proxy: ${reason}\n`;
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\n${extra}Content-Type: text/plain\r\n` +
      `Content-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`
  );
}

function answer(res: ServerResponse, status: number, reason: string) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'text/plain', Connection: 'close' });
  res.end(`credential proxy: ${reason}\n`);
}

/** `host:port` from a CONNECT target, IPv6 brackets dropped. */
function authority(target: string): { host: string; port: number } | null {
  const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(target);
  if (!m) return null;
  const port = Number(m[2]);
  if (!port || port > 65535) return null;
  return { host: normalizeHost(m[1]), port };
}

export class CredentialProxy {
  private server: Server | null = null;
  /** Serves the requests inside intercepted TLS; never listens itself. */
  private readonly inner: Server;
  private readonly runs = new Map<string, RunEntry>();
  private readonly intercepted = new WeakMap<Socket, Intercepted>();
  private readonly sockets = new Set<Socket>();
  private readonly upstreamAgent = new Agent({ keepAlive: true });
  readonly ca: CertAuthority;
  private port = 0;

  constructor(private readonly opts: CredentialProxyOptions) {
    this.ca = new CertAuthority(opts.dir);
    this.inner = createServer((req, res) => void this.forward(req, res));
  }

  private get caPath() {
    return this.opts.publicCa ?? this.ca.caPath;
  }

  get url() {
    return `http://127.0.0.1:${this.port}`;
  }

  async start(): Promise<void> {
    await this.ca.ensure();
    if (this.opts.publicCa) {
      await writeFile(this.opts.publicCa, await readFile(this.ca.caPath));
      await chmod(this.opts.publicCa, 0o644);
    }
    const server = createServer((req, res) => {
      if (this.opts.forwardHttp) this.plain(req, res);
      else
        answer(res, 403, 'only HTTPS through CONNECT goes through this proxy');
    });
    server.on('connect', (req, socket: Socket, head) =>
      this.connect(req, socket, head)
    );
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.opts.port ?? 0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    this.port = typeof address === 'object' && address ? address.port : 0;
    this.server = server;
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    const closed = new Promise<void>(resolve => server.close(() => resolve()));
    // CONNECTed sockets leave the server's books; they are ended here.
    for (const socket of this.sockets) socket.destroy();
    server.closeAllConnections();
    this.upstreamAgent.destroy();
    await closed;
  }

  /** Signs a run in: what its env needs to go through the proxy. */
  register(runId: string, say: (line: string) => void = () => {}): ProxyRun {
    if (!this.server) throw new Error('credential proxy is not started');
    const token = randomBytes(24).toString('hex');
    const entry = { id: runId, token: Buffer.from(token), say };
    this.runs.set(runId, entry);
    const proxy = `http://${encodeURIComponent(runId)}:${token}@127.0.0.1:${this.port}`;
    return {
      env: {
        HTTPS_PROXY: proxy,
        https_proxy: proxy,
        ...(this.opts.forwardHttp
          ? {
              HTTP_PROXY: proxy,
              http_proxy: proxy,
              // Node and Yarn don't read the names above by themselves.
              NODE_USE_ENV_PROXY: '1',
              YARN_HTTP_PROXY: proxy,
              YARN_HTTPS_PROXY: proxy,
            }
          : {}),
        // The runner's local services (Headroom, a local OmniSeek) stay direct.
        NO_PROXY: 'localhost,127.0.0.1,::1',
        no_proxy: 'localhost,127.0.0.1,::1',
        NODE_EXTRA_CA_CERTS: this.caPath,
        ...placeholderEnv(this.opts.policy),
      },
      dispose: () => {
        if (this.runs.get(runId) === entry) this.runs.delete(runId);
      },
    };
  }

  /** The run a Proxy-Authorization header signs in as, if it is current. */
  private authenticate(header: string | undefined): RunEntry | null {
    const m = /^Basic\s+(\S+)$/i.exec(header ?? '');
    if (!m) return null;
    const decoded = Buffer.from(m[1], 'base64').toString();
    const colon = decoded.lastIndexOf(':');
    if (colon < 0) return null;
    let id: string;
    try {
      id = decodeURIComponent(decoded.slice(0, colon));
    } catch {
      return null;
    }
    const entry = this.runs.get(id);
    const token = Buffer.from(decoded.slice(colon + 1));
    if (!entry || token.length !== entry.token.length) return null;
    return timingSafeEqual(token, entry.token) ? entry : null;
  }

  private connect(req: IncomingMessage, socket: Socket, head: Buffer) {
    socket.on('error', () => socket.destroy());
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    const entry = this.authenticate(req.headers['proxy-authorization']);
    if (!entry) {
      refuse(
        socket,
        407,
        'Proxy Authentication Required',
        'Proxy-Authenticate: Basic realm="agent-runs"\r\n'
      );
      return;
    }
    const target = authority(req.url ?? '');
    const rule = target && matchRule(this.opts.policy, target.host);
    if (!target || !rule) {
      entry.say(
        `! Credential proxy: refused ${req.url} (no rule in the policy allows it)`
      );
      refuse(socket, 403, 'Forbidden');
      return;
    }
    if (!rule.header) {
      this.tunnel(socket, head, target);
      return;
    }
    this.ca.contextFor(target.host).then(
      secureContext => {
        if (socket.destroyed) return;
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) socket.unshift(head);
        const tls = new TLSSocket(socket, {
          isServer: true,
          secureContext,
          ALPNProtocols: ['http/1.1'],
        });
        tls.on('error', () => tls.destroy());
        this.intercepted.set(tls, { run: entry, rule, ...target });
        this.inner.emit('connection', tls);
      },
      err => {
        this.opts.log?.(
          `credential proxy: no certificate for ${target.host}: ${err}`
        );
        refuse(socket, 500, 'Internal Server Error');
      }
    );
  }

  /** A plain `GET http://host/…`, sent on as it is. No secret goes in one. */
  private plain(req: IncomingMessage, res: ServerResponse) {
    const entry = this.authenticate(req.headers['proxy-authorization']);
    if (!entry) {
      res.setHeader('Proxy-Authenticate', 'Basic realm="agent-runs"');
      return answer(res, 407, 'Proxy Authentication Required');
    }
    let url: URL;
    try {
      url = new URL(req.url ?? '');
    } catch {
      return answer(res, 400, 'not a proxy request');
    }
    const rule =
      url.protocol === 'http:' && matchRule(this.opts.policy, url.hostname);
    if (!rule) {
      entry.say(
        `! Credential proxy: refused ${url.origin} (no rule in the policy allows it)`
      );
      return answer(res, 403, 'Forbidden');
    }
    if (rule.header) {
      entry.say(
        `! Credential proxy: refused ${url.origin} (its key goes over HTTPS only)`
      );
      return answer(res, 403, 'this host takes HTTPS only');
    }
    const upstream = httpRequest(
      {
        host: url.hostname.replace(/^\[|\]$/g, ''),
        port: url.port || 80,
        method: req.method,
        path: `${url.pathname}${url.search}`,
        headers: { ...endToEnd(req.headers), host: url.host },
      },
      response => {
        res.writeHead(response.statusCode ?? 502, endToEnd(response.headers));
        response.pipe(res);
      }
    );
    upstream.on('error', err => {
      this.opts.log?.(`credential proxy: ${url.host}: ${err.message}`);
      answer(res, 502, `${url.hostname} could not be reached`);
    });
    // A closed event stream must not stay open upstream.
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  }

  private tunnel(
    socket: Socket,
    head: Buffer,
    target: { host: string; port: number }
  ) {
    const upstream = netConnect(target.port, target.host, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on('error', () => {
      if (upstream.connecting) refuse(socket, 502, 'Bad Gateway');
      else socket.destroy();
    });
    socket.on('close', () => upstream.destroy());
  }

  private async forward(req: IncomingMessage, res: ServerResponse) {
    const seen = this.intercepted.get(req.socket);
    if (!seen) return answer(res, 403, 'not a proxied connection');
    const { run: entry, rule, host, port } = seen;
    // The run may have ended while its connection stayed open.
    if (this.runs.get(entry.id) !== entry) {
      return answer(res, 407, 'the run is over');
    }
    let secret: string;
    try {
      secret = await this.opts.readSecret(rule);
    } catch (err) {
      entry.say(
        `! Credential proxy: couldn't read ${rule.env ?? rule.keychain} for ${host} (${err instanceof Error ? err.message : err})`
      );
      return answer(res, 503, 'the credential provider is unavailable');
    }
    const upstream = httpsRequest(
      {
        ...this.opts.upstreamTls,
        agent: this.upstreamAgent,
        host,
        port,
        servername: host,
        method: req.method,
        path: req.url,
        headers: injectSecret(endToEnd(req.headers), rule, secret),
      },
      response => {
        res.writeHead(response.statusCode ?? 502, endToEnd(response.headers));
        response.pipe(res);
      }
    );
    upstream.on('error', err => {
      this.opts.log?.(`credential proxy: ${host}:${port}: ${err.message}`);
      answer(res, 502, `${host} could not be reached`);
    });
    req.pipe(upstream);
  }
}
