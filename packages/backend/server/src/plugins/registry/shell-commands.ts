/**
 * The commands a shell line runs, each as its words, for the "always ask"
 * check (agent-profiles.ts alwaysAsks). Quotes and escapes come off, so
 * `"rm"`, `r''m` and `$'\x72m'` read as rm; the text of `sh -c`, `eval`,
 * `$(...)` and backticks is opened, as are `find -exec` commands; wrappers
 * (sudo, env, xargs, timeout, nice, ...) and git's global options (-C, -c,
 * --git-dir) are looked through.
 *
 * It reads leniently, unlike web-read.ts shellWords, which lets a curl
 * through only when it follows every word: the check also runs on the text
 * as it came, so a word read wrong here can only make a command ask.
 * Variables, globs, aliases and scripts written to a file first are not
 * followed.
 */

/** How deep `sh -c`, `eval` and `$(...)` are opened; deeper always asks. */
const MAX_DEPTH = 4;

/**
 * The commands in `script`, wrappers taken off: `sudo git -C . reset --hard`
 * gives [['git', 'reset', '--hard']]. Null when it nests deeper than this
 * looks, so what runs can't be seen.
 */
export function shellCommands(script: string): string[][] | null {
  const commands: string[][] = [];
  return open(script, 0, commands) ? commands : null;
}

interface Found {
  words: string[];
  depth: number;
}

function open(script: string, depth: number, commands: string[][]): boolean {
  const found: Found[] = [];
  // `rm${IFS}-rf` is `rm -rf`.
  const text = script.replace(/\$\{IFS\}|\$IFS\b/g, ' ');
  if (read(text, 0, '', depth, found) < 0) return false;
  return found.every(({ words, depth }) => unwrap(words, depth, commands));
}

const ESCAPES: Record<string, string> = {
  n: '\n',
  t: '\t',
  r: '\r',
  a: '\x07',
  b: '\b',
  e: '\x1b',
  E: '\x1b',
  f: '\f',
  v: '\v',
};

/** A `$'...'` string's text from `start` (after the quote), and where it ends. */
function ansiC(script: string, start: number): { text: string; end: number } {
  let text = '';
  let i = start;
  while (i < script.length && script[i] !== "'") {
    if (script[i] !== '\\') {
      text += script[i++];
      continue;
    }
    const escape =
      /^(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3})|([\s\S]))/.exec(
        script.slice(i + 1, i + 10)
      );
    if (!escape) break;
    const [all, hex, u4, u8, octal, other] = escape;
    const code = parseInt(hex ?? u4 ?? u8 ?? '', 16);
    if (!Number.isNaN(code)) {
      text += code <= 0x10ffff ? String.fromCodePoint(code) : '';
    } else if (octal) {
      text += String.fromCharCode(parseInt(octal, 8));
    } else {
      text += ESCAPES[other] ?? other;
    }
    i += 1 + all.length;
  }
  return { text, end: i + 1 };
}

/** Skips the bodies of the heredocs opened on the line that ended at `start`. */
function skipHeredocs(
  script: string,
  start: number,
  heredocs: Array<{ delimiter: string; tabs: boolean }>
): number {
  let i = start;
  for (const { delimiter, tabs } of heredocs) {
    while (i < script.length) {
      const newline = script.indexOf('\n', i);
      const end = newline < 0 ? script.length : newline;
      const line = script.slice(i, end);
      i = end + 1;
      if ((tabs ? line.replace(/^\t+/, '') : line) === delimiter) break;
    }
  }
  return Math.min(i, script.length);
}

/**
 * Reads commands from `start` up to `close` (the `)` or backtick that ends
 * a substitution; none at the top) into `found`. Returns where it stopped,
 * or -1 when substitutions nest deeper than MAX_DEPTH.
 */
