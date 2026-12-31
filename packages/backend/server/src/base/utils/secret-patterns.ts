/**
 * What a secret looks like, in one table. Two kinds of code read it:
 *
 * - the guard (plugins/copilot/mcp/secret-guard.ts) refuses a write, so its
 *   `guard` patterns are strict: a false alarm blocks an ordinary note;
 * - the redactors blank text on its way out, so their `redact` patterns are
 *   loose: a word too many blanked costs little, a secret missed is out.
 *   They are `redactSecrets` (logs, public share copies), the learn
 *   automation's copy (`secretRedactionsCode`) and the `sed` a health check
 *   runs on the machine (`secretScrubCommand`).
 *
 * A new kind of secret is one row here, and one sample in
 * __tests__/secret-patterns.spec.ts, which runs through all of them.
 */
interface SecretKind {
  /** What a refusal calls it. Without one, only the redactors look for it. */
  label?: string;
  guard?: RegExp;
  /**
   * Turned into `sed -E` as well, so: no lookaround, no lazy repeat, `\b`
   * only as the first thing, and capture only what `as` puts back as `$1`.
   */
  redact: RegExp;
  as: string;
  /** The sed expressions, for a `redact` that sed can't express. */
  sed?: string[];
}

const PEM_BEGIN = '-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----';
const PEM_END = '-----END [A-Z ]*PRIVATE KEY( BLOCK)?-----';

