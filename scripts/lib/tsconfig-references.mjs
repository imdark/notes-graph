#!/usr/bin/env node
// Print the tsconfig files a tsconfig references, one path per line, so
// typecheck.sh can `tsc -b` them without also building (and emitting) the
// project it is about to check.
//
//   node scripts/lib/tsconfig-references.mjs packages/frontend/core/tsconfig.json
import { createRequire } from 'node:module';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const tsconfig = process.argv[2];
if (!tsconfig) {
  console.error('usage: tsconfig-references.mjs <tsconfig.json>');
  process.exit(2);
}

const { config, error } = ts.readConfigFile(tsconfig, ts.sys.readFile);
if (error) {
  console.error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  process.exit(2);
}

const dir = path.dirname(tsconfig);
for (const ref of config.references ?? []) {
  let p = path.join(dir, ref.path);
  if (existsSync(p) && statSync(p).isDirectory()) p = path.join(p, 'tsconfig.json');
  console.log(p);
}
