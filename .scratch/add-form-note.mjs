import { readFileSync, writeFileSync } from 'node:fs';
const files = ['CHANGELOG.md','CHANGELOG.zh.md','CHANGELOG.ja.md','CHANGELOG.ko.md','CHANGELOG.fr.md','CHANGELOG.de.md','CHANGELOG.it.md','CHANGELOG.es.md','CHANGELOG.pt.md','CHANGELOG.ru.md'];
const marker = 'turns both arms red — recorded here because an assertion nobody has seen fail is a wish.';
const add = [
  marker,
  '',
  '### The setting is also a control',
  '',
  '`hudLanguage` was resolved and forwarded but had no row in the settings card: a setting reachable only',
  'through `WPM_HUD_LANGUAGE` is a setting the GUI does not have. It is now in the always-visible group',
  '(a display preference, not a permission -- the folded group is where a setting goes to be forgotten)',
  'with its own description in all ten card languages, and the three client contract counts moved with it',
  '(24 fields, 22 live). The form suites are what caught the omission: they failed on the count before any',
  'of this was written down.',
].join('\n');
let n = 0;
for (const f of files) {
  const s = readFileSync(f, 'utf8');
  if (!s.includes(marker)) { console.log('MISS', f); continue; }
  writeFileSync(f, s.replace(marker, add));
  n++;
}
console.log('updated', n, 'changelogs');