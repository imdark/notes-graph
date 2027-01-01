// What one source file declares, calls and imports, read with tree-sitter.
// The code graph (scripts/code-graph.mjs) joins these records across files.
//
// A record is plain JSON, kept in the graph's cache:
//   decls    {n: name, k: kind, s/e: start and end offset, l/el: first and last
//            line, p: index of the enclosing declaration or -1, x: exported,
//            d: default export, t: its type's name, b: base classes,
//            i: implemented interfaces}
//   calls    {n: name, r: receiver as in `r.n()`, l: line, s: offset}
//   imports  {m: module, k: import | reexport | dynamic, l/el: first and last
//            line, names: [[exported name, local name]]}; '*' stands for everything
//   exports  [[exported name, local name]] of `export { a as b }`
//   locals   {n: name, s/e: where it is in scope, t: its type's name}
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';

/** Part of the cache's file name: raise it when a record changes. */
export const PARSER_VERSION = 1;

// The tsx grammar reads plain JavaScript too.
const GRAMMARS = {
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'tsx',
  '.js': 'tsx',
  '.mjs': 'tsx',
  '.cjs': 'tsx',
  '.jsx': 'tsx',
  '.rs': 'rust',
  '.py': 'python',
};
const FAMILIES = { typescript: 'js', tsx: 'js', rust: 'rust', python: 'python' };

export const EXTENSIONS = Object.keys(GRAMMARS);
export const familyOf = file => FAMILIES[GRAMMARS[extname(file)]];

const JS_QUERY = `
(class_declaration name: (_) @name) @class
(abstract_class_declaration name: (_) @name) @class
(interface_declaration name: (_) @name) @interface
(type_alias_declaration name: (_) @name) @type
(enum_declaration name: (_) @name) @enum
(internal_module name: (_) @name) @namespace
(function_declaration name: (_) @name) @function
(generator_function_declaration name: (_) @name) @function
(function_signature name: (_) @name) @function
(method_definition name: (_) @name) @method
(method_signature name: (_) @name) @method
(abstract_method_signature name: (_) @name) @method
(public_field_definition name: (_) @name) @field
(property_signature name: (_) @name) @property
(pair key: (property_identifier) @name
  value: [(arrow_function) (function_expression)]) @property
(variable_declarator name: (identifier) @name) @variable
(required_parameter pattern: (identifier) @name) @param
(optional_parameter pattern: (identifier) @name) @param
(arrow_function parameter: (identifier) @name) @param
(shorthand_property_identifier_pattern) @destructured
(pair_pattern value: (identifier) @destructured)
(array_pattern (identifier) @destructured)
(rest_pattern (identifier) @destructured)
(assignment_pattern left: (identifier) @destructured)
(for_in_statement left: (identifier) @destructured)
(catch_clause parameter: (identifier) @destructured)
(function_expression name: (identifier) @destructured)

(call_expression function: (identifier) @callee)
(call_expression function: (member_expression
  object: (_) @receiver property: (_) @callee))
(new_expression constructor: (identifier) @callee)
(new_expression constructor: (member_expression
  object: (_) @receiver property: (_) @callee))

(import_statement source: (string) @source) @import
(export_statement source: (string) @source) @reexport
(export_statement !source) @export
(call_expression function: (import)
  arguments: (arguments . (string) @source)) @dynamic
(call_expression function: (identifier) @require
  arguments: (arguments . (string) @source)) @dynamic
`;

const JSX_QUERY = `
(jsx_opening_element name: (identifier) @component)
(jsx_self_closing_element name: (identifier) @component)
`;

