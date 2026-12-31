/**
 * The tests, typechecks and linters a shell command runs, and whether one
 * passing makes up for another that failed (verify-gate.ts).
 */

export interface Check {
  /** What runs: "vitest", "typecheck.sh", "yarn test". */
  kind: string;
  /** What it was pointed at: paths, packages. Empty for everything. */
  targets: string[];
  /** Options that leave tests out, e.g. `-t name`. */
  filters: string[];
  /** The command as it was run, to say which one failed. */
  command: string;
}

const CHECK_COMMAND = new RegExp(
  [
    String.raw`\b(vitest|jest|mocha|ava|playwright|cypress|pytest|tox|nox|phpunit|rspec|ruff|mypy|pyright|eslint|biome|oxlint|tsc|vue-tsc|svelte-check|clippy)\b`,
    String.raw`\b(typecheck|check-syntax|run-tests?)(\.sh)?\b`,
    String.raw`\blint\.sh\b`,
    String.raw`\b(npm|yarn|pnpm|bun)( run)? (test|lint|check|typecheck|verify)\b`,
    String.raw`\b(cargo|go|swift|dotnet|mvn|deno) (test|check|vet|build)\b`,
    String.raw`\bgradlew? \S*(test|check|lint|assemble|compile)`,
    String.raw`\bmake (test|check|lint)\b`,
    String.raw`\bnode --test\b`,
    String.raw`\bpython3? -m (pytest|unittest|py_compile|mypy)\b`,
    String.raw`\bxcodebuild\b.*\btest\b`,
  ].join('|')
);

/** Programs that only name a check in their arguments: a search, a commit message. */
const NOT_A_RUNNER =
  /^(rg|grep|egrep|fgrep|find|ls|cat|head|tail|sed|awk|echo|printf|git|gh|wf|which|type|command|test|\[|cd|cp|mv|rm|mkdir|touch|kill|pkill|pgrep|ps|jq|wc|diff|npm (i|install|ls|view)|yarn (add|why))(\s|$)/;

const FILTER_OPTION =
  /^(-t|-k|-m|-g|--grep|--testNamePattern|--test-name-pattern|--changed|--shard|--onlyChanged|-o|--lf|--last-failed)(=|$)/;

/** Words that are part of the command, not something it is pointed at. */
const SUBCOMMAND = new Set(['run', 'test', 'check', 'lint', '--']);

/**
 * The simple commands in a shell line, as words: split at pipes, `&&`, `;`
 * and newlines outside quotes, without redirects. Stops at a heredoc, whose
 * body is data. What a single `&` detaches is left out: the shell never tells
 * how it ended.
 */
function commandsIn(line: string): string[][] {
  const commands: string[][] = [[]];
  /** The first command an `&` here would detach. */
  let began = 0;
  let word: string | null = null;
  const endWord = () => {
    if (word !== null) commands.at(-1)!.push(word);
    word = null;
  };
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quote) {
      if (char === quote) quote = '';
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      word ??= '';
    } else if (char === '\\') {
      i++;
      if (line[i] !== '\n') word = (word ?? '') + (line[i] ?? '');
    } else if (line.startsWith('<<', i)) {
      break;
    } else if (char === '>' || char === '<') {
      // 2>&1, > file, &> file: drop the descriptor and the target.
      if (/^[\d&]$/.test(word ?? '')) word = null;
      endWord();
      const target = /^[<>]+&?\s*[^\s|;&]*/.exec(line.slice(i))![0];
      i += target.length - 1;
    } else if (char === '&' && line[i + 1] === '>') {
      endWord();
    } else if ('|;&\n()'.includes(char)) {
      endWord();
      const and = char === '&' && line[i + 1] === '&';
      const pipe = char === '&' && line[i - 1] === '|'; // `|&`
      if (and) i++;
      else if (char === '&' && !pipe) commands.length = began;
      commands.push([]);
      if (';&\n'.includes(char) && !and && !pipe) began = commands.length - 1;
    } else if (/\s/.test(char)) {
      endWord();
    } else {
      word = (word ?? '') + char;
    }
  }
  endWord();
  return commands.filter(words => words.length);
}

/** The checks a shell command runs, one per simple command that is one. */
export function checksIn(line: string): Check[] {
  return commandsIn(line).flatMap(words => {
    // Leading VAR=value.
    const start = words.findIndex(word => !/^\w+=/.test(word));
    const command = start < 0 ? '' : words.slice(start).join(' ');
    const match = CHECK_COMMAND.exec(command);
    if (!match || NOT_A_RUNNER.test(command)) return [];
    const rest = command
      .slice(match.index + match[0].length)
      .split(' ')
      .filter(Boolean);
    const targets: string[] = [];
    const filters: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      if (FILTER_OPTION.test(rest[i])) {
        const takesNext =
          !rest[i].includes('=') && rest[i + 1] && !rest[i + 1].startsWith('-');
        filters.push(takesNext ? `${rest[i]} ${rest[++i]}` : rest[i]);
      } else if (!rest[i].startsWith('-') && !SUBCOMMAND.has(rest[i])) {
        targets.push(rest[i].replace(/^\.\//, '').replace(/\/+$/, ''));
      }
    }
    return [{ kind: match[0], targets, filters, command }];
  });
}

/** Whether a shell command runs tests, a typecheck or a linter. */
export const isCheckCommand = (line: string) => checksIn(line).length > 0;

const within = (target: string, whole: string) =>
  target === whole ||
  target.startsWith(`${whole}/`) ||
  target.startsWith(`${whole}::`);

/** Whether `now` checks everything `before` did, so its result replaces it. */
export const covers = (now: Check, before: Check): boolean =>
  now.kind === before.kind &&
  now.filters.every(filter => before.filters.includes(filter)) &&
  (now.targets.length === 0 ||
    (before.targets.length > 0 &&
      before.targets.every(target =>
        now.targets.some(whole => within(target, whole))
      )));
