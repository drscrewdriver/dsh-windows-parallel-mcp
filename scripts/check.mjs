// check.mjs — the local gate: parse every PowerShell file, verify encodings, syntax-check
// every JS/MJS file, and confirm no file lost its UTF-8 BOM in editing.
//
// WHY ONE COMMAND. Each of these checks was written because a specific run was already
// wasted by the corresponding failure:
//   * check-ps-parse  -- `desktop\'s` terminated a string and the parser blamed a line 50
//     away; discovered only after an 8-minute experiment had been arranged around the script.
//   * check-ps-bom    -- PS 5.1 decodes a BOM-less file as GBK, so the Chinese safety
//     vocabulary silently matched nothing for an entire run series. The `edit` tool drops the
//     BOM it rewrites, so this failure returns after ordinary edits and must be re-checked
//     rather than remembered.
//   * node --check    -- a `#` comment left over from a PowerShell copy-paste is a runtime
//     SyntaxError, not a linting preference.
// Running them separately meant running one and forgetting the others, which is how a green
// local run and a broken repo coexisted. Order is deliberate: the parse gate is the cheapest
// signal about the largest class of dead-experiment bugs, so it goes first.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const roots = ['scripts', 'src', 'test', 'worker', 'lib'].filter((r) => {
  try { return statSync(r).isDirectory(); } catch { return false; }
});

function walk(dir, exts, out = []) {
  let ents;
  try { ents = readdirSync(dir); } catch { return out; }
  for (const e of ents) {
    const p = join(dir, e);
    let st; try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) walk(p, exts, out);
    else if (exts.some((x) => e.endsWith(x))) out.push(p);
  }
  return out;
}

/**
 * Read a text file with line endings and BOM normalised.
 *
 * Every arm here parses PowerShell as TEXT, and several anchor with `^`/`$` on
 * multi-line regexes. The repo is checked out with `core.autocrlf=true` on the
 * release runner, so the same file arrives CRLF there and LF here: the anchors
 * stop matching and the gate goes red only in CI -- the worst possible place to
 * discover it. Normalising on read makes the arm depend on content, not on how
 * the file happened to be checked out.
 * @param {URL|string} where - file to read.
 * @returns {string} the text, LF-only, no BOM.
 */