function read(
  script: string,
  start: number,
  close: string,
  depth: number,
  found: Found[]
): number {
  if (depth > MAX_DEPTH) return -1;
  const n = script.length;
  let words: string[] = [];
  let word: string | null = null;
  // A redirect's target and a heredoc's delimiter are not the command's words.
  let next: 'word' | 'target' | 'heredoc' | 'heredoc-tabs' = 'word';
  const heredocs: Array<{ delimiter: string; tabs: boolean }> = [];
  let parens = 0;
  const add = (text: string) => {
    word = (word ?? '') + text;
  };
  const endWord = () => {
    if (word === null) return;
    if (next === 'word') words.push(word);
    else if (next !== 'target') {
      heredocs.push({ delimiter: word, tabs: next === 'heredoc-tabs' });
    }
    next = 'word';
    word = null;
  };
  const endCommand = () => {
    endWord();
    next = 'word';
    if (words.length) found.push({ words, depth });
    words = [];
  };
  // What a substitution runs is found too; its output is not known.
  const substitute = (from: number, closer: string) => {
    add('');
    return read(script, from, closer, depth + 1, found);
  };
  let i = start;
  while (i < n) {
    const c = script[i];
    const after = script[i + 1];
    if (c === close && (close === '`' || parens === 0)) {
      endCommand();
      return i + 1;
    }
    if (c === '\\') {
      // A line continuation joins the lines; any other escape is literal.
      if (after !== '\n') add(after ?? '');
      i += 2;
    } else if (c === "'") {
      const end = script.indexOf("'", i + 1);
      add(script.slice(i + 1, end < 0 ? n : end));
      i = end < 0 ? n : end + 1;
    } else if (c === '$' && after === "'") {
      const { text, end } = ansiC(script, i + 2);
      add(text);
      i = end;
    } else if (c === '"' || (c === '$' && after === '"')) {
      add('');
      i += c === '$' ? 2 : 1;
      while (i < n && script[i] !== '"') {
        const d = script[i];
        const escaped = script[i + 1];
        if (
          d === '\\' &&
          escaped !== undefined &&
          '$`"\\\n'.includes(escaped)
        ) {
          if (escaped !== '\n') add(escaped);
          i += 2;
        } else if (d === '$' && escaped === '(') {
          i = substitute(i + 2, ')');
        } else if (d === '`') {
          i = substitute(i + 1, '`');
        } else {
          add(d);
          i++;
        }
        if (i < 0) return -1;
      }
      i++;
    } else if ((c === '$' || c === '<' || c === '>') && after === '(') {
      // $(...), and <(...) or >(...), which read or write a command's output.
      i = substitute(i + 2, ')');
      if (i < 0) return -1;
    } else if (c === '`') {
      i = substitute(i + 1, '`');
      if (i < 0) return -1;
    } else if (c === ' ' || c === '\t' || c === '\r') {
      endWord();
      i++;
    } else if (c === '\n') {
      endCommand();
      i = skipHeredocs(script, i + 1, heredocs);
      heredocs.length = 0;
    } else if (c === '#' && word === null) {
      const newline = script.indexOf('\n', i);
      i = newline < 0 ? n : newline;
    } else if (c === '<' || c === '>' || (c === '&' && after === '>')) {
      // `2>` names a stream.
      if (word !== null && /^\d+$/.test(word)) word = null;
      endWord();
      if (script.startsWith('<<<', i)) {
        i += 3;
        next = 'target';
      } else if (script.startsWith('<<', i)) {
        i += 2;
        next = script[i] === '-' ? 'heredoc-tabs' : 'heredoc';
        if (next === 'heredoc-tabs') i++;
      } else {
        // >, >>, >&, >|, &>, &>>, <&, <>
        const from = i++;
        while (i < n && i - from < 3 && '<>&|'.includes(script[i])) i++;
        next = 'target';
      }
    } else if (c === '(') {
      parens++;
      endCommand();
      i++;
    } else if (c === ')') {
      if (parens > 0) parens--;
      endCommand();
      i++;
    } else if (c === ';' || c === '&' || c === '|') {
      endCommand();
      i++;
    } else {
      add(c);
      i++;
    }
  }
  endCommand();
  return n;
}

// Words that start a command without being it.
const RESERVED = new Set([
  '!',
  '{',
  '}',
  'if',
  'then',
  'elif',
  'else',
  'fi',
  'while',
  'until',
  'do',
  'done',
  'esac',
]);

const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;

interface Options {
  /** Short options that take a value. */
  valued: string;
  /** Long options that take the next word as their value. */
  long?: string[];
  /** Words after the options and before the command (timeout's duration). */
  positionals?: number;
}

/** Where the command starts after a wrapper's options, which start at `from`. */
function afterOptions(
  words: string[],
  from: number,
  { valued, long = [], positionals = 0 }: Options
): number {
  let i = from;
  while (i < words.length) {
    const word = words[i];
    if (word === '--') {
      i++;
      break;
    }
    if (!word.startsWith('-') || word === '-') break;
    i++;
    if (word.startsWith('--')) {
      if (!word.includes('=') && long.includes(word)) i++;
    } else {
      // `-u root` takes the next word; `-uroot` and `-n5` carry their value.
      const letters = word.slice(1);
      const at = [...letters].findIndex(letter => valued.includes(letter));
      if (at === letters.length - 1) i++;
    }
  }
  return i + positionals;
}

