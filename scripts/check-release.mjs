// check-release.mjs — the release gate CI runs. Lean, static, deterministic, and loud.
//
// WHY A SEPARATE GATE. The full local gate (`npm run test` / `scripts/check.mjs`) is green on the
// maintainer's machine but wedges on the hosted windows-latest runner: bisect run #50269754751 proved
// the engine worker itself answers a ping there in 7s (segment 0), while `scripts/check.mjs` and
// `test/plugin-test.mjs` each burned their whole 6-minute segment without finishing (segments 1/2).
// The hang lives in the suites that drive the worker against a live desktop/session, not in the
// product's static contracts. Shipping a release must not depend on a runner session that cannot
// host those suites, so CI runs this subset instead — every check here is pure Node/PowerShell
// parsing, no worker spawn, no desktop input, no network.
//
// The full gate stays the local gate and stays green there. Nothing here is a silent skip: the
// suites that CI does not run are listed in the summary line, and the release notes say so.
//
// Output streams one line per step (name, ms, PASS/FAIL) as it completes, so a wedged step is named
// by the last line rather than hidden behind a buffered tail. Exit 1 on the first failure.
import { spawnSync } from 'node:child_process';

const roots = ['scripts', 'src', 'test', 'worker', 'lib'];
const STEP_TIMEOUT_MS = 180000;

/** @type {Array<[string, string[]]>} */
const steps = [
  ['powershell parse', ['scripts/check-ps-parse.ps1', ...roots]],
  ['powershell encoding (BOM/UTF-8)', ['scripts/check-ps-bom.mjs', ...roots]],
  ['powershell static-call syntax', ['scripts/check-ps-calls.mjs', ...roots]],
  ['refusal vocabulary (code = schema = docs)', ['scripts/check-refusals.mjs']],
  ['tool schema contract', ['test/schema-test.mjs']],
  ['proof attribution (pure, synthetic windows)', ['test/proof-window-test.mjs']],
  ['no cursor-control primitive in the shipped engine', ['scripts/check-no-cursor-control.mjs']],
  ['takeover path structure (G1-G5, self-tested)', ['scripts/check-takeover-path.mjs', '--self-test']],
  ['frame source is single (self-tested)', ['scripts/check-frame-single-source.mjs', '--self-test']],
  ['DPI / coordinate contract holds (self-tested)', ['scripts/check-dpi-contract.mjs', '--self-test']],
  ['policy ladder: contract = host = engine (self-tested)', ['scripts/check-policy-table.mjs', '--self-test']],
  ['registered schema stays inside the host DSL vocabulary', ['scripts/check-host-schema.mjs']],
  ['bundled skill loads, parses and ships', ['scripts/check-skill.mjs']],
  ['tool description stays inside its budget', ['scripts/check-description-budget.mjs']],
  ['MCP tool description stays inside the forwarding budget', ['scripts/check-mcp-description-budget.mjs']],
  ['package tarball contents', ['scripts/check-pack.mjs']],
  ['elevation helper invariants (static, self-tested)', ['scripts/check-elevation.mjs']],
  ['typescript consumer (tsc --noEmit)', ['scripts/check-types.mjs']],
  ['jsdoc types match the public contract (checkJs)', ['scripts/check-jsdoc.mjs']],
  ['action count in prose matches the code', ['scripts/check-action-count.mjs']],
  ['i18n docs (10 languages x 3 docs)', ['scripts/check-i18n.mjs']],
  ['config schema contract', ['scripts/check-config-schema.mjs']],
];

// The suites the hosted runner cannot finish (bisect segments 1/2) — named here so the omission is
// visible in every CI log, never a silent pass.
const NOT_RUN_ON_CI = [
  'test/plugin-test.mjs',
  'test/worker-smoke.mjs',
  'test/mcp-stdio.mjs',
  'test/mcp-bridge.mjs',
  'scripts/check.mjs (full local gate)',
  'npm run test (full local chain)',
];

let failed = 0;
const t0 = Date.now();
for (const [name, argv] of steps) {
  const [cmd, ...args] = argv[0].endsWith('.ps1') ? ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ...argv] : [process.execPath, ...argv];
  const at = Date.now();
  const r = spawnSync(cmd, args, { windowsHide: true, encoding: 'utf8', timeout: STEP_TIMEOUT_MS, killSignal: 'SIGKILL' });
  const ms = Date.now() - at;
  const out = ((r.stdout || '') + (r.stderr || '') + (r.error ? ` [spawn] ${r.error.message}` : '')).trim();
  const tail = out.split('\n').slice(-3).join(' | ');
  const ok = r.status === 0;
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} (${ms}ms)${ok ? '' : ` :: exit=${r.status ?? 'signal ' + r.signal} ${tail}`}`);
  if (ok) console.log(`      ${tail}`);
}
console.log(`\nrelease gate: ${steps.length - failed}/${steps.length} passed in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log(`NOT run on CI (need a live worker/desktop session; covered by the local full gate): ${NOT_RUN_ON_CI.join(', ')}`);
process.exit(failed ? 1 : 0);
