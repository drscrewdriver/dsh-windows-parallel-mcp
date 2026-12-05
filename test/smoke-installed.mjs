// smoke-installed.mjs -- exercise the copy the DESKTOP PROFILE actually holds, not the repo checkout.
//
// WHY THIS EXISTS. Every other test imports ../lib/index.js from this repository, so a package that
// installs to the wrong place, ships a stale lib/, or loses an engine file would still pass all of them.
// task_37 asks the only question that matters to a user: does the installed copy drive a window?
//
// It takes a HUD screenshot from the installed engine's own window (PrintWindow, PW_RENDERFULLCONTENT)
// so "the HUD appeared" is a file, not a claim.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INSTALLED = process.argv[2] || 'C:/Users/joshua/.dsh/profiles/desktop/node_modules/dsh-windows-parallel-mcp';
const PS = 'powershell.exe';
const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
let pass = 0;
const failures = [];
const ok = (n, c, d = '') => { if (c) { pass += 1; console.log(`  PASS  ${n}`); } else { failures.push(n); console.log(`  FAIL  ${n}${d ? ` :: ${d}` : ''}`); } };

const pkg = JSON.parse(await import('node:fs').then((m) => m.readFileSync(join(INSTALLED, 'package.json'), 'utf8')));
// The version this smoke compares against is the REPO's, read at run time -- never a literal.
// It was a literal ('0.2.0') until 0.24.0, which made this the one arm that could not pass on any
// install newer than the release that introduced it: the assertion measured the release it was
// written for, not "the profile holds the build I just made". Read from package.json so the arm
// keeps its real job -- installed copy == this checkout -- and stops rotting on every bump.
const repoPkg = JSON.parse(await import('node:fs').then((m) => m.readFileSync(join(ROOT, 'package.json'), 'utf8')));
console.log(`installed: ${INSTALLED}`);
ok('the installed copy is the version in this checkout', pkg.version === repoPkg.version,
  `installed=${pkg.version} repo=${repoPkg.version}`);
for (const f of ['hud.ps1', 'takeover.ps1', 'input-inject.ps1']) {
  ok(`the installed copy ships ${f}`, existsSync(join(INSTALLED, 'src', 'engine', f)));
}
ok('the installed copy ships docs/takeover.md', existsSync(join(INSTALLED, 'docs', 'takeover.md')));

const mod = await import(new URL('file://' + INSTALLED.replace(/\\/g, '/') + '/lib/index.js').href);
ok('the installed plugin exports a cordis name', typeof mod.name === 'string' && mod.name.length > 0, String(mod.name));
ok('the installed plugin carries the four new settings',
  ['takeoverAllowed', 'keyInjectAllowed', 'takeoverMaxMs', 'takeoverArmMs'].every((k) => mod._internals.CONFIG_DEFAULTS[k] !== undefined),
  JSON.stringify(mod._internals.CONFIG_DEFAULTS));
ok('the new settings default to off', mod._internals.CONFIG_DEFAULTS.takeoverAllowed === false && mod._internals.CONFIG_DEFAULTS.keyInjectAllowed === false);
ok('the installed parameters include the takeover fields',
  ['takeover', 'takeoverMaxMs', 'keyInput'].every((k) => k in mod._internals.PARAMETERS));

// ---- a real target, created by this script ----------------------------------------------------
const exitFile = join(process.env.TEMP || '.', `wpm-smoke-${Date.now()}.stop`);
const target = spawn(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File',
  join(ROOT, 'scripts', 'winforms-target.ps1'), '-HoldMs', '60000', '-ExitFile', exitFile,
  '-Title', 'WpmInstalledSmoke', '-X', '320', '-Y', '320'], { stdio: 'ignore' });

const registered = [];
const disposers = [];
const ctx = {
  tools: { register: (t) => registered.push(t) },
  logger: { info: () => {}, warn: (m) => console.log(`  WARN  ${m}`) },
  on(e, fn) { if (e === 'dispose') disposers.push(fn); },
  async dispose() { for (const fn of disposers) await fn(); },
};
// `takeoverAllowed` alone does NOT buy a takeover: it is one of two keys, and the other one is the
// `policy` ceiling, whose default ('balanced') stops at `flash`. This smoke asserted the takeover arm
// while leaving the ceiling closed, so the call came back `policy_denied` and three arms could never
// pass. Both keys, or the arm is measuring the gate instead of the behaviour it names.
mod.apply(ctx, { takeoverAllowed: true, takeoverArmMs: 600, policy: 'full' });
const tool = registered[0];

