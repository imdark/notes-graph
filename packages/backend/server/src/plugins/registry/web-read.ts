/**
 * A curl that only reads public web pages, which a research run may make
 * without asking (agent-profiles.ts WEB_READING_MODELS), as it may WebFetch.
 * Checked where every runner's permission request arrives (jobs.ts ask), so
 * the Mac's runner and the cloud runner follow it alike.
 *
 * Anything this can't vouch for goes to the person as before: a body or an
 * upload (-d, -F, -T, --json), a method other than GET or HEAD, a file
 * written (-o file, -c, --trace) or read and sent (-H @file, -b file, -K), a
 * host on this machine or its network (localhost, 10.x, 169.254.x, a
 * compose service's bare name, a name that resolves to one), anything that
 * changes where a name connects (--resolve, --proxy, --unix-socket),
 * following redirects (-L: a public page can send curl to an internal
 * address unchecked), and any shell this parser doesn't follow ($VAR,
 * $(...), ;, &&, a redirect to a file).
 */

import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const PIPE = Symbol('pipe');
type Token = string | typeof PIPE;

const DIGIT = /^\d$/;

/**
 * A command's words, with pipes between them, as the shell would split
 * them; null for any shell beyond plain words, quotes, pipes and output
 * thrown away (`2>/dev/null`, `2>&1`).
 */
export function shellWords(command: string): Token[] | null {
  const tokens: Token[] = [];
  let word = '';
  let inWord = false;
  let quoted = false;
  const end = () => {
    if (inWord) tokens.push(word);
    word = '';
    inWord = false;
    quoted = false;
  };
  const n = command.length;
  let i = 0;
  while (i < n) {
    const c = command[i];
    if (c === ' ' || c === '\t') {
      end();
      i++;
    } else if (c === '\\') {
      const next = command[i + 1];
      if (next === undefined) return null;
      // A line continuation joins the lines; any other escape is literal.
      if (next !== '\n') {
        word += next;
        inWord = true;
        quoted = true;
      }
      i += 2;
    } else if (c === "'") {
      const close = command.indexOf("'", i + 1);
      if (close < 0) return null;
      word += command.slice(i + 1, close);
      inWord = true;
      quoted = true;
      i = close + 1;
    } else if (c === '"') {
      inWord = true;
      quoted = true;
      i++;
      for (;;) {
        const d = command[i];
        if (d === undefined || d === '$' || d === '`') return null;
        if (d === '"') break;
        const next = command[i + 1];
        if (d === '\\' && next !== undefined && '$`"\\\n'.includes(next)) {
          if (next !== '\n') word += next;
          i += 2;
        } else {
          word += d;
          i++;
        }
      }
      i++;
    } else if (c === '|') {
      if (command[i + 1] === '|' || command[i + 1] === '&') return null;
      end();
      tokens.push(PIPE);
      i++;
    } else if (c === '>' || c === '&') {
      // `2>` names a stream; `url>/dev/null` ends a word.
      if (c === '>' && !quoted && DIGIT.test(word)) {
        word = '';
        inWord = false;
      } else {
        end();
      }
      let duplicate = false;
      if (c === '&') {
        // `&` alone runs in the background, `&&` chains a second command.
        if (command[i + 1] !== '>') return null;
        i += 2;
      } else if (command[i + 1] === '>') {
        i += 2;
      } else if (command[i + 1] === '&') {
        duplicate = true;
        i += 2;
      } else {
        i++;
      }
      while (command[i] === ' ' || command[i] === '\t') i++;
      let target = '';
      while (i < n && !' \t|&;<>()\n'.includes(command[i])) {
        target += command[i++];
      }
      if (duplicate ? !DIGIT.test(target) : target !== '/dev/null') {
        return null;
      }
    } else if (c === '#' && !inWord) {
      return null;
    } else if (';<(){}$`\n\r'.includes(c)) {
      return null;
    } else {
      word += c;
      inWord = true;
      i++;
    }
  }
  end();
  return tokens;
}

// Filters a curl may be piped into: they print and never write or run.
const FILTERS = new Set(['head', 'tail', 'grep', 'jq', 'wc']);

// jq can print the environment, which holds the runner's credentials, and
// can load a program or module from a file this can't see.
const JQ_UNSEEN =
  /\$ENV|\b(env|import|include)\b|^-[a-zA-Z]*[fL]|^--(from-file|library-path)$/;

