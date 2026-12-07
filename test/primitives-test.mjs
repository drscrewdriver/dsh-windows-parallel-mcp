// primitives-test.mjs -- the MINIMUM evidence that the 0.25.0 primitives are wired, and nothing more.
//
// WHY SO SMALL. The user's instruction for this suite was explicit: takeover is already layered and
// measured, so a click arm here would be a second copy of a proof the repo already owns. What is NOT
// covered anywhere else is whether the four new ENGINE branches exist and are entered, and whether a
// batch stops where it says it stops. Both are answerable without touching the desktop:
//
//   * a dead hwnd reaches the liveness gate inside the action's own branch, so a `no_hwnd` answer proves
//     the branch is wired WITHOUT moving a cursor, pressing a key or scrolling anything;
//   * `sequence` answers with completed[]/refusedAt, and the first step's refusal is exactly what a
//     dead handle produces -- the cheapest possible proof that the batch stops at the failing step.
//
// WHAT THIS FILE DELIBERATELY DOES NOT DO: no real click, no real key, no real scroll, no HUD, no
// takeover. Those live in test/takeover-test.ps1 and test/hud-test.ps1 behind WPM_GATE_DESKTOP=1, where
// they are run on purpose rather than as a side effect of every build.
//
// Exit code 1 on any failed assertion.
import { WorkerClient, workerScript, resolvePowerShell } from '../lib/engine.js';

let pass = 0;
const failures = [];
function ok(name, condition, detail = '') {
  if (condition) { pass += 1; console.log(`  PASS  ${name}`); }
  else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` :: ${detail}` : ''}`); }
}

console.log(`worker: ${workerScript()}`);
console.log(`powershell: ${resolvePowerShell()}`);

// A handle that is not a window. Nothing is read, moved or pressed by asking about it.
const DEAD = '1';
const client = new WorkerClient({ requestTimeoutMs: 60000 });

try {
  // ---- 1. each new action has a branch, and it refuses a dead handle before any primitive ----------
  const actions = [
    ['scroll', { action: 'scroll', hwnd: DEAD, x: 10, y: 10, deltaY: -120 }, 'scroll'],
    ['hover', { action: 'hover', hwnd: DEAD, x: 10, y: 10 }, 'hover'],
    ['key', { action: 'key', hwnd: DEAD, key: 'enter', takeover: true, keyInput: 'inject' }, 'key'],
    ['drag', { action: 'drag', hwnd: DEAD, x: 10, y: 10, deltaX: 40, deltaY: 0 }, 'drag'],
    ['mouse', { action: 'mouse', hwnd: DEAD, x: 10, y: 10, mouseButton: 'left', direction: 'down', takeover: true }, 'mouse'],
  ];
  for (const [name, req, field] of actions) {
    const r = await client.request({ ...req, policy: 'full', requiredLevel: 1 });
    const got = r.result?.refusal ?? '';
    ok(`${name}: the branch answers (no_hwnd) instead of 'unknown action'`,
      r.ok === true && got === 'no_hwnd', JSON.stringify(r).slice(0, 220));
    ok(`  ... and the engine echoes the action it ran`, r.result?.action === field, String(r.result?.action));
  }

  // ---- 2. sequence stops at the failing step and says where ----------------------------------------
  const batch = await client.request({
    action: 'sequence',
    steps: [
      { action: 'hover', hwnd: DEAD, x: 5, y: 5 },
      { action: 'hover', hwnd: DEAD, x: 6, y: 6 },
    ],
  });
  const br = batch.result ?? {};
  ok('sequence answers with completed[] and refusedAt', Array.isArray(br.completed) && 'refusedAt' in br,
    JSON.stringify(batch).slice(0, 240));
  ok('  ... it stops at the FIRST failing step (index 0)', br.refusedAt && br.refusedAt.index === 0,
    JSON.stringify(br.refusedAt));
  ok('  ... it does not run the steps after the refusal', Array.isArray(br.completed) && br.completed.length === 1,
    `ran ${Array.isArray(br.completed) ? br.completed.length : '?'}`);
  ok('  ... and it reports the code that stopped it', br.refusedAt && br.refusedAt.code === 'no_hwnd',
    JSON.stringify(br.refusedAt));
  ok('  ... with a detail line that says nothing was undone', /none were undone/.test(String(br.detail)),
    String(br.detail));

  // ---- 3. an empty batch is refused by the host, so the worker must never see one ------------------
  // (The host gate is asserted in test/plugin-test.mjs; here we only pin that the worker does not
  // invent a success for a batch it was handed with nothing in it.)
  const empty = await client.request({ action: 'sequence', steps: [] });
  ok('an empty batch is not reported as a success', empty.result?.ok !== true,
    JSON.stringify(empty).slice(0, 200));
} finally {
  await client.dispose?.();
}

console.log(`\nprimitives-test: ${pass} passed, ${failures.length} failed`);
if (failures.length) { console.log(`failed: ${failures.join(', ')}`); process.exit(1); }