const SECRET_KINDS: SecretKind[] = [
  {
    label: 'a private key (PEM block)',
    // Needs a base64 body after the header, so a note that only names the
    // header line (e.g. explaining PEM files) is not refused.
    guard:
      /-----BEGIN (?:(?:RSA|EC|OPENSSH|DSA|PGP|ENCRYPTED) )?PRIVATE KEY(?: BLOCK)?-----[\s\S]{0,200}?[A-Za-z0-9+/=]{40,}/,
    // Up to its end line, or, for a key cut short, as far as it reads like one.
    redact:
      /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]{0,20000}?-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|[\w+/=\s\\:,-]*)/g,
    as: '<private-key>',
    // sed reads a line at a time: a key on one line, then the body lines
    // between a begin and an end line, then the begin line itself.
    sed: [
      `s#${PEM_BEGIN}.*${PEM_END}#<private-key>#g`,
      `/${PEM_BEGIN}/,/${PEM_END}/s#[A-Za-z0-9+/=]{40,}#<private-key>#g`,
      `s#${PEM_BEGIN}#<private-key>#g`,
    ],
  },
  {
    label: 'an AWS access key',
    guard: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
    redact: /\b(?:AKIA|ASIA)[0-9A-Z]{16,}/g,
    as: '<aws-key>',
  },
  {
    label: 'a GitHub token',
    guard: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
    redact: /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
    as: '<token>',
  },
  {
    label: 'a GitHub token',
    guard: /\bgithub_pat_[A-Za-z0-9_]{22,}/,
    redact: /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
    as: '<token>',
  },
  {
    label: 'a Slack token',
    // Docs use "xoxb-your-token-here"; real Slack tokens always carry digits.
    guard: /\bxox[baprs]-(?=[A-Za-z0-9-]*\d)[A-Za-z0-9-]{10,}/,
    redact: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
    as: '<token>',
  },
  {
    label: 'a Google API key',
    guard: /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/,
    redact: /\bAIza[0-9A-Za-z_-]{30,}/g,
    as: '<token>',
  },
  {
    label: 'an Anthropic/OpenAI API key (sk-…)',
    // The digit requirement keeps long kebab-case words starting "sk-" out.
    guard: /\bsk-(?:ant-)?(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{20,}/,
    redact: /\bsk-[A-Za-z0-9_-]{16,}/g,
    as: '<token>',
  },
  {
    label: 'a JWT',
    // Header and payload are both base64 JSON objects, so both start "eyJ".
    guard: /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/,
    redact: /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]{5,}/g,
    as: '<jwt>',
  },
  {
    redact: /\b((?:bearer|basic)\s+)[\w.~+/-]+=*/gi,
    as: '$1<token>',
  },
  // user:password@ in a URL
  {
    redact: /(\w+:\/\/)[^\s/:@]+:[^\s/@]+@/g,
    as: '$1<redacted>@',
  },
  // password=…, "token": "…", and as the end of a longer name: DB_PASSWORD=…,
  // accessToken: …. The quotes may be escaped, in JSON logged as a string.
  {
    redact:
      /((?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)\\*["']?\s*[:=]\s*\\*["']?)[^\s"',;&]+/gi,
    as: '$1<redacted>',
  },
  // The same for names too common as the end of another word ("oauth: ok").
  {
    redact:
      /\b((?:auth(?:orization)?|session|cookie)\\*["']?\s*[:=]\s*\\*["']?)[^\s"',;&]+/gi,
    as: '$1<redacted>',
  },
];

/** The shapes a write is refused for, with the label the refusal uses. */
export const SECRET_TOKENS: [pattern: RegExp, label: string][] =
  SECRET_KINDS.flatMap(({ guard, label }) =>
    guard && label ? [[guard, label] as [RegExp, string]] : []
  );

/**
 * The guard's `password=…`, `"api_key": "…"`, `token: '…'`: key, its closing
 * quote, separator, opening quote, value. The guard weighs the value before it
 * refuses, which no pattern does, so this is not a row of the table.
 */
export const SECRET_ASSIGNMENT =
  /\b(password|passwd|pwd|secret|api[_-]?key|token)(["']?)\s*([:=])\s*(["'`]?)([^\s"'`,;]+)/gi;

/** `text` with anything that may be a secret replaced by its kind. */
export function redactSecrets(text: string): string {
  return SECRET_KINDS.reduce(
    (out, { redact, as }) => out.replace(redact, as),
    text
  );
}

/** The redactions as the source of an array of `[RegExp, replacement]`. */
export function secretRedactionsCode(): string {
  const rows = SECRET_KINDS.map(
    ({ redact, as }) => `  [${redact}, ${JSON.stringify(as)}],\n`
  );
  return `[\n${rows.join('')}]`;
}

/** The redactions as a `sed -E` command line, for GNU and BSD sed. */
export function secretScrubCommand(): string {
  const expressions = SECRET_KINDS.flatMap(
    ({ redact, as, sed }) => sed ?? [sedExpression(redact, as)]
  );
  return `sed -E ${expressions
    .map(expression => `-e '${expression.replaceAll("'", String.raw`'\''`)}'`)
    .join(' ')}`;
}

const SED_CLASSES: Record<string, string> = {
  s: '[:space:]',
  w: 'A-Za-z0-9_',
  d: '0-9',
};

/** One redaction as a sed substitution; throws on what sed has no word for. */
function sedExpression({ source, flags }: RegExp, as: string): string {
  const unsupported = (what: string) =>
    new Error(`sed can't express ${what} in the secret pattern /${source}/`);
  // sed has no \b that works everywhere: match the character before, if any,
  // and put it back, which moves the pattern's own group one along.
  const bounded = source.startsWith(String.raw`\b`);
  const tokens =
    (bounded ? source.slice(2) : source).match(
      /\[(?:\\.|[^\]\\])*\]|\\.|\(\?:|\(\?|[*+?}]\?|./g
    ) ?? [];
  const pattern = tokens
    .map(token => {
      if (token === '(?:') return '(';
      if (token === '(?' || /^[*+?}]\?$/.test(token) || token.includes('#')) {
        throw unsupported(token);
      }
      if (token.length > 1 && token.startsWith('[')) {
        // A backslash in a bracket is an ordinary character to sed.
        return token.replace(/\\(.)/g, (escape, char: string) => {
          if (char === '/') return char;
          if (SED_CLASSES[char]) return SED_CLASSES[char];
          throw unsupported(escape);
        });
      }
      if (token.length > 1 && token.startsWith('\\')) {
        const char = token[1];
        if (char === '/') return char;
        if (SED_CLASSES[char]) return `[${SED_CLASSES[char]}]`;
        if (/\w/.test(char)) throw unsupported(token);
      }
      return token;
    })
    .join('');
  const [before, putBack, group] = bounded
    ? ['(^|[^A-Za-z0-9_])', String.raw`\1`, String.raw`\2`]
    : ['', '', String.raw`\1`];
  return `s#${before}${pattern}#${putBack}${as.replace('$1', group)}#g${flags.includes('i') ? 'I' : ''}`;
}
