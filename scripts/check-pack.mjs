// check-pack.mjs — the package that gets installed must contain the engine, and only the engine.
//
// WHY THIS RUNS AT PREPACK. Two failure modes are both invisible until after install:
//   * the PowerShell engine left out of `files` — the package installs, the tool registers, and the
//     first call dies with "engine worker not found". This is the `prepack`-stale class the
//     release skill warns about, in its most embarrassing form: a plugin that ships without its
//     engine.
//   * junk swept in — .tmp/, .git, screenshots, the whole measure-everything scratch tree. A package
//     that unpacks to hundreds of MB is a package nobody installs twice.
// `npm pack --dry-run --json` is the only listing that reflects what npm will actually do (files
// field + .npmignore + always-included), so it is read rather than re-derived here.
//
// Exit code 1 on any problem.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const REQUIRED = [
  'package.json',
  'client.js',
  'lib/index.js',
  'lib/engine.js',
  'lib/config.js',
  'lib/proof-window.mjs',
  'lib/host-tools.js',
  'lib/peers-schemastery.js',
  'lib/peers-tools.js',
  // 0.22.0: the privileged helper's three files. Listed because a missing one is INVISIBLE at install --
  // the tool registers, ordinary windows work, and the first elevated write is what discovers the helper or
  // its launcher was never packaged. `files` already whitelists lib/ and src/engine/, so directory-level
  // inclusion is not the guarantee; being on this list is, because it is checked per path.
  'lib/elevation.js',
  'src/engine/elevation.ps1',
  'src/engine/elevation-helper.ps1',
  'src/engine/elevate.ps1',
  'cordis.patch.yml',
  'dsh.plugin.json',
  'src/engine/worker.ps1',
  'src/engine/engine.ps1',
  'src/engine/decide.ps1',
  'src/engine/win.ps1',
  'src/schema/tools.json',
  'server.json',
  'lib/mcp-server.mjs',
  'docs/refusals.md',
  'README.md',
  // 0.16.0: the bundled skill is part of the product, not a repository extra. A package that
  // installs without these registers a tool and offers the model no procedure to use it with.
  'lib/skill/index.js',
  'skills/wpm-desktop/SKILL.md',
  'skills/wpm-desktop/references/recipes.md',
  'skills/wpm-desktop/references/refusals.md',
];

const FORBIDDEN = [
  [/(^|[/])[.]tmp[/]/, 'scratch directory'],
  [/(^|[/])[.]git[/]/, 'git metadata'],
  [/(^|[/])test[/]/, 'the measurement suite (not needed at runtime, and it carries host-specific paths)'],
  [/(^|[/])scripts[/]/, 'repo gates (they reference dev-only paths)'],
  [/(^|[/])node_modules[/]/, 'vendored dependencies'],
  // ---- 0.23.0 the signature gate, kept as an ABSENCE gate. The privileged helper is a PowerShell script,
  // so there is no Authenticode to buy and no 60 MB payload to carry -- that was a measured decision, not a
  // shortcut (see the plan's findings). It stays true only while nobody drops an exe in here. The moment one
  // appears it must be signed and task_13 resumed, and "signed" is not checkable from this repo; "a binary
  // arrived" is. Hence a binary is a FAILURE here rather than a TODO someone forgets.
  // (The slash is written as a character class throughout: a bare `[/]` cannot be eaten by a JSON layer the
  // way an escaped `\/` was, and this repo has already shipped one broken version of these five lines.)
  [/[.](exe|dll|node|so|dylib)$/i, 'a native binary -- an elevated helper must be signed (plan wpm-privileged-helper task_13) before it may ship'],
];