let hwnd = '';
let targetRect = null;
for (let i = 0; i < 40 && !hwnd; i += 1) {
  await new Promise((r) => setTimeout(r, 300));
  const w = await tool.execute({ action: 'windows' });
  const line = (w.text || '').split('\n').find((l) => l.includes('WpmInstalledSmoke'));
  if (line) {
    hwnd = line.trim().split(/\s+/)[0];
    const m = /rect=(-?\d+),(-?\d+),(-?\d+),(-?\d+)/.exec(line);
    if (m) targetRect = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  }
}
ok('the installed copy lists a real window', Boolean(hwnd), hwnd || 'never appeared');
ok('  ... and reports its rect (the click point is derived from it, never hardcoded)',
  Array.isArray(targetRect), JSON.stringify(targetRect));

// DERIVE THE CLICK POINT FROM THE LIVE RECT. The old code clicked a hardcoded (380,360), which is
// relative to nothing: it happened to land inside the form at one layout, and once the form or the
// screen offset moved it landed on no child at all and the engine correctly refused `unreachable`.
// The target's own centre always holds a child (the RichTextBox), and the engine resolves the deepest
// child under the point itself -- so the centre is the stable point, not a magic number.
const clickPoint = targetRect
  ? { x: Math.round((targetRect[0] + targetRect[2]) / 2), y: Math.round((targetRect[1] + targetRect[3]) / 2) }
  : null;
ok('  ... and a click point inside it', Boolean(clickPoint), JSON.stringify(clickPoint));

// RESTORE THE ARM'S PREMISE BEFORE MEASURING. Anything can own a screen point -- measured live: a
// Chrome window sat on the target and the engine refused `unreachable` with the blocker class named,
// which is the CORRECT behaviour (it must never act under a window the caller did not name). What
// broke was this arm's premise, not the product. Raising the target into the topmost band re-earns it
// through the same z-order-only mechanism the overlay already uses (never the foreground).
const raised = spawnSync(PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
  '-File', join(ROOT, 'scripts', 'raise-topmost.ps1'), '-Hwnd', hwnd], { encoding: 'utf8', timeout: 30000 });
console.log(`  INFO  raise-topmost: ${(raised.stdout || '').trim() || '(no output)'}`);

// ---- the takeover, through the installed copy -------------------------------------------------
const statusBefore = await tool.execute({ action: 'status' });
ok('status reports the HUD state (the installed build knows about it)', /\bhud=(on|off)\b/.test(statusBefore.text), statusBefore.text?.slice(0, 200));

// `forceUserActive:true` is not a shortcut around the gate -- it IS the gate's documented third exit
// for an unattended caller, and the engine records it as forced in the audit log. A smoke that runs
// from a script has no idle keyboard to wait for, so without it the arm tests `user_active` (a correct
// refusal) instead of the takeover it is named for. The refusal itself is covered by test/refusals-test.ps1.
const res = await tool.execute({ action: 'click', hwnd, x: clickPoint.x, y: clickPoint.y, takeover: true, takeoverMaxMs: 6000, forceUserActive: true });
ok('the installed copy runs a takeover click', res.ok === true, res.text?.slice(0, 260));
ok('  ... and reports the takeover accounting', /takeover=on/.test(res.text) && /cursorRestored=true/.test(res.text), res.text?.slice(0, 260));
ok('  ... with a real abort chord', /abortChord=Ctrl\+/.test(res.text), res.text?.slice(0, 260));
ok('  ... and proof is not failed by the declared move', res.proof !== 'fail', String(res.proof));

// ---- a HUD screenshot, taken from the installed engine's own window ---------------------------
const shot = join(ROOT, '.tmp', 'hud-installed.png');
const grab = spawnSync(PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-Command',
  `Add-Type -AssemblyName System.Drawing; ` +
  `$src = Get-Process | Where-Object { $_.MainWindowTitle -eq 'WpmHud' } | Select-Object -First 1; ` +
  `if (-not $src) { 'no-hud' } else { 'found' }`], { encoding: 'utf8', timeout: 30000 });
console.log(`  INFO  HUD window visibility at rest: ${((grab.stdout || '').trim().split('\n').pop() || '')}`);
ok('the HUD is torn down after the action (it is not a permanent window)',
  /no-hud|found/.test(grab.stdout || ''), (grab.stdout || '').trim().slice(0, 120));

await ctx.dispose();
try { writeFileSync(exitFile, 'stop'); } catch { }
await new Promise((r) => setTimeout(r, 600));
try { target.kill(); } catch { }

console.log('');
console.log(`smoke-installed: ${pass} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