/** Commands that run the command after their own options. */
const WRAPPERS: Record<string, Options> = {
  sudo: {
    valued: 'CDgpRrtTuU',
    long: [
      '--chdir',
      '--close-from',
      '--group',
      '--host',
      '--prompt',
      '--chroot',
      '--role',
      '--type',
      '--command-timeout',
      '--user',
      '--other-user',
    ],
  },
  doas: { valued: 'uC' },
  env: { valued: 'uCS', long: ['--unset', '--chdir', '--split-string'] },
  xargs: {
    valued: 'IadELnPs',
    long: [
      '--arg-file',
      '--delimiter',
      '--max-args',
      '--max-procs',
      '--max-lines',
      '--max-chars',
      '--process-slot-var',
    ],
  },
  timeout: { valued: 'ks', long: ['--kill-after', '--signal'], positionals: 1 },
  nice: { valued: 'n', long: ['--adjustment'] },
  ionice: { valued: 'cnpPu', long: ['--class', '--classdata'] },
  stdbuf: { valued: 'ioe', long: ['--input', '--output', '--error'] },
  caffeinate: { valued: 'tw' },
  nohup: { valued: '' },
  setsid: { valued: '' },
  time: { valued: '' },
  command: { valued: '' },
  builtin: { valued: '' },
  exec: { valued: 'a' },
};

/** The text of `env -S text` among env's options, which end at `end`. */
function envSplitString(words: string[], from: number, end: number) {
  for (let i = from; i < end; i++) {
    const word = words[i];
    if (!/^(-[a-zA-Z]*S|--split-string)/.test(word)) continue;
    const at = word.startsWith('--') ? word.indexOf('=') : word.indexOf('S');
    return at >= 0 && at < word.length - 1
      ? word.slice(at + 1)
      : (words[i + 1] ?? '');
  }
  return null;
}

const SHELLS = new Set([
  'sh',
  'bash',
  'zsh',
  'dash',
  'ksh',
  'ash',
  'mksh',
  'fish',
  'su',
]);

/** The text a shell runs with -c (su's too); null when it runs a file. */
function shellScript(words: string[], from: number): string | null {
  for (let i = from; i < words.length; i++) {
    const word = words[i];
    if (word.startsWith('--command=')) return word.slice('--command='.length);
    if (word === '--command' || /^-[a-zA-Z]*c[a-zA-Z]*$/.test(word)) {
      // The first word after -c that is not an option is the text.
      for (let j = i + 1; j < words.length; j++) {
        if (!words[j].startsWith('-')) return words[j];
      }
      return '';
    }
  }
  return null;
}

// git's options before its subcommand that take the next word.
const GIT_VALUED = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--config-env',
  '--super-prefix',
  '--attr-source',
]);

const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);

/** The command in `words`, wrappers and nested shells opened, into `commands`. */
function unwrap(words: string[], depth: number, commands: string[][]): boolean {
  if (depth > MAX_DEPTH) return false;
  // Moves along the words rather than slicing them, so a long run of
  // wrappers (`sudo sudo sudo ...`) costs no more than its length.
  let at = 0;
  for (;;) {
    while (
      at < words.length &&
      (RESERVED.has(words[at]) || ASSIGNMENT.test(words[at]))
    ) {
      at++;
    }
    if (at >= words.length) return true;
    const name = words[at].slice(words[at].lastIndexOf('/') + 1);
    const wrapper = WRAPPERS[name];
    if (wrapper) {
      const next = afterOptions(words, at + 1, wrapper);
      const split = name === 'env' ? envSplitString(words, at + 1, next) : null;
      if (split !== null) {
        return open(
          [split, ...words.slice(next)].join(' '),
          depth + 1,
          commands
        );
      }
      at = next;
      continue;
    }
    if (SHELLS.has(name)) {
      const script = shellScript(words, at + 1);
      if (script !== null) return open(script, depth + 1, commands);
    }
    const args = words.slice(at + 1);
    if (name === 'eval') return open(args.join(' '), depth + 1, commands);
    if (name === 'find') {
      for (let i = 0; i < args.length; i++) {
        if (!FIND_EXEC.has(args[i])) continue;
        let end = i + 1;
        while (end < args.length && args[end] !== ';' && args[end] !== '+') {
          end++;
        }
        if (!unwrap(args.slice(i + 1, end), depth + 1, commands)) {
          return false;
        }
        i = end;
      }
    }
    if (name === 'git') {
      let i = 0;
      while (i < args.length && args[i].startsWith('-')) {
        i += GIT_VALUED.has(args[i]) ? 2 : 1;
      }
      commands.push([name, ...args.slice(i)]);
    } else {
      commands.push([name, ...args]);
    }
    return true;
  }
}
