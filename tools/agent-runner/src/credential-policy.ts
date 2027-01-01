/**
 * Which hosts a run may reach through the credential proxy, and which secret
 * goes into which header for each (credential-proxy.ts). The policy is
 * allow-only: a host no rule names is refused. After agent-substrate's egress
 * credential injection (docs/guides/egress-credential-injection.md): the run
 * sends a placeholder, the proxy overwrites the header with the real secret,
 * whether or not the run set it.
 */

export interface CredentialRule {
  /** `api.anthropic.com`, or `*.example.com` for any subdomain (not the apex). */
  host: string;
  /**
   * The header the secret goes in, e.g. `x-api-key` or `authorization`.
   * Without one the host is allowed and tunnelled untouched.
   */
  header?: string;
  /** Put before the secret, e.g. `Bearer `. */
  prefix?: string;
  /** The Keychain item (its service name) holding the secret. */
  keychain?: string;
  /**
   * Instead of `keychain`: the variable of the runner's own environment
   * holding the secret, where there is no Keychain. Only safe with
   * RUNNER_ISOLATE=1, or a run can read that environment itself.
   */
  env?: string;
  /** The Keychain item's account, when the service name alone is ambiguous. */
  account?: string;
  /** An env var the run gets a placeholder in, e.g. ANTHROPIC_API_KEY. */
  placeholderEnv?: string;
}

export interface CredentialPolicy {
  rules: CredentialRule[];
}

/** What a run holds instead of a key. Never a secret. */
export const PLACEHOLDER = 'credential-proxy-placeholder';

const HOST = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$/;
const HEADER = /^[!#$%&'*+.^_`|~0-9a-z-]+$/;
const ENV = /^[A-Z_][A-Z0-9_]*$/;

export const normalizeHost = (host: string) =>
  host.trim().toLowerCase().replace(/\.$/, '');

/** A policy from its JSON, or an error naming the rule that is wrong. */
export function parsePolicy(raw: unknown): CredentialPolicy {
  const rules = (raw as { rules?: unknown })?.rules;
  if (!Array.isArray(rules)) {
    throw new Error('credential policy: expected {"rules": [...]}');
  }
  return {
    rules: rules.map((value, i) => {
      const r = value as Record<string, unknown>;
      const where = `credential policy rule ${i + 1}`;
      const text = (key: string) => {
        const v = r?.[key];
        if (v === undefined) return undefined;
        if (typeof v !== 'string' || !v) {
          throw new Error(`${where}: "${key}" must be a non-empty string`);
        }
        return v;
      };
      const host = normalizeHost(text('host') ?? '');
      if (!HOST.test(host)) throw new Error(`${where}: bad host "${r?.host}"`);
      const header = text('header')?.toLowerCase();
      const keychain = text('keychain');
      const env = text('env');
      if (keychain && env) {
        throw new Error(`${where}: give "keychain" or "env", not both`);
      }
      if (!!header !== !!(keychain || env)) {
        throw new Error(
          `${where}: "header" and "keychain" (or "env") go together`
        );
      }
      if (env && !ENV.test(env)) {
        throw new Error(`${where}: bad env "${env}"`);
      }
      if (header && !HEADER.test(header)) {
        throw new Error(`${where}: bad header "${header}"`);
      }
      const placeholderEnv = text('placeholderEnv');
      if (placeholderEnv && !ENV.test(placeholderEnv)) {
        throw new Error(`${where}: bad placeholderEnv "${placeholderEnv}"`);
      }
      const prefix = r?.prefix;
      if (prefix !== undefined && typeof prefix !== 'string') {
        throw new Error(`${where}: "prefix" must be a string`);
      }
      return {
        host,
        ...(header ? { header } : {}),
        ...(keychain ? { keychain } : {}),
        ...(env ? { env } : {}),
        ...(prefix ? { prefix } : {}),
        ...(text('account') ? { account: text('account') } : {}),
        ...(placeholderEnv ? { placeholderEnv } : {}),
      };
    }),
  };
}

/**
 * The rule for a host, or undefined to refuse it. An exact host beats any
 * wildcard; among wildcards the longest suffix wins.
 */
export function matchRule(
  policy: CredentialPolicy,
  host: string
): CredentialRule | undefined {
  const name = normalizeHost(host);
  const exact = policy.rules.find(r => r.host === name);
  if (exact) return exact;
  let best: CredentialRule | undefined;
  for (const rule of policy.rules) {
    if (!rule.host.startsWith('*.')) continue;
    const suffix = rule.host.slice(1);
    if (!name.endsWith(suffix) || name.length === suffix.length) continue;
    if (!best || rule.host.length > best.host.length) best = rule;
  }
  return best;
}

/**
 * The request's headers with the rule's header set to the secret: any copy
 * the run sent, in any case, is dropped first (OVERWRITE_IF_EXISTS_OR_ADD).
 */
export function injectSecret(
  headers: Record<string, string | string[] | undefined>,
  rule: CredentialRule,
  secret: string
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  const header = rule.header?.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined || key.toLowerCase() === header) continue;
    out[key] = value;
  }
  if (header) out[header] = `${rule.prefix ?? ''}${secret}`;
  return out;
}

/**
 * The policy with a tunnel-only rule for each of these URLs' hosts that no
 * rule covers yet: the runner's own services (NotesGraph's MCP endpoint),
 * which Claude Code reaches through the proxy too.
 */
export function allowHosts(
  policy: CredentialPolicy,
  urls: (string | undefined)[]
): CredentialPolicy {
  const rules = [...policy.rules];
  for (const url of urls) {
    if (!url) continue;
    let host: string;
    try {
      host = normalizeHost(new URL(url).hostname);
    } catch {
      continue;
    }
    if (!matchRule({ rules }, host)) rules.push({ host });
  }
  return { rules };
}

/** The env a run gets for the policy: a placeholder for each key it names. */
export const placeholderEnv = (policy: CredentialPolicy) =>
  Object.fromEntries(
    policy.rules
      .filter(r => r.placeholderEnv)
      .map(r => [r.placeholderEnv!, PLACEHOLDER])
  );
