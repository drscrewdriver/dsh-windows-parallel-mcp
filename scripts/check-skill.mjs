// check-skill.mjs — the bundled skill must be loadable, well-frontmattered, and shipped.
//
// THREE FAILURE MODES, all silent, all seen in the wild:
//   1. The skill exists in the repo but not in `package.json#files`, so it installs without its
//      SKILL.md and the provider throws on the first turn that asks for it. The pack gate lists
//      FILES; it says nothing about whether a skill resolves.
//   2. The frontmatter does not parse (a CRLF checkout, a missing closing `---`, a stray comment),
//      so `description`/`whenToUse` are empty and the model never discovers the skill.
//   3. A `references/` file the SKILL.md points at is missing from the package — the model is told
//      to read a file that is not there.
//
// WHAT THIS DOES NOT DO: it does not boot a Cordis host. The provider is exercised through a stub
// ctx (the same shape dsh-browser-cdp's bundled skill uses), which proves the provider contract —
// list() returns exactly one candidate, get() returns the body with the frontmatter stripped, and a
// wrong name returns undefined — without pretending to be an integration test.
import { readFileSync, existsSync, readdirSync } from 'node:fs';

const NAME = 'wpm-desktop';
const failures = [];
const note = (ok, label, detail = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures.push(label);
};

console.log('check-skill');

const skillFile = `skills/${NAME}/SKILL.md`;
note(existsSync(skillFile), 'SKILL.md exists', skillFile);
if (!existsSync(skillFile)) {
  console.log('check-skill: FAIL');
  process.exit(1);
}

// ---- 1. frontmatter parses, and carries the two fields discovery needs -------------------------
const raw = readFileSync(skillFile, 'utf8');
const crlf = (raw.match(/\r\n/g) || []).length;
note(crlf === 0, 'SKILL.md is LF (a CRLF checkout breaks the frontmatter parse)', crlf ? `${crlf} CRLF lines` : '');

const mod = await import('../lib/skill/index.js');
const sections = [];
let providerFactory = null;
mod.apply({
  inject(names, cb) {
    cb(names.includes('skills')
      ? { skills: { registerProvider: (f) => { providerFactory = f; } } }
      : { systemPrompt: { section: (s) => sections.push(s) } });
  },
});

note(typeof providerFactory === 'function', 'apply() registers a skill provider');
const provider = providerFactory();
const list = await provider.list();
note(list.length === 1 && list[0].name === NAME, 'list() returns the one candidate', list.map((c) => c.name).join(','));
const candidate = list[0];
note(typeof candidate.description === 'string' && candidate.description.length > 40, 'candidate carries a real description', `${(candidate.description || '').length}c`);
note(typeof candidate.whenToUse === 'string' && candidate.whenToUse.length > 20, 'candidate carries whenToUse', `${(candidate.whenToUse || '').length}c`);
note(candidate.invocation?.modelInvocable === true && candidate.invocation?.userInvocable === true, 'invocation is model- and user-invocable');
note(candidate.source === 'bundled' && candidate.rank === 600, 'ranked as a bundled skill (600, user copies win)', `${candidate.source}/${candidate.rank}`);

// ---- 2. get() returns the body, not the frontmatter -------------------------------------------
const got = await provider.get({ name: NAME });
note(typeof got?.content === 'string' && got.content.length > 1000, 'get() returns the body', `${got?.content?.length ?? 0}c`);
note(!(got?.content ?? '').trimStart().startsWith('---'), 'the YAML header is not part of the body');
note((await provider.get({ name: 'nope' })) === undefined, 'an unknown name returns undefined');

// ---- 3. every reference the skill points at is present -----------------------------------------
const body = got.content;
const referenced = [...body.matchAll(/`references\/([a-z-]+\.md)`/g)].map((m) => m[1]);
const onDisk = existsSync(`skills/${NAME}/references`) ? readdirSync(`skills/${NAME}/references`) : [];
note(referenced.length >= 2, 'the skill points at its reference files', referenced.join(', '));
const missingRefs = [...new Set(referenced)].filter((r) => !onDisk.includes(r));
note(missingRefs.length === 0, 'every referenced file exists beside it', missingRefs.length ? `missing: ${missingRefs.join(', ')}` : `${onDisk.length} file(s)`);

// ---- 4. the package would actually ship it ----------------------------------------------------
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
note(pkg.exports?.['./skill'] === './lib/skill/index.js', 'package.json exports ./skill', String(pkg.exports?.['./skill']));
note((pkg.files ?? []).includes('skills/'), 'package.json files includes skills/');
note((pkg.files ?? []).includes('lib/skill/'), 'package.json files includes lib/skill/');
const patch = readFileSync('cordis.patch.yml', 'utf8');
note(patch.includes(`${pkg.name}/skill`), 'the bundle patch mounts the skill row', `${pkg.name}/skill`);

// ---- 5. the prompt section names the skill so the model can load it ----------------------------
note(sections.length === 1, 'apply() adds exactly one system-prompt section', String(sections.length));
const section = sections[0] ?? {};
note(section.text?.includes(`\`${NAME}\``), 'the prompt section names the skill', section.name ?? '');

console.log(failures.length === 0 ? 'check-skill: PASS' : `check-skill: FAIL (${failures.length})`);
process.exit(failures.length === 0 ? 0 : 1);