const RUST_QUERY = `
(function_item name: (_) @name) @function
(function_signature_item name: (_) @name) @function
(struct_item name: (_) @name) @struct
(enum_item name: (_) @name) @enum
(union_item name: (_) @name) @struct
(trait_item name: (_) @name) @trait
(type_item name: (_) @name) @type
(mod_item name: (_) @name body: (_)) @module
(const_item name: (_) @name) @variable
(static_item name: (_) @name) @variable
(macro_definition name: (_) @name) @macro
(impl_item type: (_) @name) @impl

(call_expression function: (identifier) @callee)
(call_expression function: (field_expression
  value: (_) @receiver field: (_) @callee))
(call_expression function: (scoped_identifier
  path: (_) @receiver name: (_) @callee))
(call_expression function: (generic_function
  function: (identifier) @callee))
(call_expression function: (generic_function
  function: (field_expression value: (_) @receiver field: (_) @callee)))
(call_expression function: (generic_function
  function: (scoped_identifier path: (_) @receiver name: (_) @callee)))
(macro_invocation macro: (identifier) @callee)
`;

const PYTHON_QUERY = `
(class_definition name: (_) @name) @class
(function_definition name: (_) @name) @function
(module (expression_statement
  (assignment left: (identifier) @name) @variable))

(call function: (identifier) @callee)
(call function: (attribute object: (_) @receiver attribute: (_) @callee))

(import_statement name: (dotted_name) @source) @import
(import_statement name: (aliased_import
  name: (dotted_name) @source alias: (_) @alias)) @import
(import_from_statement module_name: (_) @source) @import
`;

const QUERIES = {
  typescript: JS_QUERY,
  tsx: JS_QUERY + JSX_QUERY,
  rust: RUST_QUERY,
  python: PYTHON_QUERY,
};

const DECLARATIONS = new Set([
  'class',
  'interface',
  'type',
  'enum',
  'namespace',
  'function',
  'method',
  'field',
  'property',
  'variable',
  'struct',
  'trait',
  'module',
  'macro',
  'impl',
]);

/** Calls that hand back an instance of the class they are given. */
const GIVES_INSTANCE = /^(get|use|create|inject|resolve|provide)/;

/** `DocsService` of `DocsService | null`, `Promise<DocsService>`, `List<T>`. */
export function typeName(text) {
  let type = text
    .replace(/^\s*:/, '')
    .replace(/\|\s*(null|undefined)\b|\b(null|undefined)\s*\|/g, '')
    .trim();
  const promised = /^Promise<([\s\S]*)>$/.exec(type);
  if (promised) type = typeName(promised[1]) ?? '';
  return /^([A-Z][\w$]*)(<[\s\S]*>)?$/.exec(type)?.[1];
}

/**
 * A receiver without what doesn't change its type: `await`, `!`, `?`, outer
 * brackets, and a call's arguments unless the first is a class.
 */
export function plainReceiver(text) {
  let out = text.replace(/\s+/g, ' ').trim();
  while (/^\((.*)\)$/.test(out) && closes(out, 0) === out.length - 1) {
    out = out.slice(1, -1).trim();
  }
  out = out.replace(/^await /, '');
  const made = /^new ([\w$]+)/.exec(out);
  if (made && !/\)\s*[.?!]/.test(out)) return `new ${made[1]}`;
  let plain = '';
  for (let i = 0; i < out.length; i++) {
    if (out[i] === '(') {
      const end = closes(out, i);
      if (end < 0) return '';
      const first = /^([A-Z][\w$]*)\s*(,|$)/.exec(out.slice(i + 1, end).trim());
      plain += `(${first?.[1] ?? ''})`;
      i = end;
    } else if (!/[\s!?]/.test(out[i])) {
      plain += out[i];
    }
  }
  return /^[\w$#.():]+$/.test(plain) && plain.length <= 120 ? plain : '';
}

