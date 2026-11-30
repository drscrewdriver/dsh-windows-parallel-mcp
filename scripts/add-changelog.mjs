// add-changelog.mjs — insert one release block into all ten CHANGELOG files at the same anchor.
//
// WHY ONE SCRIPT FOR TEN FILES. check-i18n.mjs asserts that every translated CHANGELOG keeps the
// English heading COUNT. A heading added to CHANGELOG.md alone turns nine files red, and the nine
// bodies in this repository are English anyway (measured — the 0.14.0 block is identical in all ten),
// so translating per-language is a decision nobody has made and not one a release may invent.
//
// Usage: node scripts/add-changelog.mjs <path-to-block.md> [--check]
//   The block file starts with its own `## <version> — <date>` heading. Newest-first: it is inserted
//   above the current first heading.
import { readFileSync, writeFileSync } from 'node:fs';

const CHANGELOGS = ['CHANGELOG.md', 'CHANGELOG.zh.md', 'CHANGELOG.ja.md', 'CHANGELOG.ko.md',
  'CHANGELOG.fr.md', 'CHANGELOG.de.md', 'CHANGELOG.it.md', 'CHANGELOG.es.md', 'CHANGELOG.pt.md',
  'CHANGELOG.ru.md'];

const blockPath = process.argv[2];
const checkOnly = process.argv.includes('--check');
if (!blockPath) {
  console.error('usage: node scripts/add-changelog.mjs <block.md> [--check]');
  process.exit(2);
}
const block = readFileSync(blockPath, 'utf8').replace(/\r\n/g, '\n').trimEnd() + '\n';
const heading = block.split('\n')[0];
if (!/^## /.test(heading)) {
  console.error(`block must start with a "## " heading, got ${JSON.stringify(heading.slice(0, 40))}`);
  process.exit(2);
}

const results = [];
const problems = [];
for (const file of CHANGELOGS) {
  const raw = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (raw.includes(heading)) { results.push({ file, action: 'already present' }); continue; }
  const at = raw.search(/^## /m);
  if (at === -1) { problems.push(`${file}: no existing "## " heading to insert above`); continue; }
  const after = raw.slice(0, at) + block + '\n' + raw.slice(at);
  if (checkOnly) { results.push({ file, action: 'would insert' }); continue; }
  writeFileSync(file, after);
  results.push({ file, action: 'inserted' });
}

for (const r of results) console.log(`  ${r.file.padEnd(18)} ${r.action}`);
if (problems.length) { console.error('\n' + problems.join('\n')); process.exit(1); }

// The invariant the i18n gate enforces, checked here so a release does not discover it later.
const counts = CHANGELOGS.map((f) => (readFileSync(f, 'utf8').match(/^## /gm) || []).length);
const allEqual = counts.every((c) => c === counts[0]);
console.log(`heading counts: ${counts.join('/')} ${allEqual ? '(equal)' : '(MISMATCH)'}`);
process.exit(allEqual ? 0 : 1);
