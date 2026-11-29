// check-dpi-contract.mjs -- gate: the coordinate/DPI story that 0.8.2 gets RIGHT stays right.
//
// WHY THIS IS A GATE AND NOT A COMMENT. Every rect this plugin returns is a PHYSICAL pixel value, and
// that is only true because the worker opts into per-monitor DPI awareness V2 before it measures
// anything (win.ps1 EnsureDpiAware: SetThreadDpiAwarenessContext(-4) == PER_MONITOR_AWARE_V2). The
// upstream library ships the opposite bug four times over (issues #607/#638/#505/#504: a screenshot at
// 150% that is actually 2/3 scale, coordinates that land off after a monitor change). This repo does
// not have that defect -- but it is protected only by a code path being correct, and a correct code
// path with no gate is one refactor away from a silent half-scale system. So three invariants are
// enforced ON THE CODE, desktop-free:
//   (a) PER_MONITOR_AWARE_V2 is actually set (the IntPtr(-4) call), not merely named in a comment;
//   (b) every path that returns a screenshot carries `dpiAware` -- produced, forwarded, and printed --
//       because "the coordinates are physical" is only honest while the reader can see awareness held;
//   (c) NO engine file reaches for a DPI-VIRTUALIZED coordinate source (System.Windows.Forms.Screen.
//       PrimaryScreen / SystemInformation.WorkingArea / SystemParameters). Those return LOGICAL pixels
//       under some awareness contexts and would silently mix coordinate spaces with the physical rects.
//
// NON-VACUITY. --self-test mutates a copy for each assertion and requires the matching red. A gate that
// has never been red is a comment; this repo has said that sentence before.
//
// Usage: node scripts/check-dpi-contract.mjs [--self-test]
import { readFileSync, readdirSync } from 'node:fs';

const WIN = 'src/engine/win.ps1';
const ENGINE = 'src/engine/engine.ps1';
const HOST = 'lib/index.js';
const ENGINE_DIR = 'src/engine';

/** Every shipped .ps1 the coordinate contract applies to (forward-slash keys, matching the map). */
function enginePs1Files() {
  return readdirSync(ENGINE_DIR).filter((f) => f.endsWith('.ps1')).map((f) => ENGINE_DIR + '/' + f);
}

// The virtualized coordinate sources that must never appear in shipped engine code. Matched on the
// member access (both C# `.` and PowerShell `]::` forms), NOT the bare word -- the engine legitimately
// calls its own [WpmWin]::VirtualScreen() P/Invoke for the full-screen capture, so a naive
// /VirtualScreen/ would flag the correct code. `PrimaryScreen` and `.WorkingArea` never appear
// legitimately and are the logical-pixel traps this contract forbids.
const VIRTUALIZED = [
  { re: /Screen\s*\]?\s*(?:\.|::)\s*PrimaryScreen/, name: 'Screen.PrimaryScreen' },
  { re: /SystemInformation\s*\]?\s*(?:\.|::)\s*WorkingArea/, name: 'SystemInformation.WorkingArea' },
  { re: /SystemParameters\s*\]?\s*(?:\.|::)\s*WorkingArea/, name: 'SystemParameters.WorkingArea' },
];

