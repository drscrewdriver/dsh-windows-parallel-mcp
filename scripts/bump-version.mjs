// bump-version.mjs — move every version marker in this repository to one version, in one step.
//
// WHY A SCRIPT. A release touches package.json, dsh.plugin.json, server.json (TWICE — the document
// version and the package entry) and the "Current release:" line of ten READMEs. Doing that by hand
// is how a tarball ends up at 0.15.5 while the MCP registry entry still advertises 0.15.4 — a lie
// that survives until someone installs it. The gate at the end proves all five places agree.
//
// Usage: node scripts/bump-version.mjs 0.15.5-rc.1 [--check]
//   --check   assert the tree already agrees on one version and exit 0/1, without writing.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const next = process.argv[2];
const checkOnly = process.argv.includes('--check');
if (!next) {
  console.error('usage: node scripts/bump-version.mjs <version> [--check]');
  process.exit(2);
}
if (!/^\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(next)) {
  console.error(`refusing "${next}": expected N.N.N or N.N.N-rc.M`);
  process.exit(2);
}

const READMES = ['README.md', 'README.zh.md', 'README.ja.md', 'README.ko.md', 'README.fr.md',
  'README.de.md', 'README.it.md', 'README.es.md', 'README.pt.md', 'README.ru.md'];

/** @type {{file: string, before: string, after: string}[]} */
const edits = [];
/** @type {string[]} */
const problems = [];

function patchJson(file, mutate, expectedKeys) {
  const raw = readFileSync(file, 'utf8');
  const json = JSON.parse(raw);
  const before = [];
  mutate(json, before);
  const after = JSON.stringify(json, null, 2) + '\n';
  const seen = before.filter(Boolean);
  if (seen.length !== expectedKeys) problems.push(`${file}: expected ${expectedKeys} version field(s), found ${seen.length}`);
  if (checkOnly && seen.some((v) => v !== next)) problems.push(`${file}: fields are ${seen.join('/')} -> want ${next}`);
  if (raw !== after) edits.push({ file, before: seen.join('/'), after: next, body: after });
}

patchJson('package.json', (json, before) => {
  before.push(json.version);
  json.version = next;
  if (json.publishConfig && 'tag' in json.publishConfig) json.publishConfig.tag = 'latest';
}, 1);

patchJson('dsh.plugin.json', (json, before) => {
  before.push(json.version);
  json.version = next;
}, 1);

patchJson('server.json', (json, before) => {
  before.push(json.version);
  json.version = next;
  for (const p of json.packages ?? []) {
    if ('version' in p) { before.push(p.version); p.version = next; }
  }
}, 2);

for (const file of READMES) {
  if (!existsSync(file)) { problems.push(`${file}: missing`); continue; }
  const raw = readFileSync(file, 'utf8');
  const m = raw.match(/Current release: (\d+\.\d+\.\d+(?:-rc\.\d+)?)/);
  if (!m) { problems.push(`${file}: no "Current release:" line`); continue; }
  if (m[1] !== next && checkOnly) problems.push(`${file}: says ${m[1]} -> want ${next}`);
  const after = raw.replace(m[0], `Current release: ${next}`);
  if (raw !== after) edits.push({ file, before: m[1], after: next, body: after });
}

if (checkOnly) {
  console.log(problems.length === 0
    ? `versions agree: ${next} (package.json, dsh.plugin.json, server.json x2, 10 READMEs)`
    : 'VERSION DRIFT:\n  ' + problems.join('\n  '));
  process.exit(problems.length === 0 ? 0 : 1);
}

if (problems.length > 0) {
  console.error('refusing to write a partial bump:\n  ' + problems.join('\n  '));
  process.exit(1);
}
for (const e of edits) writeFileSync(e.file, e.body);
console.log(`${edits.length} file(s) moved to ${next}`);
for (const e of edits) console.log(`  ${e.file.padEnd(18)} ${e.before} -> ${e.after}`);