const CURL_SWITCHES = new Set([
  'compressed',
  'fail',
  'fail-early',
  'fail-with-body',
  'get',
  'globoff',
  'head',
  'http1.0',
  'http1.1',
  'http2',
  'include',
  'insecure',
  'ipv4',
  'ipv6',
  'no-buffer',
  'no-keepalive',
  'no-progress-meter',
  'parallel',
  'path-as-is',
  'progress-bar',
  'raw',
  'retry-all-errors',
  'retry-connrefused',
  'show-error',
  'silent',
  'verbose',
]);

// The short forms of CURL_SWITCHES.
const SHORT_SWITCHES = new Set('046#fgGiIkNsSvZ');

const whole = (value: string) => /^\d+$/.test(value);
const seconds = (value: string) => /^\d+(\.\d+)?$/.test(value);
const size = (value: string) => /^\d+[kmg]?$/i.test(value);
const any = () => true;

// A header some servers obey to turn a GET into another method.
const METHOD_OVERRIDE = /^\s*x-(http-)?method(-override)?\s*:/i;

// Options that take a value, each with the values that keep it a read. Maps,
// so a name like `__proto__` finds nothing.
const CURL_OPTIONS = new Map<string, (value: string) => boolean>([
  // `@file` sends a file's lines as headers.
  ['header', value => !value.startsWith('@') && !METHOD_OVERRIDE.test(value)],
  ['user-agent', any],
  ['referer', any],
  ['max-time', seconds],
  ['connect-timeout', seconds],
  ['max-filesize', size],
  ['limit-rate', size],
  ['retry', whole],
  ['retry-delay', whole],
  ['retry-max-time', whole],
  ['range', value => /^[\d,-]+$/.test(value)],
  // `@file` reads the format from a file; `%output{file}` writes one.
  ['write-out', value => !value.startsWith('@') && !value.includes('%output')],
  ['request', value => value === 'GET' || value === 'HEAD'],
  // `-` is standard output; anything else is a file written.
  ['dump-header', value => value === '-'],
  ['output', value => value === '-'],
  // A value with no `=` is a cookie file to read and send.
  ['cookie', value => value.includes('=')],
]);

const SHORT_OPTIONS = new Map([
  ['A', 'user-agent'],
  ['b', 'cookie'],
  ['D', 'dump-header'],
  ['e', 'referer'],
  ['H', 'header'],
  ['m', 'max-time'],
  ['o', 'output'],
  ['r', 'range'],
  ['w', 'write-out'],
  ['X', 'request'],
]);

/**
 * The host of an http(s) URL as curl would read it, or null for anything
 * else: another scheme, no scheme (curl guesses one), whitespace or control
 * characters (which the URL parser drops and curl doesn't), an IPv6 literal,
 * a host in anything but printable ASCII, or a host with curl's `{a,b}` and
 * `[1-9]` globs in it, which expand to hosts this can't see.
 */