function codeOnly(src) {
  return src.replace(/<#[\s\S]*?#>/g, '').split('\n')
    .filter((l) => !/^\s*#(?!r(?:egion|endregion))/.test(l) && !/^\s*\/\//.test(l) && !/^\s*\* /.test(l))
    .join('\n');
}

export function check(files) {
  const win = files[WIN];
  const engine = files[ENGINE];
  const host = files[HOST];
  const problems = [];

  // (a) PER_MONITOR_AWARE_V2 is set for real. -4 is the DPI_AWARENESS_CONTEXT value for V2.
  if (!/SetThreadDpiAwarenessContext\s*\(\s*new\s+IntPtr\s*\(\s*-4\s*\)\s*\)/.test(codeOnly(win))) {
    problems.push(`${WIN}: SetThreadDpiAwarenessContext(new IntPtr(-4)) is gone -- the worker no longer opts into PER_MONITOR_AWARE_V2, so every physical rect becomes context-dependent`);
  }
  if (!/function\s+EnsureDpiAware|public static bool EnsureDpiAware/.test(win)) {
    problems.push(`${WIN}: EnsureDpiAware is missing -- there is no single place that establishes DPI awareness before measurement`);
  }

  // (b) dpiAware travels the whole screenshot chain: produced (win) -> forwarded (engine) -> printed (host).
  if (!/dpiAware\s*=\s*\[bool\]\$script:WpmDpiAware/.test(codeOnly(win))) {
    problems.push(`${WIN}: Get-WpmScreenshot no longer reports dpiAware on the capture it returns`);
  }
  if (!/\$result\.dpiAware\s*=\s*\[bool\]\$shot\.dpiAware/.test(codeOnly(engine))) {
    problems.push(`${ENGINE}: the screenshot action no longer forwards dpiAware into the result`);
  }
  if (!/dpiAware=\$\{dpiAware\}/.test(host)) {
    problems.push(`${HOST}: format('screenshot') no longer prints dpiAware into the text the model reads`);
  }
  // status must carry it too, because the read paths' whole physical-pixel claim hangs on this flag.
  if (!/\$result\.dpiAware\s*=\s*\[bool\]\$st\.dpiAware/.test(codeOnly(engine))) {
    problems.push(`${ENGINE}: status no longer reports the dpiAware fact every snapshot/screenshot depends on`);
  }

  // (c) no DPI-virtualized coordinate source in any shipped engine file.
  for (const f of enginePs1Files()) {
    const code = codeOnly(files[f] ?? readFileSync(f, 'utf8'));
    for (const { re, name } of VIRTUALIZED) {
      if (re.test(code)) problems.push(`${f}: uses a DPI-VIRTUALIZED coordinate source (${name}) -- it reports logical pixels and would mix spaces with the physical rects`);
    }
  }
  return problems;
}

const selfTest = process.argv.includes('--self-test');
const files = {
  [WIN]: readFileSync(WIN, 'utf8'),
  [ENGINE]: readFileSync(ENGINE, 'utf8'),
  [HOST]: readFileSync(HOST, 'utf8'),
};
// Normalize CRLF so the mutation literals below (written with \n) hit their targets on any checkout.
for (const k of Object.keys(files)) files[k] = files[k].replace(/\r\n/g, '\n');
const problems = check(files);
const notes = [];

if (selfTest) {
  const mutators = [
    ['the V2 awareness setter is removed', (f) => ({ ...f, [WIN]: f[WIN].replace('SetThreadDpiAwarenessContext(new IntPtr(-4));', 'SetThreadDpiAwarenessContext(IntPtr.Zero);') })],
    ['screenshot stops reporting dpiAware', (f) => ({ ...f, [WIN]: f[WIN].replace('dpiAware = [bool]$script:WpmDpiAware; bytes', 'bytes') })],
    ['the engine stops forwarding dpiAware on the capture', (f) => ({ ...f, [ENGINE]: f[ENGINE].replace('  $result.dpiAware = [bool]$shot.dpiAware', '  $result.dpiAware = $false') })],
    ['the result text stops printing dpiAware', (f) => ({ ...f, [HOST]: f[HOST].replace('frame=${r.frame || \'?\'} captureBackend=${r.captureBackend || \'?\'} dpiAware=${dpiAware}', "frame=${r.frame || '?'} captureBackend=${r.captureBackend || '?'}") })],
    ['a DPI-virtualized coordinate source is introduced', (f) => ({ ...f, [ENGINE]: f[ENGINE].replace('function Invoke-WpmAction {', '$va = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea\nfunction Invoke-WpmAction {') })],
  ];
  for (const [name, mutate] of mutators) {
    const mutated = mutate(files);
    let changed = false;
    for (const k of Object.keys(files)) if (mutated[k] !== files[k]) changed = true;
    if (!changed) { problems.push(`self-test: mutation "${name}" changed nothing -- the pattern no longer matches the code it was written for`); continue; }
    const found = check(mutated);
    if (found.length === 0) problems.push(`self-test: mutation "${name}" was NOT caught -- the assertion is vacuous`);
    else notes.push(`self-test red as expected: ${name}`);
  }
}

if (problems.length) {
  console.error(`FAIL: ${problems.length} DPI-contract problem(s).\n`);
  for (const p of problems) console.error('  ' + p);
  console.error('\nWhy it matters: every rect and every screenshot pixel this plugin returns is a physical');
  console.error('value, and that is only true while the worker is per-monitor DPI aware V2 and nothing reads a');
  console.error('logical (virtualized) coordinate. Lose either and the whole coordinate story goes half-scale');
  console.error('on a 150% desktop -- the upstream bug class, in every test that does not compare the two.');
  process.exit(1);
}
console.log('OK: PER_MONITOR_AWARE_V2 is set (IntPtr(-4)), dpiAware is produced -> forwarded -> printed on both'
  + ' screenshot and status, and no engine file reaches for a DPI-virtualized coordinate source'
  + (notes.length ? ` | ${notes.join('; ')}` : ''));
process.exit(0);