/** Where the bracket opened at `start` closes, or -1. */
function closes(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

/** The class an expression makes or fetches an instance of. */
function instanceOf(text) {
  const plain = plainReceiver(text.length > 400 ? text.slice(0, 400) : text);
  const made = /^new ([\w$]+)$/.exec(plain);
  if (made) return made[1];
  const fetched = /(?:^|\.)([\w$]+)\(([A-Z][\w$]*)\)$/.exec(plain);
  return fetched && GIVES_INSTANCE.test(fetched[1]) ? fetched[2] : undefined;
}

const namesIn = list =>
  list
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    .split(',')
    .map(part => part.trim().replace(/^type\s+/, ''))
    .filter(Boolean)
    .map(part => {
      const [name, alias] = part.split(/\s+as\s+/);
      return [name, alias ?? name];
    });

/** The names an `import … from` or `export … from` statement brings in. */
function jsNames(text) {
  const clause = text
    .replace(/^\s*(import|export)\s+(type\s+(?!from\b|,))?/, '')
    .replace(/\s*(from\s*)?(['"])[^'"]*\2[\s\S]*$/, '');
  const names = [];
  const braces = /\{([\s\S]*)\}/.exec(clause);
  if (braces) names.push(...namesIn(braces[1]));
  const rest = clause.replace(/\{[\s\S]*\}/, '');
  const star = /\*(?:\s+as\s+([\w$]+))?/.exec(rest);
  if (star) names.push(['*', star[1] ?? '*']);
  const byDefault = /^\s*([\w$]+)\s*(,|$)/.exec(rest);
  if (byDefault) names.push(['default', byDefault[1]]);
  return names;
}

const SCOPES = new Set([
  'statement_block',
  'function_declaration',
  'generator_function_declaration',
  'function_expression',
  'arrow_function',
  'method_definition',
  'for_statement',
  'for_in_statement',
  'catch_clause',
  'class_static_block',
  'program',
]);

function scopeOf(node) {
  let at = node.parent;
  while (at.parent && !SCOPES.has(at.type)) at = at.parent;
  return at;
}

function up(node, types) {
  let at = node;
  while (at && !types.includes(at.type)) at = at.parent;
  return at;
}

const BODIES = ['class_body', 'interface_body', 'enum_body', 'object_type'];

/** `extends` and `implements` of a class or interface. */
function heritage(node, source) {
  const body = node.childForFieldName('body');
  const header = source
    .slice(node.startIndex, body?.startIndex ?? node.endIndex)
    .replace(/^[\s\S]*?\b(class|interface)\b/, '');
  const list = text =>
    (text ?? '')
      .replace(/<[^<>]*(<[^<>]*(<[^<>]*>[^<>]*)*>[^<>]*)*>/g, '')
      .split(',')
      .map(part => /^\s*(?:[\w$]+\.)*([\w$]+)\s*$/.exec(part)?.[1])
      .filter(Boolean);
  const found = /\bextends\b([\s\S]*?)(?:\bimplements\b([\s\S]*))?$/.exec(
    header
  );
  return found
    ? { b: list(found[1]), i: list(found[2]) }
    : { b: [], i: list(/\bimplements\b([\s\S]*)$/.exec(header)?.[1]) };
}

let engine;

/** Loads tree-sitter and its grammars from node_modules. */
export async function loadParser() {
  const require = createRequire(import.meta.url);
  const lib = dirname(require.resolve('@vscode/tree-sitter-wasm'));
  const { Parser, Language, Query } = require('@vscode/tree-sitter-wasm');
  await Parser.init({ locateFile: name => join(lib, name) });
  const parser = new Parser();
  const grammars = new Map();
  engine = {
    parser,
    async grammar(name) {
      if (!grammars.has(name)) {
        const language = await Language.load(
          join(lib, `tree-sitter-${name}.wasm`)
        );
        grammars.set(name, {
          language,
          query: new Query(language, QUERIES[name]),
        });
      }
      return grammars.get(name);
    },
  };
}

/** The record of one file; `loadParser` must have run. */
export async function parseFile(file, source) {
  const name = GRAMMARS[extname(file)];
  const { language, query } = await engine.grammar(name);
  engine.parser.setLanguage(language);
  const tree = engine.parser.parse(source);
  try {
    return readTree(tree.rootNode, query, source, FAMILIES[name]);
  } finally {
    tree.delete();
  }
}

function readTree(root, query, source, family) {
  const textOf = node => source.slice(node.startIndex, node.endIndex);
  const lineOf = node => node.startPosition.row + 1;
  const decls = [];
  const calls = [];
  const imports = [];
  const exports = [];
  const loose = [];

  const declare = (kind, node, nameNode, extra = {}) => {
    let name = textOf(nameNode).replace(/^(['"])(.*)\1$/, '$2');
    // `impl<T> Store<T>` and `impl Display for a::Store` are both on Store.
    if (kind === 'impl') name = /([\w]+)\s*(<[\s\S]*)?$/.exec(name)?.[1] ?? name;
    decls.push({
      n: name,
      k: kind,
      s: node.startIndex,
      e: node.endIndex,
      l: lineOf(nameNode),
      el: node.endPosition.row + 1,
      ...extra,
    });
  };

  const typeOfNode = node => {
    const annotation =
      node.childForFieldName('type') ?? node.childForFieldName('return_type');
    if (annotation) return typeName(textOf(annotation));
    const value = node.childForFieldName('value');
    return value ? instanceOf(textOf(value)) : undefined;
  };

  const readVariable = (node, nameNode) => {
    const value = node.childForFieldName('value');
    const statement = node.parent;
    const holder = statement.parent;
    const top =
      holder?.type === 'program' ||
      holder?.type === 'export_statement' ||
      up(holder, ['internal_module', 'statement_block'])?.type ===
        'internal_module';
    const isFunction =
      value?.type === 'arrow_function' || value?.type === 'function_expression';
    const t = isFunction ? undefined : typeOfNode(node);
    if (top || isFunction) {
      declare(isFunction ? 'function' : 'variable', node, nameNode, {
        t,
        x: holder?.type === 'export_statement' || undefined,
      });
    } else {
      loose.push({ node: nameNode, t });
    }
  };

  const readDeclaration = (kind, node, nameNode) => {
    if (family !== 'js') {
      const method =
        family === 'python' &&
        kind === 'function' &&
        up(node.parent, ['class_definition', 'function_definition'])?.type ===
          'class_definition';
      const bases =
        family === 'python' && kind === 'class'
          ? node.childForFieldName('superclasses')
          : null;
      declare(method ? 'method' : kind, node, nameNode, {
        ...(bases
          ? { b: [...textOf(bases).matchAll(/\b(\w+)\s*[,)]/g)].map(m => m[1]) }
          : {}),
      });
      return;
    }
    if (kind === 'variable') return readVariable(node, nameNode);
    const exported = node.parent?.type === 'export_statement';
    const extra = {
      x: exported || undefined,
      d:
        (exported && /^export\s+default\b/.test(textOf(node.parent))) ||
        undefined,
    };
    if (kind === 'class' || kind === 'interface') {
      Object.assign(extra, heritage(node, source));
    } else if (['method', 'field', 'property', 'function'].includes(kind)) {
      extra.t = typeOfNode(node);
    }
    declare(kind, node, nameNode, extra);
  };

  const readParameter = (node, nameNode) => {
    const t = node.type === 'arrow_function' ? undefined : typeOfNode(node);
    // `constructor(private readonly docs: DocsService)` declares a field.
    if (
      node.type !== 'arrow_function' &&
      /^(@[\s\S]*\s)?(public|private|protected|readonly|override)\s/.test(
        source.slice(node.startIndex, nameNode.startIndex)
      )
    ) {
      declare('field', node, nameNode, { t, ofClass: true });
    }
    loose.push({ node: nameNode, t });
  };

  const readPythonImport = (node, moduleNode, alias) => {
    const text = textOf(node);
    const from = /^from\b[\s\S]*?\bimport\b([\s\S]*)$/.exec(text);
    const m = textOf(moduleNode);
    imports.push({
      m,
      k: 'import',
      l: lineOf(node),
      el: node.endPosition.row + 1,
      names: from
        ? namesIn(from[1].replace(/[()]/g, '').replace(/#.*$/gm, ''))
        : [['*', alias ? textOf(alias) : m]],
    });
  };

  for (const { captures } of query.matches(root)) {
    const at = {};
    for (const { name, node } of captures) at[name] = node;
    const callee = at.callee ?? at.component;
    if (callee) {
      const n = textOf(callee);
      // <div> is not a component.
      if (at.component && !/^[A-Z]/.test(n)) continue;
      const call = { n, l: lineOf(callee), s: callee.startIndex };
      if (at.receiver) call.r = plainReceiver(textOf(at.receiver));
      calls.push(call);
    } else if (at.source) {
      if (at.require && textOf(at.require) !== 'require') continue;
      const node = at.import ?? at.reexport ?? at.dynamic;
      if (family === 'python') {
        readPythonImport(node, at.source, at.alias);
        continue;
      }
      imports.push({
        m: textOf(at.source).slice(1, -1),
        k: at.dynamic ? 'dynamic' : at.reexport ? 'reexport' : 'import',
        l: lineOf(node),
        el: node.endPosition.row + 1,
        names: at.dynamic ? [] : jsNames(textOf(node)),
      });
    } else if (at.export) {
      const text = textOf(at.export);
      const list = /^export\s+(?:type\s+)?\{([\s\S]*)\}/.exec(text);
      if (list) {
        exports.push(...namesIn(list[1]).map(([local, name]) => [name, local]));
      }
      const byDefault = /^export\s+default\s+([\w$]+)\s*;?\s*$/.exec(text);
      if (byDefault) exports.push(['default', byDefault[1]]);
    } else if (at.destructured) {
      loose.push({ node: at.destructured, destructured: true });
    } else if (at.param) {
      readParameter(at.param, at.name);
    } else {
      const kind = Object.keys(at).find(key => DECLARATIONS.has(key));
      if (kind) readDeclaration(kind, at[kind], at.name);
    }
  }

  nest(decls);

  // A local matters only when something is called by or on its name.
  const wanted = new Set();
  for (const { n, r } of calls) {
    wanted.add(r === undefined ? n : /^[\w$]+/.exec(r)?.[0]);
  }
  const locals = [];
  for (const { node, t, destructured } of loose) {
    const n = textOf(node);
    if (!wanted.has(n)) continue;
    const scope = scopeOf(node);
    let type = t;
    if (destructured) {
      // `const { docsService } = useServices({ DocsService })`
      const made = up(node, ['variable_declarator', ...BODIES]);
      const value =
        made?.type === 'variable_declarator' &&
        made.childForFieldName('value');
      const service = n[0].toUpperCase() + n.slice(1);
      if (
        value &&
        /^useServices\(/.test(textOf(value)) &&
        new RegExp(`\\b${service.replace(/\$/g, '\\$')}\\b`).test(textOf(value))
      ) {
        type = service;
      }
    }
    locals.push({ n, s: scope.startIndex, e: scope.endIndex, t: type });
  }
  return { decls, calls, imports, exports, locals };
}

const CLASS_LIKE = new Set(['class', 'interface']);

/** Sorts declarations by position and links each to the one around it. */
function nest(decls) {
  decls.sort((a, b) => a.s - b.s || b.e - a.e);
  const open = [];
  decls.forEach((decl, i) => {
    while (open.length && decls[open.at(-1)].e <= decl.s) open.pop();
    const around = decl.ofClass
      ? open.findLast(j => CLASS_LIKE.has(decls[j].k))
      : open.at(-1);
    decl.p = around ?? -1;
    delete decl.ofClass;
    open.push(i);
  });
}