function urlHost(value: string): string | null {
  if ([...value].some(ch => ch <= ' ' || ch === '\x7f')) return null;
  const authority = /^https?:\/\/([^/?#]*)/i.exec(value)?.[1];
  if (authority === undefined || /[^\x21-\x7e]|[[\]{}\\]/.test(authority)) {
    return null;
  }
  try {
    return new URL(value).hostname.toLowerCase().replace(/\.$/, '') || null;
  } catch {
    return null;
  }
}

/** The hosts a curl reads, or null when it does more than read. */
function curlHosts(words: string[]): string[] | null {
  const hosts: string[] = [];
  const option = (name: string, value: string | undefined) =>
    value !== undefined && (CURL_OPTIONS.get(name)?.(value) ?? false);
  const url = (value: string | undefined) => {
    const host = value === undefined ? null : urlHost(value);
    if (host) hosts.push(host);
    return !!host;
  };
  let positional = false;
  for (let i = 1; i < words.length; i++) {
    const word = words[i];
    if (positional || !word.startsWith('-')) {
      if (!url(word)) return null;
    } else if (word === '--') {
      positional = true;
    } else if (word.startsWith('--')) {
      const name = word.slice(2);
      if (CURL_SWITCHES.has(name)) continue;
      if (name === 'url') {
        if (!url(words[++i])) return null;
      } else if (!option(name, words[++i])) {
        return null;
      }
    } else {
      // A cluster of short options, the last of which may take a value:
      // -sSL, -sH 'Accept: text/html', -XGET, -m10.
      if (word.length < 2) return null;
      for (let j = 1; j < word.length; j++) {
        const letter = word[j];
        if (SHORT_SWITCHES.has(letter)) continue;
        const name = SHORT_OPTIONS.get(letter);
        if (!name) return null;
        const rest = word.slice(j + 1);
        if (!option(name, rest || words[++i])) return null;
        break;
      }
    }
  }
  return hosts.length ? hosts : null;
}

/**
 * The hosts a command fetches when it is one curl that only reads,
 * optionally piped into a filter (head, tail, grep, jq, wc); null otherwise.
 * Whether the hosts are public is publicHost's to say.
 */
export function readOnlyCurlHosts(command: string): string[] | null {
  const tokens = shellWords(command);
  if (!tokens) return null;
  const segments: string[][] = [[]];
  for (const token of tokens) {
    if (token === PIPE) segments.push([]);
    else segments[segments.length - 1].push(token);
  }
  if (segments.some(segment => !segment.length)) return null;
  const [curl, ...filters] = segments;
  if (curl[0] !== 'curl') return null;
  for (const [name, ...args] of filters) {
    if (!FILTERS.has(name)) return null;
    if (name === 'jq' && args.some(arg => JQ_UNSEEN.test(arg))) return null;
  }
  return curlHosts(curl);
}

/**
 * The addresses a run must not reach: loopback, private, link-local (cloud
 * metadata), carrier-grade NAT, benchmarking, multicast and reserved. As
 * data, because fetch_source checks the same list on the runner
 * (agent-profiles.ts).
 */
export const PRIVATE_RANGES: readonly string[] = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '224.0.0.0/3',
  // Public IPv6 unicast is 2000::/3, so everything else is out: ::/3 holds
  // the unspecified address, loopback, IPv4-mapped and NAT64 (64:ff9b::/96);
  // 8000::/1 holds unique local, link-local and multicast. 6to4 carries an
  // IPv4 address inside.
  '::/3',
  '4000::/2',
  '8000::/1',
  '2002::/16',
];

// One list per family: a BlockList matches an IPv4 address against IPv6
// subnets as ::ffff:a.b.c.d, which ::/3 holds.
const BLOCKED = { 4: new BlockList(), 6: new BlockList() };
for (const range of PRIVATE_RANGES) {
  const [network, prefix] = range.split('/');
  const family = isIP(network) as 4 | 6;
  BLOCKED[family].addSubnet(
    network,
    Number(prefix),
    family === 4 ? 'ipv4' : 'ipv6'
  );
}

/** Whether an address is in PRIVATE_RANGES, or not an address at all. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/%.*$/, '');
  const family = isIP(ip);
  if (family === 4) return BLOCKED[4].check(ip, 'ipv4');
  if (family === 6) return BLOCKED[6].check(ip, 'ipv6');
  return true;
}

export type Resolve = (host: string) => Promise<string[]>;

const RESOLVE_TIMEOUT_MS = 2000;

const resolveHost: Resolve = async host =>
  (await lookup(host, { all: true })).map(entry => entry.address);

// Names that only mean something on the runner's own network.
export const LOCAL_NAME = /(^|\.)(localhost|local|internal|lan|home\.arpa)$/;

/**
 * Whether a host is on the public internet: an address outside the private
 * ranges, or a dotted name that resolves only to such addresses. Resolved
 * here, not on the runner, so a name the runner's network gives a private
 * address that the public DNS doesn't know fails to resolve and asks.
 */
export async function publicHost(
  host: string,
  resolve: Resolve = resolveHost
): Promise<boolean> {
  if (isIP(host)) return !isPrivateAddress(host);
  // A bare name is a compose service or a machine on the LAN.
  if (!host.includes('.') || LOCAL_NAME.test(host)) return false;
  let timer: NodeJS.Timeout | undefined;
  try {
    const addresses = await Promise.race([
      resolve(host),
      new Promise<string[]>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('timed out')),
          RESOLVE_TIMEOUT_MS
        );
      }),
    ]);
    return addresses.length > 0 && !addresses.some(isPrivateAddress);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether a permission request (its "Allow <tool>?" text and the tool input
 * as JSON) is a Bash call to a curl that only reads public pages.
 */
export async function readsPublicWeb(
  text: string,
  detail: string | null | undefined,
  resolve: Resolve = resolveHost
): Promise<boolean> {
  if (text.trim() !== 'Allow Bash?' || !detail) return false;
  let command: unknown;
  try {
    command = (JSON.parse(detail) as { command?: unknown }).command;
  } catch {
    // Not JSON, or cut short at the detail cap: not something to vouch for.
    return false;
  }
  if (typeof command !== 'string') return false;
  const hosts = readOnlyCurlHosts(command);
  if (!hosts) return false;
  for (const host of new Set(hosts)) {
    if (!(await publicHost(host, resolve))) return false;
  }
  return true;
}