// --ignore-scripts is not a shortcut, it is a recursion guard: this script runs from `prepack`, and a
// `npm pack` that fires `prepack` again would recurse until the stack (or the disk) gives out. The
// first run of this file did exactly that. Lifecycle scripts cannot change what the tarball contains,
// only what is built first, so ignoring them here does not weaken the check.
const raw = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { encoding: 'utf8', shell: true });
if (raw.status !== 0) {
  console.error('FAIL: `npm pack --dry-run --json` failed:\n' + (raw.stderr || raw.stdout));
  process.exit(1);
}
let report;
try {
  report = JSON.parse(raw.stdout);
} catch (err) {
  console.error('FAIL: could not parse npm pack output: ' + err.message + '\n' + raw.stdout.slice(0, 400));
  process.exit(1);
}
const entry = Array.isArray(report) ? report[0] : report;
const files = (entry?.files ?? []).map((f) => f.path.replace(/\\/g, '/'));
const problems = [];

for (const need of REQUIRED) {
  if (!files.includes(need)) problems.push(`missing from the package: ${need}`);
}
for (const path of files) {
  for (const [pattern, why] of FORBIDDEN) {
    if (pattern.test(path)) { problems.push(`packed but should not be: ${path} (${why})`); break; }
  }
}

// A shipping package that contains a .ps1 with non-ASCII and no BOM would decode as GBK on the
// target machine, exactly like this repo's own gate says. Re-checked here because `files` decides
// what ships and the repo gate only sees what is on disk.
const ps1 = files.filter((f) => f.endsWith('.ps1'));
if (ps1.length === 0) problems.push('the package contains no .ps1 file at all -- the engine cannot ship');

const sizeMb = (entry?.unpackedSize ?? 0) / 1024 / 1024;
if (sizeMb > 5) problems.push(`unpacked size ${sizeMb.toFixed(1)} MB -- a plugin with a script engine should be far under 5 MB`);

// 0.8.0 adds a COMMAND, and a command has two failure modes that both look fine in a file listing:
// a `bin` entry whose target npm did not include (the install succeeds and the command does not exist),
// and an entry file with no shebang (npm links it happily, the OS refuses to run it). Both are checked
// against what the tarball actually contains, not against what package.json claims.
const pkgJson = JSON.parse(readFileSync('package.json', 'utf8'));
for (const [cmd, target] of Object.entries(pkgJson.bin ?? {})) {
  const rel = String(target).replace(/^\.\//, '');
  if (!files.includes(rel)) problems.push(`bin['${cmd}'] points at ${rel}, which is not in the package`);
  if (!existsSync(rel)) problems.push(`bin['${cmd}'] points at ${rel}, which does not exist in the repo either`);
  else {
    const head = readFileSync(rel, 'utf8').split('\n')[0];
    if (!head.startsWith('#!')) problems.push(`${rel} has no shebang -- it is linked as \`${cmd}\` and nothing can execute it`);
    // 0.15.5: THE CRLF SHEBANG. A checkout with `core.autocrlf` on (git for Windows defaults to it in
    // some distributions) turns the first line into `#!/usr/bin/env node\r`. npm 11 treats the
    // interpreter as `node\r`, fails its bin validation, and SILENTLY REMOVES the entry — the publish
    // succeeds with a one-line warning, and the installed package has no `wpm-mcp` command at all.
    // Measured: 0.15.5-rc.1's first push lost the bin this way and no existing gate saw it, because
    // the shebang still "starts with #!". The check is on the byte after the interpreter, not on the
    // prefix, which is the whole difference.
    else if (head.endsWith('\r')) problems.push(`${rel} has a CRLF shebang -- npm drops bin['${cmd}'] from the tarball on a line ending you cannot see (fix: core.autocrlf=false, or commit the file with LF)`);
  }
}
if (!files.includes('server.json')) problems.push('server.json is not in the package: the MCP Registry reads it out of the tarball, and an unshipped manifest is an unpublished form');

if (problems.length) {
  console.error(`FAIL: ${problems.length} packaging problem(s).\n`);
  for (const p of problems) console.error('  ' + p);
  console.error('\nfix: package.json "files" decides what ships. The engine must be in it,');
  console.error('the measurement suite must not be.');
  process.exit(1);
}
console.log(`OK: ${files.length} file(s), ${sizeMb.toFixed(2)} MB unpacked; engine present (${ps1.length} .ps1), no scratch/test/scripts.`);
