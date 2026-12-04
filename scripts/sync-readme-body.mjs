// sync-readme-body.mjs — propagate the English README body into the nine translated copies.
//
// WHY A SCRIPT AND NOT TEN PASTES. check-i18n.mjs asserts that everything from the `> **Current release: `
// line down is BYTE-IDENTICAL across all ten READMEs, and that each translated file keeps its own localized
// summary above that line. That is the whole design: one authoritative text, nine honest wrappers. It also
// means a documentation edit to README.md alone turns the gate red in nine places, and the fix is ten
// copies of the same paste -- the kind of manual step that eventually gets skipped, at which point the
// translated files are saying "the English below is canonical" about a body that is no longer the English.
//
// This copies the body and nothing else. It never touches a line above the anchor, so a refined localized
// summary survives, and --check reports the drift without writing it.
//
// Usage: node scripts/sync-readme-body.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';

const LANGS = ['zh', 'ja', 'ko', 'fr', 'de', 'it', 'es', 'pt', 'ru'];
const ANCHOR = '> **Current release: ';

/** @param {string} text */
const splitAtAnchor = (text) => {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.startsWith(ANCHOR));
  if (i < 0) return null;
  return { head: lines.slice(0, i), body: lines.slice(i) };
};

const checkOnly = process.argv.includes('--check');
const source = readFileSync('README.md', 'utf8');
const src = splitAtAnchor(source);
if (!src) {
  console.error('FAIL: README.md has no "Current release" anchor line');
  process.exit(1);
}
const bodyText = src.body.join('\n');

const drifted = [];
for (const lang of LANGS) {
  const file = `README.${lang}.md`;
  const current = readFileSync(file, 'utf8');
  const parts = splitAtAnchor(current);
  if (!parts) {
    console.error(`FAIL: ${file} has no anchor line (its localized summary block was removed?)`);
    process.exit(1);
  }
  if (parts.body.join('\n') === bodyText) continue;
  drifted.push(file);
  if (!checkOnly) {
    writeFileSync(file, parts.head.concat(src.body).join('\n'), 'utf8');
  }
  console.log(`  ${checkOnly ? 'DRIFT' : 'synced '} ${file}`);
}

if (checkOnly) {
  if (drifted.length) {
    console.error(`FAIL README-body: ${drifted.length} translated README(s) no longer reproduce the English body: ${drifted.join(', ')}`);
    console.error('      run: node scripts/sync-readme-body.mjs');
    process.exit(1);
  }
  console.log('OK README-body: 9 translated READMEs reproduce the English body byte for byte');
} else {
  console.log(drifted.length
    ? `OK README-body: ${drifted.length} file(s) synced, ${LANGS.length - drifted.length} already matched`
    : `OK README-body: all ${LANGS.length} translated READMEs already matched`);
}