const readText = (where) => readFileSync(where, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

const results = [];
const run = (name, fn) => {
  const at = Date.now();
  const r = fn();
  results.push({ name, ok: r.ok, ms: Date.now() - at, out: r.out });
  return r.ok;
};

let pass = true;

// A plain `npm run check` must not click or type on the live desktop. The three arms below drive a
// real pointer/keyboard against real windows; they are worth running on purpose, but not as a side
// effect of every build (the owner works on this desktop). Opt in with WPM_GATE_DESKTOP=1.
const DESKTOP_ARMS = process.env.WPM_GATE_DESKTOP === '1';
const desktopSkip = (name) => ({ ok: true, out: `SKIP: desktop arm disabled (${name}) -- set WPM_GATE_DESKTOP=1 to run it` });

pass = run('powershell parse', () => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', 'scripts/check-ps-parse.ps1', ...roots], { encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

pass = run('powershell encoding (BOM/UTF-8)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-ps-bom.mjs', ...roots], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// The parser cannot see bare static calls (`CHW::ByKind(...)` where `[CHW]::ByKind` is
// required), so the parse gate above passes files that die at runtime. Five occurrences in
// four files in one session, each discovered only after the experiment had started.
pass = run('powershell static-call syntax', () => {
  const r = spawnSync(process.execPath, ['scripts/check-ps-calls.mjs', ...roots], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// Display-surface verdicts and the no-surface classifier are pure mappings; the live refusal arm
// runs in test/worker-smoke.mjs through the WPM_FORCE_NO_SURFACE / WPM_FORCE_SKIP_PRINTWINDOW hooks.
pass = run('display surface verdicts (pure)', () => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'test/display-surface-test.ps1'], { encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// The refusal vocabulary lives in three places (what fires / what is promised / what is explained)
// and the action contract is what a model branches on. Both are cheap to check and expensive to
// discover wrong at runtime, so they are gates rather than review items.
pass = run('refusal vocabulary (code = schema = docs)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-refusals.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

pass = run('tool schema contract', () => {
  const r = spawnSync(process.execPath, ['test/schema-test.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// THE CENTRAL CLAIM'S TEST. "Driving a window never disturbs the owner" is the whole reason the
// product exists, and it is only real if the attribution arithmetic is pinned against windows whose
// answer is known by construction -- including cases that FAIL, so a 'pass' cannot be a constant.
// This is the one gate that needs no desktop at all (pure synthetic samples), so it costs ~50ms and
// runs even when the human is working. It found two of its own test-authoring bugs (metric mixup
// between per-gap max and total path; a snap-back that was software motion masquerading as human).
pass = run('proof attribution (pure, synthetic windows)', () => {
  const r = spawnSync(process.execPath, ['test/proof-window-test.mjs'], { windowsHide: true, encoding: 'utf8' });
  const tail = ((r.stdout || '') + (r.stderr || '')).trim().split('\n').slice(-1)[0] || '(no output)';
  return { ok: r.status === 0, out: tail };
}) && pass;

// THE CURSOR GUARANTEE, ENFORCED WHERE IT IS DECIDABLE. The runtime sensor cannot blame cursor
// motion on our action: an idle baseline (nothing running) measured up to 3 unexplained gaps at 11px
// on this desktop. So the promise "the real cursor never moves because of us" is enforced by the
// SHIPPED ENGINE HAVING NO PRIMITIVE that moves it -- SetCursorPos / SendInput / mouse_event /
// keybd_event are all absent from every engine file. Zero false positives, zero desktop dependence.
// The gate was itself verified non-vacuous: injecting SetCursorPos into win.ps1 turns it red; removing
// it turns it green with no residue.
pass = run('no cursor-control primitive in the shipped engine', () => {
  const r = spawnSync(process.execPath, ['scripts/check-no-cursor-control.mjs'], { windowsHide: true, encoding: 'utf8' });
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  return { ok: r.status === 0, out: out.split('\n')[0] || '(no output)' };
}) && pass;

// THE TAKEOVER TIER'S STRUCTURE (R3). The cursor move and the keyboard injection are new capabilities;
// what makes them safe is not the calls but the ORDER and the enclosure around them: the HUD must exist
// first (G3), the primitives live in one file each (G1/G2), and the cursor move sits inside the
// try/finally that restores it (G4). Run in --self-test mode on purpose: this gate mutates a copy of the
// engine for each assertion and requires the corresponding red, because a gate that has never been red is
// a comment. Cheap (~10ms) and desktop-free.
pass = run('takeover path structure (G1-G5, self-tested)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-takeover-path.mjs', '--self-test'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// 0.5.0's TWO NEW STRUCTURAL GATES, and why they are structural. The plan proposed a runtime
// invariant ("every element rect is contained in screenRect"); measurement refuted it on real trees
// (scrolled/virtualized content overhangs by 3px to 2720px), so the honest replacement is two
// properties of the CODE: exactly one function decides the capture rectangle, and the screenshot
// directory cannot grow while holding files that are not pictures. Both run with --self-test, so each
// assertion has been seen red on a mutated copy -- a gate that has never been red is a comment.
pass = run('frame source is single (DWM one-way, self-tested)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-frame-single-source.mjs', '--self-test'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// 0.10.0's DPI / COORDINATE CONTRACT (G5). The implementation was already correct (per-monitor aware V2,
// physical pixels, dpiAware on every read) but nothing PROTECTED it -- the upstream bug class (#607/#638)
// is a silent half-scale system that survives until someone compares the two spaces. Static, self-tested:
// the awareness setter is real, dpiAware travels produced->forwarded->printed, and no engine file reads a
// DPI-virtualized coordinate source. Deleting win.ps1's PER_MONITOR_AWARE_V2 line turns this red.
pass = run('DPI / coordinate contract holds (self-tested)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-dpi-contract.mjs', '--self-test'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

pass = run('screenshot hygiene (retention + PNG reality, self-tested)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-shots.mjs', '--self-test'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// 0.6.0-B's structural gate. The cheap BitBlt path and the CopyFromScreen fallback are measured equivalent
// and NOT the same call, so which one produced the picture is a field the engine must produce, the host
// must forward, and the result text must print -- and the fallback has to stay reachable, because a fast
// path with no slow path fails exactly on the machines that need the slow path. Self-tested: seven
// mutations, each caught by its own assertion.
pass = run('capture backend reported, fallback reachable (self-tested)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-shot-backend.mjs', '--self-test'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// 0.7.0-B's own gate. The authorization ladder is deliberately written twice -- once in JS for the host
// gate that costs zero worker requests, once in PowerShell for the engine that owns the last-input
// measurement -- and a permission copied without a check is a permission that drifts silently while
// looking enforced. This gate reads BOTH ladders as text and requires them to be the same list in the
// same order, plus every action's declared rung to be a rung that exists. Self-tested because an
// always-green permission check is the most dangerous kind of always-green check.
pass = run('policy ladder: contract = host = engine (self-tested)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-policy-table.mjs', '--self-test'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// 0.8.0's own gate, and the one claim it exists to keep: the MCP `tools/list` answer is GENERATED from
// src/schema/tools.json rather than transcribed. The check runs against the real server over real stdio,
// because a unit test of the generator could not see a transport that prints something else. Its
// self-test mutates both sides: four server-side edits must turn it red, and two CONTRACT-side edits
// (rename a parameter, flip additionalProperties in tools.json) must stay green AND move -- an arm that
// only ever breaks the generator cannot tell generated from copied, which is the difference R6 lives on.
pass = run('mcp tools/list = contract file (self-tested)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-mcp-schema.mjs', '--self-test'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// 0.15.5's own gate. Every published line from 0.13.0 to 0.15.4 was DEAD ON ARRIVAL on any host whose
// @deepseek-ai/dsh-tools is 0.2.2 or later: the spec carried `integer`/`minimum`/`maximum`, the host's
// value-schema DSL threw inside defineTool(), apply() aborted, and the plugin appeared as 异常 with no
// tool -- with no error a user could act on and nothing in this repository able to see it. The check
// projects the spec onto the DSL vocabulary and asserts four arms, including a self-test that seeds
// the very key that caused it.
pass = run('registered schema stays inside the host DSL vocabulary (self-tested)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-host-schema.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// 0.16.0's gate. The bundled `wpm-desktop` skill is the procedure half of this product: the tools
// answer "what does this action do", the skill answers "in what order, in which coordinate space,
// and what proves it worked". Three ways it dies silently -- left out of `files`, unparseable
// frontmatter (a CRLF checkout), a referenced file missing from the package -- and none of them
// produce an error a model can read. This gate stubs the Cordis ctx and exercises the provider.
pass = run('bundled skill loads, parses and ships (self-tested)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-skill.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// 0.17.0's gate. The registered tool description and the 30 parameter descriptions ride in the tool
// list of EVERY request: 12,467 chars (~3,460 tokens) before this line, for one tool. The trim cut
// rationale (which measurement forced which decision) and procedure (read the frame, bridge
// coordinates, verify by read-back — now the bundled skill's job). This gate keeps the cut honest in
// both directions: a budget that fails on re-bloat, and a contract inventory that fails if a refusal
// code, a numeric range or a gate name goes missing — trimming is only safe while those survive.
pass = run('tool description stays inside its budget and keeps the contract', () => {
  const r = spawnSync(process.execPath, ['scripts/check-description-budget.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// The MCP projection is the second delivery form: its tools/list description is generated from the
// same contract file and was previously unbudgeted (16,222c against the 4,096c client forwarding cap).
// Register the stdio probe once on this main check chain; test and test:tdd both start here.
pass = run('MCP tool description stays inside the client forwarding budget', () => {
  const r = spawnSync(process.execPath, ['scripts/check-mcp-description-budget.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// The package that gets installed is the product. A missing engine file or a swept-in .tmp/ both
// install cleanly and fail later, so the tarball is checked here rather than discovered at install.
pass = run('package tarball contents', () => {
  const r = spawnSync(process.execPath, ['scripts/check-pack.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// The privileged helper lives in two PowerShell files that must agree on a byte-level signature, plus a
// settings surface split across three JS files. A disagreement is silent in the worst way -- every frame
// fails auth and the report says "attacker-shaped", or a setting exists that nothing can turn on.
// Static, ~5ms, and self-tested (the gate proves it can see a drift before it is trusted to report none).
pass = run('elevation helper invariants (static, self-tested)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-elevation.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// task_51: the secure-desktop refusal cannot be provoked by a gate (that would mean locking the owner
// out to prove a refusal), so its two testable halves are pinned structurally: the probe reads the
// input-desktop NAME, the refusal is returned BEFORE any primitive, status stays exempt, and the pure
// name->verdict table is RUN for every row. The probe also reports this session's own desktop (a read).
pass = run('secure desktop needs a person (probe + refusal order)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-needs-human.mjs'], { windowsHide: true, encoding: 'utf8', timeout: 120000 });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// The two process-level suites cost about a second each (one PowerShell start). They belong in the
// gate because a broken protocol or a broken projection is exactly as fatal as a syntax error, and
// because a test that only runs when someone remembers to run it is not a gate.
pass = run('host half + sidecar (process)', () => {
  const out = [];
  let good = true;
  // signal-test is NOT here any more (0.25.0): it launches a real WinForms target window and drives a
  // real takeover against it. 'It does not depend on what is on screen' was true and beside the point --
  // it still PUTS a window on screen and takes the foreground, on a machine somebody is working on. It
  // moved to the opt-in desktop block below, next to the other arms with the same cost.
  // mcp-stdio included: the second delivery form's transport discipline (one tool, keyed replies, a
  // notification that stays silent, a malformed line that does not kill the loop, a refusal code that
  // arrives verbatim) is only observable from outside the process.
  // mcp-bridge included, and it is the arm that can NAMED-SKIP: it drives the MCP client SDK and the
  // tool-definition code the DSH host itself ships, so on a machine without a DSH install it says so
  // and exits 0 rather than pretending the bridge was verified.
  for (const file of ['test/plugin-test.mjs', 'test/worker-smoke.mjs', 'test/mcp-stdio.mjs', 'test/mcp-bridge.mjs']) {
    // 5-minute hard bound per suite. The suites themselves take ~25s; the bound exists so a suite
    // that HANGS (run #50255171628 sat in the gate for 21 minutes) is killed and named instead of
    // burning the whole run — a hung suite is a red gate, not a waiting room.
    const r = spawnSync(process.execPath, [file], { windowsHide: true, encoding: 'utf8', timeout: 300000, killSignal: 'SIGKILL' });
    if (r.status !== 0) good = false;
    // A GREEN suite gets one line (its own summary). A RED suite keeps its last 12 lines: the old
    // single-line tail swallowed the stack of an uncaught crash and left only the Node version banner,
    // which turned every CI-only failure into a guessing game (0.39.0-rc.1 runs #50249542144 and
    // #50253609437). The tail is bounded so a wedged suite still prints a bounded report.
    const full = ((r.stdout || '') + (r.stderr || '') + (r.error ? ` [spawn] ${r.error.message}` : '')).trim();
    const tail = r.status === 0
      ? (full.split('\n').slice(-1)[0] || '')
      : full.split('\n').slice(-12).join('\n    ');
    out.push(`${file}: ${r.status === 0 ? tail : `\n    exit=${r.status ?? 'signal ' + r.signal}\n    ${tail}`}`);
  }
  return { ok: good, out: out.join('\n') };
}) && pass;

// The overlay is the product's visible surface, and its promises are syscall answers rather than
// looks: the ex-style trio is ON the window, Show() does not take the foreground, a click at the
// marker lands on the window underneath, the global chord flips the ONE pause flag, and Stop
// leaves nothing behind. Written because the first version of this layer hung on Stop and would
// have shipped a "pause switch" that deadlocked -- the trace is in .tmp/ov-step.log.
// Desktop-sensitive arms SKIP rather than FAIL when real input happened in the same window, so
// this is safe to run while the owner is working. It costs ~12s, so it goes last.
// signal-test: a shim that drops the call context (`exec`) silently disables host cancellation, and that
// failure is invisible to every other arm here. Proving it needs a live target and a real HUD, so it is
// opt-in like the rest of this block -- the assertion is worth having, the window on the owner's screen
// is not worth paying for on every build.
// mcp-image-cap: the inline-cap rule for screenshots. It proves the rule by TAKING a real full-screen
// capture, which is read-only but still photographs whatever the owner has open -- not a TDD-level check,
// so it is opt-in too. The same rule is asserted structurally by test/schema-test.mjs without a capture.
pass = run('mcp image cap (real full-screen capture)', () => {
  if (!DESKTOP_ARMS) return desktopSkip('mcp image cap');
  const r = spawnSync(process.execPath, ['test/mcp-image-cap.mjs'], { windowsHide: true, encoding: 'utf8', timeout: 180000 });
  const lines = ((r.stdout || '') + (r.stderr || '')).trim().split('\n').map((l) => l.trim()).filter(Boolean);
  const tail = lines.filter((l) => /passed,/.test(l)).slice(-1)[0] || lines.slice(-1)[0] || '(no output)';
  return { ok: r.status === 0, out: tail };
}) && pass;

pass = run('host cancellation reaches the takeover (desktop)', () => {
  if (!DESKTOP_ARMS) return desktopSkip('host cancellation');
  const r = spawnSync(process.execPath, ['test/signal-test.mjs'], { windowsHide: true, encoding: 'utf8', timeout: 180000 });
  const lines = ((r.stdout || '') + (r.stderr || '')).trim().split('\n').map((l) => l.trim()).filter(Boolean);
  const notable = lines.filter((l) => /^(FAIL|WARN)/.test(l));
  const tail = lines.filter((l) => /passed,/.test(l)).slice(-1)[0] || lines.slice(-1)[0] || '(no output)';
  return { ok: r.status === 0, out: notable.length ? `${tail} | ${notable.join(' | ')}` : tail };
}) && pass;

pass = run('overlay promises (desktop, STA)', () => {
  if (!DESKTOP_ARMS) return desktopSkip('overlay promises');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-STA', '-File', 'test/overlay-test.ps1'], { encoding: 'utf8', timeout: 180000 });
  const raw = ((r.stdout || '') + (r.stderr || '')).trim();
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const notable = lines.filter((l) => /^(FAIL|SKIP|INFO)/.test(l));
  const tail = lines.filter((l) => /passed,/.test(l)).slice(-1)[0] || lines.slice(-1)[0] || '(no output)';
  return { ok: r.status === 0, out: notable.length ? `${tail} | ${notable.join(' | ')}` : tail };
}) && pass;

// The human-control surface (task_39): the HUD's fourth phase is resident while a PERSON holds the
// desktop, must not touch the foreground, and its chord must hand the desktop back rather than abort an
// action that does not exist. The chord arm posts WM_HOTKEY to the HUD's own hwnd, i.e. the same
// delivery the OS performs -- asserting that a function exists would leave the routing untested.
pass = run('human-control HUD phase (desktop, STA)', () => {
  if (!DESKTOP_ARMS) return desktopSkip('human-control HUD');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-STA', '-File', 'test/handoff-hud-test.ps1'], { encoding: 'utf8', timeout: 180000 });
  const raw = ((r.stdout || '') + (r.stderr || '')).trim();
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const notable = lines.filter((l) => /^(FAIL|SKIP)/.test(l));
  const tail = lines.filter((l) => /passed,/.test(l)).slice(-1)[0] || lines.slice(-1)[0] || '(no output)';
  return { ok: r.status === 0, out: notable.length ? `${tail} | ${notable.join(' | ')}` : tail };
}) && pass;

// The marker is a product claim ("the AI cursor shows the point that was acted on") and it lives in
// a window, not in a result object -- so it needs a real click through the SHIPPED plugin and an
// INDEPENDENT oracle for the window rect (scripts/probe-overlay-rect.ps1, which knows nothing about
// overlay.ps1). Cheap enough to gate: ~10s including a WinForms target. This is the arm that found
// the DPI defect (marker at 303,263 for a target of 470,410) and the cross-thread Invoke defect
// (1818ms), neither of which any unit test could see.
pass = run('marker end-to-end (real click, independent oracle)', () => {
  if (!DESKTOP_ARMS) return desktopSkip('marker end-to-end');
  const r = spawnSync(process.execPath, ['test/marker-e2e.mjs'], { windowsHide: true, encoding: 'utf8', timeout: 180000 });
  const lines = ((r.stdout || '') + (r.stderr || '')).trim().split('\n').map((l) => l.trim()).filter(Boolean);
  const notable = lines.filter((l) => /^(FAIL|WARN|SKIP|INFO)/.test(l));
  const tail = lines.filter((l) => /passed,/.test(l)).slice(-1)[0] || lines.slice(-1)[0] || '(no output)';
  return { ok: r.status === 0, out: notable.length ? `${tail} | ${notable.join(' | ')}` : tail };
}) && pass;

// THE POINT IS THE CONTRACT for a click. The UIA tier used to invoke the first descendant carrying
// a pattern, ignoring x/y entirely, and answered ok:true -- a wrong action reported as a right one.
// This arm drives a real two-button WPF target and reads the counters the APP writes, because
// reading our own Invoke back through UIA would be grading homework in our own class. It fails in
// both directions: point-at-Bravo must bump Bravo (not Alpha), and a point outside the target must
// refuse (not redirect). ~15s including the target.
pass = run('uia click acts on the point (two buttons, app-side oracle)', () => {
  if (!DESKTOP_ARMS) return desktopSkip('uia click acts on the point');
  const r = spawnSync(process.execPath, ['test/uia-click-truth.mjs'], { windowsHide: true, encoding: 'utf8', timeout: 240000 });
  const lines = ((r.stdout || '') + (r.stderr || '')).trim().split('\n').map((l) => l.trim()).filter(Boolean);
  const notable = lines.filter((l) => /^(FAIL|WARN|SKIP|INFO)/.test(l));
  const tail = lines.filter((l) => /passed,/.test(l)).slice(-1)[0] || lines.slice(-1)[0] || '(no output)';
  return { ok: r.status === 0, out: notable.length ? `${tail} | ${notable.join(' | ')}` : tail };
}) && pass;

pass = run('elevated helper protocol (desktop, no UAC)', () => {
  if (!DESKTOP_ARMS) return desktopSkip('elevated helper protocol');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', 'test/elevation-helper-test.ps1'], { encoding: 'utf8', timeout: 300000 });
  const lines = ((r.stdout || '') + (r.stderr || '')).trim().split('\n').map((l) => l.trim()).filter(Boolean);
  const notable = lines.filter((l) => /^(FAIL|SKIP|WARN)/.test(l));
  const tail = lines.filter((l) => /passed, .* failed/.test(l)).slice(-1)[0] || lines.slice(-1)[0] || '(no output)';
  return { ok: r.status === 0, out: notable.length ? `${tail} | ${notable.join(' | ')}` : tail };
}) && pass;

// The public type surface is a shipped promise too. Named SKIP when no compiler is present.
pass = run('typescript consumer (tsc --noEmit)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-types.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// ...and the IMPLEMENTATION has to agree with that promise, not just be consumable by a client. The
// lib/ annotations import types/index.d.ts, so this gate is what makes the hand-written contract
// load-bearing from the inside: renaming a field there turns this red (verified, findings §7.5).
// Same NAMED SKIP discipline as above -- a machine without tsc is an environment fact.
pass = run('jsdoc types match the public contract (checkJs)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-jsdoc.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// 0.25.2's gate. The prose faces said "eleven actions" for four releases while ACTIONS had grown to
// seventeen: nothing was broken at runtime, so no test failed and the docs just stopped describing the
// tool. A prose number is a contract claim. This gate derives the number from ACTIONS and the refusal
// layer counts from the contract file, so a new action or a new code turns it red until the seven faces
// agree — and it deliberately does NOT touch a bare number word it cannot classify.
pass = run('action count in prose matches the code (self-tested)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-action-count.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// 0.27.2's gate. A release lives in four places -- npm, the tag, the CI run, the Release -- and nothing
// compared them, which is how 0.25.1 shipped with no gitHead and a red tag run while every gate stayed
// green. docs/release-ledger.md is generated from those four sources; this arm fails when the file and
// the sources disagree. It reaches the npm registry, so an offline machine reports a NAMED SKIP rather
// than a failure -- a gate that reddens on a plane is a gate people learn to ignore.
pass = run('release ledger matches npm, the tags and the releases', () => {
  const r = spawnSync(process.execPath, ['scripts/release-ledger.mjs', '--check'], { windowsHide: true, encoding: 'utf8', timeout: 120000 });
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  return { ok: r.status === 0, out };
}) && pass;

// Ten-language documentation is a shipped promise: a missing sibling link or a stale install path
// teaches the wrong command. Cheap structural gate, runs before the syntax sweep.
pass = run('i18n docs (10 languages x 3 docs)', () => {
  const r = spawnSync(process.execPath, ['scripts/check-i18n.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

// 0.29.0. The HUD's ten-language promise, checked where it can actually break: the TABLE (a key
// missing, a placeholder dropped, a pasted table) and the BODY (a hardcoded string that bypasses the
// table entirely). test/strings-test.ps1 and test/hud-test.ps1 assert the same things by running the
// engine; this arm exists because those two suites are NOT in `npm run check` (they need a desktop),
// and a promise that is only asserted where nobody looks is the failure this file is written against.
// The two halves are checked the same way on purpose: strings.ps1 is parsed as TEXT, because requiring
// PowerShell to be installed for a CI gate would make the gate skippable.
pass = run('hud strings (10 tables, no dropped placeholder, no literal in the body)', () => {
  const src = readText(new URL('../src/engine/strings.ps1', import.meta.url));
  const hud = readText(new URL('../src/engine/hud.ps1', import.meta.url));
  const problems = [];
  const langs = ['en', 'zh', 'ja', 'ko', 'fr', 'de', 'it', 'es', 'pt', 'ru'];
  // Table blocks: `  xx = @{` ... `  }` at the same indent.
  const tables = {};
  for (const lang of langs) {
    const re = new RegExp('^  ' + lang + ' = @\\{\\n([\\s\\S]*?)^  \\}$', 'm');
    const m = src.match(re);
    if (!m) { problems.push(`no table for '${lang}'`); continue; }
    const t = {};
    for (const line of m[1].split('\n')) {
      const kv = line.match(/^\s+(\w+)\s*=\s*'(.*)'(,?)\s*$/);
      if (kv) t[kv[1]] = kv[2].replace(/''/g, "'");
    }
    tables[lang] = t;
  }
  const keys = Object.keys(tables.en || {});
  if (keys.length < 8) problems.push(`the en table parsed only ${keys.length} keys -- the extractor is blind`);
  for (const lang of Object.keys(tables)) {
    const t = tables[lang];
    const missing = keys.filter((k) => !(k in t));
    const extra = Object.keys(t).filter((k) => !keys.includes(k));
    if (missing.length || extra.length) problems.push(`${lang}: missing=[${missing}] extra=[${extra}]`);
    for (const k of keys) {
      if (!t[k]) problems.push(`${lang}.${k} is empty`);
      const want = (tables.en[k] || '').match(/\{\d+\}/g) || [];
      const got = (t[k] || '').match(/\{\d+\}/g) || [];
      if (want.sort().join() !== got.sort().join()) problems.push(`${lang}.${k} placeholders ${got.join()} != ${want.join()}`);
    }
  }
  // Han script belongs to zh and ja only (Japanese legitimately uses it; the first version of the
  // matching arm in strings-test.ps1 got this wrong and failed a perfectly good ja table).
  for (const lang of Object.keys(tables)) {
    const hasHan = keys.some((k) => /[\u4e00-\u9fff]/.test(tables[lang][k] || ''));
    if ((lang === 'zh' || lang === 'ja') && !hasHan) problems.push(`${lang} contains no Han script at all`);
    if (lang !== 'zh' && lang !== 'ja' && hasHan) problems.push(`${lang} contains Han script`);
  }
  // No two tables identical: a pasted table is the specific way "ten languages" becomes a lie.
  const sigs = new Map();
  for (const lang of Object.keys(tables)) {
    const sig = keys.map((k) => tables[lang][k]).join('\u0001');
    if (sigs.has(sig)) problems.push(`${lang} is identical to ${sigs.get(sig)}`);
    else sigs.set(sig, lang);
  }
  // The BODY must not draw a human-visible Chinese literal: comments may quote the old strings (they
  // explain the change), so this looks at assignment lines only -- the same shape hud-test.ps1 uses.
  const bodyLiteral = hud.match(/^\s*\$[A-Za-z.]*[Tt]ext\s*=\s*'[^']*[\u4e00-\u9fff]/gm) || [];
  const btnLiteral = hud.match(/^\s*\$btn\.Content\s*=\s*'[^']*[\u4e00-\u9fff]/gm) || [];
  if (bodyLiteral.length + btnLiteral.length) {
    problems.push(`hud.ps1 draws ${bodyLiteral.length + btnLiteral.length} hardcoded Chinese literal(s) instead of a table word`);
  }
  return {
    ok: problems.length === 0,
    out: problems.length ? problems.join('; ') : `${langs.length} tables, ${keys.length} keys each, placeholders preserved, no literal in the HUD body`,
  };
}) && pass;

// 0.29.0. "MCP stdio and the bundled form share one resolution" is a claim about IMPORTS, and the way it
// silently stops being true is a second copy: someone adds a locale helper to the stdio wrapper because
// importing it "felt heavy". The wrapper is a transport, not a second product -- it must reach the host
// half's apply() and inherit resolveHudLocale from there. Checked as text so the arm needs no process,
// and self-tested: if the import line moves or is reformatted, this arm says the EXTRACTOR is blind
// rather than passing on an empty match.
pass = run('hud language is resolved once, and the MCP half inherits it', () => {
  const idx = readText(new URL('../lib/index.js', import.meta.url));
  const mcp = readText(new URL('../lib/mcp-server.mjs', import.meta.url));
  const problems = [];
  const importsApply = /import\s*\{\s*apply\s*\}\s*from\s*'\.\/index\.js'/.test(mcp);
  if (!importsApply) problems.push("mcp-server.mjs does not import { apply } from './index.js' -- the extractor or the wiring changed");
  if (!/export function resolveHudLocale\s*\(/.test(idx)) problems.push('index.js no longer defines resolveHudLocale');
  if (!/hudLanguage:\s*resolveHudLocale\(/.test(idx)) problems.push('index.js does not resolve hudLanguage through resolveHudLocale');
  // A SECOND resolution in the transport is the failure: two locale answers that can disagree.
  if (/resolveHudLocale\s*\(/.test(mcp.replace(/^\s*\*.*$/gm, ''))) problems.push('mcp-server.mjs resolves the HUD locale itself instead of inheriting the host half');
  if (/Intl\./.test(mcp.replace(/^\s*\*.*$/gm, ''))) problems.push('mcp-server.mjs reads Intl directly -- the transport must not own a locale policy');
  return {
    ok: problems.length === 0,
    out: problems.length ? problems.join('; ') : 'one resolution in lib/index.js, inherited by the stdio transport through apply()',
  };
}) && pass;

// 0.30.0. The turn object is forwarded, and 0.30.0-rc.1 made the ENGINE start reading it -- which is
// exactly the flip the previous version of this arm existed to announce (it asserted "no engine file
// reads it yet", so that the rc.0 pixel promise was pinned rather than left to a reviewer). The arm is
// therefore inverted, not deleted: what has to stay true now is that the turn reaches the HUD ONLY
// through the declared path, and that the window's appearance still depends on nothing else.
//
// WHY THIS IS A GATE AND NOT A TEST. The failure mode is silent: someone adds `turnStartedAt` to a
// colour calculation "for the progress overlay", every suite still passes, and the HUD's pixels start
// depending on wall-clock time -- the one input this surface must never take, because it makes every
// screenshot arm flaky. Text-level, like the arm it replaces.
pass = run('the turn reaches the HUD through the declared path and nothing else', () => {
  const problems = [];
  const read = (f) => readText(new URL('../src/engine/' + f, import.meta.url));
  // (a) the plumbing exists end to end: worker forwards, engine accepts, Start-WpmHud takes it.
  const worker = read('worker.ps1');
  if (!/-TurnKey \(\[string\]\(Get-Arg \$req 'turnKey'/.test(worker)) problems.push('worker.ps1 no longer forwards turnKey');
  const engine = read('engine.ps1');
  if (!/\[string\]\$TurnKey/.test(engine)) problems.push('engine.ps1 does not accept -TurnKey');
  if (!/Start-WpmHud [^\n]*-TurnKey \$TurnKey/.test(engine)) problems.push('engine.ps1 does not pass the turn to Start-WpmHud');
  const hud = read('hud.ps1');
  if (!/\[string\]\$TurnKey = ''/.test(hud)) problems.push('Start-WpmHud does not declare -TurnKey');
  // (b) the window is reused ONLY on a matching key. A reuse branch that fired without comparing would
  // turn every second call of every session into the same window, including across unrelated tasks.
  if (!/sameTurn = \$TurnKey -and \(\[string\]\[WpmCtl\]::HudTurnKey -eq \$TurnKey\)/.test(hud)) {
    problems.push('the reuse branch no longer compares the turn key');
  }
  // (c) a turn end still tears the window down: with no key the old behaviour must be untouched. From
  // 0.31.0-rc.1 the same line also stops the rail and resets the tier, so the arm matches the HUD stop
  // and then requires the other two -- a rail left on screen after the takeover that justified it ended
  // would be a full-screen surface nobody can explain, and the assertion is where that is caught.
  const doneStop = engine.match(/if \(-not \$TurnKey\) \{ \[void\]\(Stop-WpmHud\)([^}]*)\}/);
  if (!doneStop) {
    problems.push('the done path no longer stops the HUD when no turn key was supplied');
  } else {
    if (!/Stop-WpmRailIfAny/.test(doneStop[1])) problems.push('the done path leaves the rail on screen');
    if (!/HudTier = 'quiet'/.test(doneStop[1])) problems.push('the done path leaves the tier at takeover, so a later quiet call inherits it');
  }
  // (d) the HUD must not take wall-clock input: the only clock it may read is HudElapsedMs, which the
  // host drives. A DateTimeOffset inside hud.ps1 would make the surface time-dependent.
  const wallClock = hud.split('\n').filter((l) => !/^\s*#/.test(l) && /DateTime(Offset)?\.(Utc)?Now/.test(l));
  if (wallClock.length) problems.push('hud.ps1 reads wall-clock time: ' + wallClock.map((l) => l.trim().slice(0, 70)).join(' | '));
  // (e) the host half still records it (the reason turn.js exists at all).
  if (!/TurnTracker/.test(readText(new URL('../lib/index.js', import.meta.url)))) {
    problems.push('lib/index.js does not use TurnTracker -- the object is not actually recorded');
  }
  if (!/export function turnFields/.test(readText(new URL('../lib/turn.js', import.meta.url)))) {
    problems.push('lib/turn.js no longer exports turnFields');
  }
  return {
    ok: problems.length === 0,
    out: problems.length ? problems.join('; ') : 'turnKey: worker -> engine -> Start-WpmHud, reuse only on a matching key, no wall clock in the HUD',
  };
}) && pass;

// 0.30.0-rc.2. "The card is off by default, and off costs nothing" is the kind of promise that quietly
// stops being true the first time someone starts the surface unconditionally "for a moment". The arm is
// structural on purpose: it reads the STATUS branch (the place the field would appear) and the worker's
// own dispatch (the only place a surface can be created), so it needs no desktop and no window.
pass = run('the progress card is off by default and status does not carry it', () => {
  const eng = readText(new URL('../src/engine/engine.ps1', import.meta.url));
  const wrk = readText(new URL('../src/engine/worker.ps1', import.meta.url));
  const problems = [];
  // The status branch: from "if ($Action -eq 'status')" to the end of that block. A progress field added
  // here would mean the card is part of status, i.e. it is always on.
  const start = eng.indexOf("if ($Action -eq 'status')");
  if (start < 0) problems.push('the status branch moved -- this extractor is blind');
  const statusBlock = start < 0 ? '' : eng.slice(start, eng.indexOf('0.5.0 READ PATHS', start));
  if (/\bprogress/i.test(statusBlock.replace(/^\s*#.*$/gm, ''))) {
    problems.push('the status branch reports a progress field, so the card cannot be "off by default"');
  }
  // The worker is the only place a surface can be created; both of its progress statements must sit
  // behind the request flag, i.e. inside the 'progress' case.
  const caseAt = wrk.indexOf("'progress' {");
  if (caseAt < 0) problems.push("worker.ps1 has no 'progress' case -- the extractor is blind");
  const beforeCase = caseAt < 0 ? wrk : wrk.slice(0, caseAt);
  if (/Start-WpmProgress/.test(beforeCase)) problems.push('worker.ps1 starts the card outside the progress case');
  if (caseAt >= 0 && !/if \(\$on\)/.test(wrk.slice(caseAt, caseAt + 900))) {
    problems.push("the worker's progress case is not gated on the request's on flag");
  }
  return {
    ok: problems.length === 0,
    out: problems.length ? problems.join('; ') : 'status carries no progress field; the card is created only by an explicit progress request',
  };
}) && pass;

// 0.31.0-rc.0. The rail's two structural promises, checked where they can break silently: the band must
// reach ZERO (a floor turns the falloff into a plateau, and the end of a plateau reads as a line --
// measured: a floored band jumps 21 levels in one row at its tail), and the core line pair must live
// OUTSIDE the blur (blurring it turns a delta-168 edge into an even glow, which is the only visibility
// the pair provides). Text-level so the arm needs no desktop; self-tested so a rename of the layer
// variable reports a blind extractor instead of passing on an empty match.
pass = run('the rail band reaches zero and the line pair stays out of the blur', () => {
  const rail = readText(new URL('../src/engine/rail.ps1', import.meta.url));
  const problems = [];
  // 1. the cosine curve, in the form the file uses, must be present and must not be clamped.
  if (!/0\.5 \* \(1\.0 \+ \[Math\]::Cos\(\[Math\]::PI \* \$t\)\)/.test(rail)) {
    problems.push('the band curve is not the cosine-to-zero this file documents');
  }
  if (/Math\.Max\([^)]*\$a\b/.test(rail) || /if \(\$a -lt \d+\)/.test(rail)) {
    problems.push('the band alpha is floored -- a floor creates the plateau the design rejected');
  }
  // 2. the blur must be attached to the BAND canvas only, never to the canvas that holds the lines.
  const blurOwners = (rail.match(/^\s*\$(\w+)\.Effect = \$blur/mg) || []).map((l) => l.trim());
  if (blurOwners.length !== 1) problems.push(`${blurOwners.length} effect assignment(s) -- the blur must be on exactly one layer`);
  if (blurOwners.length === 1 && !/^\$band\.Effect/.test(blurOwners[0])) {
    problems.push(`the blur is on ${blurOwners[0].split('.')[0]}, not on the band layer`);
  }
  // 3. both line colours must be present, and neither may be inside the band's canvas.
  if (!/FromArgb\(235, 150, 184, 255\)/.test(rail)) problems.push('the light line colour is missing');
  if (!/FromArgb\(235, 11, 30, 70\)/.test(rail)) problems.push('the dark line colour is missing');
  // Four bars are added one by one and the four corners in a loop, so five Add statements is the shape
  // that means "four edges + one corner loop". A line added to the band would raise it, and a line is
  // exactly what must not be in there (the band is blurred, the pair is not).
  const bandAdds = (rail.match(/\[void\]\$band\.Children\.Add/g) || []).length;
  if (bandAdds !== 5) problems.push(`${bandAdds} band children -- expected 4 bars + 1 corner loop, so a line did not sneak in`);
  // The canvas carries the band layer, the eight line pieces, six shadow rings and the capsule. The
  // assertion is about ORDER-INDEPENDENT SHAPE: the band must be added before any line, and the pair
  // must be added after it, because that is what puts the pair outside the blur.
  const bandAt = rail.indexOf('[void]$canvas.Children.Add($band)');
  const firstLineAt = rail.indexOf('[void]$canvas.Children.Add($r)');
  const capsuleAt = rail.indexOf('[void]$canvas.Children.Add($capsule)');
  if (bandAt < 0 || firstLineAt < 0 || capsuleAt < 0) {
    problems.push('the rail canvas layers moved -- this extractor is blind');
  } else {
    if (!(bandAt < firstLineAt)) problems.push('the line pair is added before the band layer');
    if (!(firstLineAt < capsuleAt)) problems.push('the capsule is added before the line pair');
  }
  return {
    ok: problems.length === 0,
    out: problems.length ? problems.join('; ') : 'cosine to zero, no alpha floor, one blurred layer, 8 band pieces, both line colours outside it',
  };
}) && pass;

// 0.31.0-rc.5. The three-layer review found a crash with no error line: every layer wrote its WPF dispatcher
// into ONE [WpmCtl] field, so a stop that could not see its own handle reached for whichever layer started
// last and shut down that layer's message loop. Measured on this desktop: a bare Stop-WpmProgress while the
// rail was up killed the rail thread and took the process with it. This arm is structural on purpose -- it
// needs no desktop -- and it pins the two halves of the fix: each layer owns a field, and no layer's stop
// reaches for a dispatcher it did not set.
pass = run('each own layer owns its dispatcher, and no stop reaches for another layer', () => {
  const layers = ['hud', 'overlay', 'progress', 'rail', 'flash'];
  const FIELDS = { hud: 'HudDispatcher', overlay: 'OvDispatcher', progress: 'ProgressDispatcher', rail: 'RailDispatcher', flash: 'FlashDispatcher' };
  const win = readText(new URL('../src/engine/win.ps1', import.meta.url));
  const problems = [];
  for (const f of layers) {
    if (!new RegExp('public static object ' + FIELDS[f] + ' = null').test(win)) {
      problems.push(`${f} has no dispatcher field of its own`);
    }
  }
  for (const f of layers) {
    const src = readText(new URL('../src/engine/' + f + '.ps1', import.meta.url));
    // It must publish into its OWN field; a bare [WpmCtl]::Dispatcher write is the shared-slot bug.
    const own = src.match(new RegExp('\\[WpmCtl\\]::' + FIELDS[f] + ' = \\[System\\.Windows\\.Threading\\.Dispatcher\\]', 'g')) || [];
    if (own.length === 0) problems.push(`${f}.ps1 never publishes its own dispatcher`);
    const shared = src.match(/^\s*\[WpmCtl\]::Dispatcher\s*=/gm) || [];
    if (shared.length) problems.push(`${f}.ps1 still writes the SHARED Dispatcher slot (${shared.length} write(s))`);
    // Every stop must be guarded by its own handle: an unguarded InvokeShutdown is the crash. TWO legitimate
    // forms exist and both are proven to be the caller's OWN loop:
    //   * a stop from OUTSIDE the layer's thread reaches its own field, and only when its own handle exists;
    //   * a SELF-ENDING layer (the flash) calls CurrentDispatcher inside its own pump, which by definition is
    //     its own thread's loop -- no field, no sharing, nothing to mix up.
    const guard = new RegExp('if \\(-not \\$completed -and \\$script:Wpm\\w+Handle\\)');
    const selfEnding = /\[System\.Windows\.Threading\.Dispatcher\]::CurrentDispatcher\.InvokeShutdown\(\)/.test(src);
    if (!guard.test(src) && !selfEnding) problems.push(`${f}.ps1 shut a dispatcher down without checking it owns one`);
    // The dangerous THIRD form: any other raw InvokeShutdown reached through a field someone else set.
    const strayShutdowns = src.match(/\$d\.InvokeShutdown\(\)/g) || [];
    if (strayShutdowns.length && !guard.test(src)) problems.push(`${f}.ps1 calls $d.InvokeShutdown without owning $d`);
  }
  return {
    ok: problems.length === 0,
    out: problems.length ? problems.join('; ') : 'five layers, five dispatcher fields, every stop guarded by its own handle',
  };
}) && pass;

// 0.25.2's second gate. F5: the five places a version is written (package.json, dsh.plugin.json,
// server.json x2, ten READMEs) were only cross-checked at `prepack`, so `npm run check` — the CI gate —
// never looked at them. 0.25.1 slipped through exactly there: version bumped, no tag, gate green.
// The current version is read from package.json rather than hardcoded, so this arm never needs a bump.
pass = run('version consistency across the five written places', () => {
  const version = JSON.parse(readText(new URL('../package.json', import.meta.url))).version;
  const arms = [
    ['star-version.mjs', '--check'],
    ['bump-version.mjs', version, '--check'],
  ];
  const outs = [];
  for (const a of arms) {
    const r = spawnSync(process.execPath, ['scripts/' + a[0], ...a.slice(1)], { encoding: 'utf8' });
    const out = ((r.stdout || '') + (r.stderr || '')).trim();
    if (r.status !== 0) return { ok: false, out: a[0] + ': ' + out };
    outs.push(out.split('\n').pop());
  }
  return { ok: true, out: outs.join(' | ') };
}) && pass;

// 0.25.2's third gate. The settings form is asserted against the REAL serialized schema, which the
// 2026-12-14 gate (F5b): the local version must never sit BELOW a tag that already exists.
//
// Why: `0.31.0` and `0.32.0` were published in the wrong order (0.32.0 at 12:58Z, 0.31.0 at
// 21:02Z) and `v0.31.0` is a DESCENDANT of `v0.32.0`, so the working tree's version was rolled
// back to 0.31.0 while the tag history kept 0.32.0. `git describe` then answered
// `v0.31.0-21-gcd290ef`, which looks like a normal post-tag commit. Nothing in the gate noticed,
// because F5 only checks that the five written places AGREE with each other -- they all said
// 0.31.0. This arm compares against the tags themselves, which is the only source that cannot be
// edited into agreement.
pass = run('local version is not behind an existing tag', () => {
  const version = JSON.parse(readText(new URL('../package.json', import.meta.url))).version;
  const tagRun = spawnSync('git', ['tag', '--list', 'v*'], { encoding: 'utf8' });
  if (tagRun.status !== 0) {
    // No git (a packed tarball, an unpacked release): there is nothing to compare against.
    return { ok: true, out: 'skipped: git tags unavailable (' + ((tagRun.stderr || '').trim().split('\n')[0] || 'no git') + ')' };
  }
  const parse = (v) => {
    const [core, pre = ''] = String(v).replace(/^v/, '').split('-', 2);
    const nums = core.split('.').map((n) => Number(n) || 0);
    return { nums: [nums[0] || 0, nums[1] || 0, nums[2] || 0], pre: pre === '' ? [] : pre.split('.') };
  };
  const cmp = (a, b) => {
    const x = parse(a);
    const y = parse(b);
    for (let i = 0; i < 3; i += 1) {
      if (x.nums[i] !== y.nums[i]) return x.nums[i] < y.nums[i] ? -1 : 1;
    }
    if (x.pre.length === 0 && y.pre.length === 0) return 0;
    if (x.pre.length === 0) return 1; // a release outranks its pre-releases
    if (y.pre.length === 0) return -1;
    const n = Math.max(x.pre.length, y.pre.length);
    for (let i = 0; i < n; i += 1) {
      const p = x.pre[i];
      const q = y.pre[i];
      if (p === undefined) return -1;
      if (q === undefined) return 1;
      if (p === q) continue;
      const pn = /^\d+$/.test(p);
      const qn = /^\d+$/.test(q);
      if (pn && qn) return Number(p) < Number(q) ? -1 : 1;
      if (pn) return -1;
      if (qn) return 1;
      return p < q ? -1 : 1;
    }
    return 0;
  };
  const tags = (tagRun.stdout || '').split('\n').map((t) => t.trim()).filter(Boolean);
  if (tags.length === 0) return { ok: true, out: 'skipped: no v* tags' };
  let max = tags[0];
  for (const t of tags) if (cmp(t, max) > 0) max = t;
  if (cmp(version, max) < 0) {
    return { ok: false, out: 'local version ' + version + ' is below the existing tag ' + max + ' -- bump forward, never reuse a published version' };
  }
  return { ok: true, out: 'local ' + version + ' >= newest tag ' + max };
}) && pass;

// 0.25.2's third gate. The settings form is asserted against the REAL serialized schema, which the// plugin produces from two different sources: schemastery when the host supplies it, the local shim
// when it does not. Only the schemastery path had `toJSON`, so on a runner without the peer installed
// (the CI runner -- run 48842586596) the two client suites threw instead of asserting anything, and the
// release gate went red for a reason unrelated to the change. This arm pins the invariant that made
// that possible: both paths must serialize, and both must describe exactly the declared fields.
pass = run('both config-schema paths serialize the same fields', () => {
  const r = spawnSync(process.execPath, ['scripts/check-config-schema.mjs'], { windowsHide: true, encoding: 'utf8' });
  return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}) && pass;

const js = [].concat(...roots.map((rt) => walk(rt, ['.mjs', '.js'])));
const jsFail = [];
for (const f of js) {
  const r = spawnSync(process.execPath, ['--check', f], { windowsHide: true, encoding: 'utf8' });
  if (r.status !== 0) jsFail.push(f + '\n    ' + (r.stderr || '').split('\n').slice(0, 3).join('\n    '));
}
pass = run('javascript syntax', () => ({
  ok: jsFail.length === 0,
  out: jsFail.length ? jsFail.join('\n') : `${js.length} file(s) checked`,
})) && pass;

for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  (${r.ms}ms)`);
  if (r.out) console.log('      ' + r.out.split('\n').join('\n      '));
}
console.log(pass ? '\nGATE GREEN' : '\nGATE RED -- fix before running any experiment: a dead run costs minutes, this costs seconds.');
process.exit(pass ? 0 : 1);
