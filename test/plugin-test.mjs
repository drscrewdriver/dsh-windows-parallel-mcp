// plugin-test.mjs — the host half, exercised through its own `apply`, against the real worker.
//
// WHY THIS EXISTS ON TOP OF worker-smoke. worker-smoke proves the sidecar speaks; it says nothing
// about whether the tool the host registers is the tool the contract promises. The gap between those
// two is where a plugin looks installed and does the wrong thing:
//   * an action present in src/schema/tools.json that the registered parameters omit (the model is
//     told it exists, the registry rejects it);
//   * a required argument the contract names and the registration does not (same failure, later);
//   * a refusal that comes back as a thrown error (the caller sees "tool failed", not a code);
//   * a settings gate that is not actually checked server-side.
// Every assertion below is one of those, and it is made by importing the shipped file, not a copy.
//
// The ctx is a stub: this test is about the plugin's own contract, not about Cordis. Exit code 1 on
// any failure.
// ---- crash reporting: the gate truncates this suite's output to its last line ------------------
// An uncaught crash used to surface in the gate as nothing but a Node version banner (rc.1 runs
// #50249542144 and #50253609437), because check.mjs kept one line. A named handler turns the same
// crash into the assertion shape the gate reads, with the stack attached. The process still exits
// non-zero, so this only changes what is SEEN, never whether the gate is red.
let crashed = null;
process.on('uncaughtException', (e) => { crashed = 'uncaughtException: ' + (e?.stack ?? String(e)); });
process.on('unhandledRejection', (e) => { crashed = 'unhandledRejection: ' + (e?.stack ?? String(e)); });
process.on('exit', () => {
  if (crashed) {
    console.log(`\nplugin-test CRASH: ${crashed.split('\n').slice(0, 10).join('\n')}`);
    // A named handler otherwise SWALLOWS the crash and the process exits 0 -- a crashing suite must
    // never read as green (measured with a probe: without this line the exit code flips to 0).
    process.exitCode = 1;
  }
});

import { readFileSync } from 'node:fs';
import { PARAMETERS, TOOL_NAME, parametersToJsonSchema, validateArguments } from '../lib/host-tools.js';
import { composeSectionText, loadGuidanceParts } from '../lib/guidance.js';

let pass = 0;
const failures = [];
function ok(name, condition, detail = '') {
  if (condition) { pass += 1; console.log(`  PASS  ${name}`); }
  else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` :: ${detail}` : ''}`); }
}

// The cross-layer fence reads a REAL audit log under %DSH_HOME% and refuses writes when it is fresh.
// Every arm below would then depend on what an earlier run happened to leave on disk -- which is how a
// suite becomes flaky. The fence gets its own arm, and that arm turns it back on deliberately.
process.env.WPM_CROSS_LAYER = '0';

const contract = JSON.parse(readFileSync(new URL('../src/schema/tools.json', import.meta.url), 'utf8'));
const projection = contract.hostProjection;

// ---- a stub ctx that records what the plugin does -------------------------------------------
function makeCtx(services = {}) {
  const registered = [];
  const disposers = [];
  return {
    registered,
    tools: { register: (tool) => { registered.push(tool); } },
    logger: { info: () => {}, warn: () => {} },
    on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
    // 0.25.0: ctx.get is the Cordis seam the plugin reads the approval service through. A ctx without it
    // is a real shape (older hosts, the MCP projection) and must keep answering null.
    get: (name) => (name in services ? services[name] : null),
    dispose: async () => { for (const fn of disposers) await fn(); },
  };
}

const mod = await import('../lib/index.js');
ok('plugin exports a cordis name', typeof mod.name === 'string' && mod.name.length > 0, String(mod.name));
ok('plugin declares inject for tools', Array.isArray(mod.inject) && mod.inject.includes('tools'), JSON.stringify(mod.inject));
// ---- the three activation contracts Cordis enforces --------------------------------------------
// Both of the failures below were found by booting a real profile after this file was already green,
// which is why they are now assertions here: a unit test cannot see the loader's requirements.
// WHAT MUST BE EXCLUDED IS AN ASYNC FACTORY, not a callable schema: a Schemastery schema IS a function
// (callable instance) that also carries '~standard', and the host renders the settings form from it. The
// original `typeof === 'object'` was written when only the shim path was reachable, so it asserted the
// shim's shape rather than the contract Cordis actually needs. The contract is the next assertion.
ok('Config is a schema VALUE, not a factory',
  (typeof mod.Config === 'object' || typeof mod.Config === 'function') && mod.Config !== null,
  `typeof=${typeof mod.Config} -- Cordis calls Config['~standard'].validate`);
ok("Config implements standard-schema ('~standard'.validate)",
  typeof mod.Config?.['~standard']?.validate === 'function');
{
  const validated = mod.Config?.['~standard']?.validate({});
  ok('Config validation is synchronous', validated && typeof validated.then !== 'function');
  ok('Config validation supplies every default',
    mod._internals.CONFIG_DEFAULTS && Object.keys(mod._internals.CONFIG_DEFAULTS).every((k) => validated?.value?.[k] !== undefined),
    JSON.stringify(validated?.value ?? {}));
  const bad = mod.Config?.['~standard']?.validate({ enabled: 'yes please' });
  ok('Config validation rejects a wrong type', Array.isArray(bad?.issues) && bad.issues.length > 0, JSON.stringify(bad));
  const typo = mod.Config?.['~standard']?.validate({ setteMs: 100 });
  ok('Config validation rejects an unknown key (a typo must not silently take the default)',
    Array.isArray(typo?.issues) && typo.issues.length > 0, JSON.stringify(typo));
}
// Cordis treats apply()'s return value as a disposable effect. An async apply returns a Promise and
// the plugin dies with "Invalid effect"; a sync apply must return undefined or a disposable.
ok('apply is a sync function', mod.apply?.constructor?.name !== 'AsyncFunction', String(mod.apply?.constructor?.name));

// ---- the projection ---------------------------------------------------------------------------
ok('a projection is declared in the contract', projection && projection.form === 'A', JSON.stringify(projection?.form));
ok('the projection names this tool', projection?.tool === TOOL_NAME, `${projection?.tool} vs ${TOOL_NAME}`);

const contractActions = contract.tools.map((t) => t.action).sort();
const projectedActions = Object.values(projection?.actions ?? {}).sort();
ok('the projection covers exactly the contract actions', JSON.stringify(contractActions) === JSON.stringify(projectedActions),
  `contract=${contractActions.join(',')} projected=${projectedActions.join(',')}`);

const projectedNames = Object.keys(projection?.actions ?? {}).sort();
const contractNames = contract.tools.map((t) => t.name).sort();
ok('every contract tool name is mapped, and nothing extra', JSON.stringify(projectedNames) === JSON.stringify(contractNames),
  `contract=${contractNames.join(',')} mapped=${projectedNames.join(',')}`);

const schema = parametersToJsonSchema(PARAMETERS);
ok('the action discriminator is required', schema.required.includes('action'), JSON.stringify(schema.required));
const expectedDiscriminator = [...projectedActions, contract.mcpReference.action].sort();
ok(`the discriminator enum equals the ${contractActions.length} contract actions plus the read-only reference helper`,
  JSON.stringify([...schema.properties.action.enum].sort()) === JSON.stringify(expectedDiscriminator),
  JSON.stringify(schema.properties.action.enum));
ok('the registered schema forbids undeclared arguments', schema.additionalProperties === false);

// 0.9.0 parameter contract: the bounds the model is TOLD about are the bounds the validator ENFORCES.
// Before this, validateArguments only knew typeof and enum, so maxElements:0 / label:2.7 passed the
// gate and were silently rewritten downstream -- the caller acted on a value it never asked for.
{
  const v = validateArguments(schema, { action: 'snapshot', hwnd: '1', maxElements: 99999 });
  ok('maxElements above the declared maximum is a violation', v.some((p) => /maxElements.*<= 5000/.test(p)), JSON.stringify(v));
  const z = validateArguments(schema, { action: 'snapshot', hwnd: '1', maxElements: 0 });
  ok('maxElements below the declared minimum is a violation', z.some((p) => /maxElements.*>= 1/.test(p)), JSON.stringify(z));
  const l = validateArguments(schema, { action: 'type', hwnd: '1', text: 'x', label: 2.7 });
  ok('a fractional label is a violation, not something to round', l.some((p) => /label.*whole number/.test(p)), JSON.stringify(l));
  const w = validateArguments(schema, { action: 'screenshot', hwnd: '1', maxWidth: -5 });
  ok('a negative maxWidth is a violation, not "no limit"', w.some((p) => /maxWidth.*>= 0/.test(p)), JSON.stringify(w));
  const good = validateArguments(schema, { action: 'snapshot', hwnd: '1', maxElements: 300 });
  ok('an in-range call stays clean', good.length === 0, JSON.stringify(good));
}

// Every required argument each contract tool names must exist in the registered parameters, or the
// model is told to send something the registry rejects.
// Written as a direct membership test rather than the earlier allowlist of names: the allowlist could
// only ever recognise the arguments that existed when it was typed, so adding `target` and `op` in
// 0.7.0 would have failed the check for the wrong reason -- the test would have been enforcing a list
// of old parameter names instead of the property it was written to prove.
for (const tool of contract.tools) {
  for (const arg of tool.inputSchema.required ?? []) {
    ok(`contract ${tool.name}: required '${arg}' is a registered parameter`, arg in schema.properties,
      `known=${Object.keys(schema.properties).join(',')}`);
  }
}

// The one field that must never appear: an input-method switch would advertise a capability this
// product does not have.
ok('no physical field in the registered parameters', !('physical' in schema.properties));
ok('no physical field anywhere in the contract', !/"physical"\s*:/i.test(JSON.stringify(contract)));

// 0.9.0-rc.2 — clampNumber split into two functions with two DIFFERENT promises:
// a settings value gets a tolerant fallback, a call argument gets a refusal that names what was sent.
{
  const I = mod._internals;
  ok('clampSetting still clamps (settings stay forgiving by decision)',
    I.clampSetting(99999, 1, 5000, 300) === 5000 && I.clampSetting('abc', 1, 5000, 300) === 300);
  let refused = null;
  try { I.refuseOutOfRange(99999, 1, 5000, 300, 'maxElements'); } catch (e) { refused = e; }
  ok('refuseOutOfRange refuses an out-of-range argument naming the sent value',
    refused?.refusal === 'invalid_argument' && /got 99999/.test(String(refused?.reason ?? '')),
    String(refused?.refusal) + ' ' + String(refused?.reason ?? '').slice(0, 120));
  ok('refuseOutOfRange passes an in-range argument through untouched', I.refuseOutOfRange(300, 1, 5000, 999, 'maxElements') === 300);
  ok('refuseOutOfRange keeps undefined as "not asked for" (fallback, no throw)', I.refuseOutOfRange(undefined, 1, 5000, 300, 'maxElements') === 300);
  let rounded = null;
  try { I.refuseOutOfRange(2.7, 1, 5000, 300, 'label'); } catch (e) { rounded = e; }
  ok('refuseOutOfRange refuses a fraction where an integer is declared', rounded?.refusal === 'invalid_argument', String(rounded?.refusal));
}

// 0.9.0-rc.4 — G2: a fractional label is refused, never rounded to point at the next element.
{
  const I = mod._internals;
  ok('labelField forwards an integer label with its snapId',
    JSON.stringify(I.labelField({ label: 3, snapId: 's9' })) === JSON.stringify({ label: 3, snapId: 's9' }));
  ok('labelField forwards nothing for an absent/<=0 label (coordinate/elementName addressing)',
    Object.keys(I.labelField({ label: 0 })).length === 0 && Object.keys(I.labelField({})).length === 0);
  let lf = null;
  try { I.labelField({ label: 2.7, snapId: 's9' }); } catch (e) { lf = e; }
  ok('labelField refuses 2.7 rather than rounding it to 3', lf?.refusal === 'invalid_argument' && /got 2.7/.test(String(lf?.reason ?? '')), String(lf?.refusal));
}

// 0.9.0-rc.3 — the applied cap is echoed on the result text, so the value that ran is readable rather
// than assumed. This is the counterpart to refuseOutOfRange: refusing is half, telling the caller what
// actually applied is the other half of not-lying.
{
  const snapText = mod._internals.formatResult('snapshot', { ok: true, snapId: 's1', frame: 'dwm', frameCheck: 'pass', total: 9000, count: 5000, truncated: true, maxElements: 5000, elements: [] });
  const sline = (snapText?.text ?? '').split('\n').join(' ');
  ok('snapshot echoes the applied maxElements cap', /maxElements=5000 applied/.test(sline), sline.slice(0, 160));
  const shotText = mod._internals.formatResult('screenshot', { ok: true, shotId: 'x', screenRect: { left: 0, top: 0, right: 10, bottom: 10 }, imageSize: { width: 10, height: 10 }, scale: 1, maxWidth: 7680 });
  const hline = (shotText?.text ?? '').split('\n').join(' ');
  ok('screenshot echoes the applied maxWidth cap', /maxWidth=7680 applied/.test(hline), hline.slice(0, 160));
}

// ---- 0.26.0: the two reads render as READS ------------------------------------------------
// Both defects below were measured on a live window, not imagined:
//   (1) get/wait fell through to the generic tail and printed a capability line -- "get ok
//       channel=? level=? door=? effect=unverified" -- for a call that has no channel at all.
//   (2) the worker's own refusal ({ok:false, code, reason}) was rendered as a SUCCESSFUL read:
//       a label that never existed answered "get value = null", which reads as "the field is empty".
{
  const F = mod._internals.formatResult;
  const got = F('get', { ok: true, property: 'name', value: 'OK', resolvedBy: 'label=3', element: { label: 3, name: 'OK', controlType: 'Button' } });
  const gline = String(got?.text ?? '').split('\n').join(' ');
  ok('get renders the property and its value', /get name = OK/.test(gline), gline.slice(0, 160));
  ok('  ... names the element it read, so the caller can confirm it read the one it meant',
    /label=3 Button "OK"/.test(gline), gline.slice(0, 200));
  ok('  ... and prints no capability line (a read has no channel to report)',
    !/channel=|door=|effect=/.test(gline), gline.slice(0, 200));

  const refused = F('get', { ok: false, code: 'stale_snapshot', reason: 'label 999 is not in snapshot' });
  ok('a get the worker refused is a REFUSAL, not an empty read',
    refused?.ok === false && refused?.refusal === 'stale_snapshot', JSON.stringify({ ok: refused?.ok, refusal: refused?.refusal }));
  ok('  ... and its text is the refusal, never "value = null"',
    /stale_snapshot/.test(String(refused?.text)) && !/value = null/.test(String(refused?.text)), String(refused?.text));

  const held = F('wait', { ok: true, condition: 'element', elapsedMs: 412, polls: 5, observed: 'element present' });
  ok('a wait that held says how long it took', /wait element: held after 412ms/.test(String(held?.text)), String(held?.text));
  ok('  ... and reports the observation and the poll count',
    /element present/.test(String(held?.text)) && /polls=5/.test(String(held?.text)), String(held?.text));

  const timedOut = F('wait', { ok: false, detail: 'timeout', condition: 'element', elapsedMs: 3000, polls: 31, observed: 'element absent' });
  ok('a wait that timed out is still ok:true with detail=timeout (an answer, not a refusal)',
    timedOut?.ok === true && timedOut?.detail === 'timeout', JSON.stringify({ ok: timedOut?.ok, detail: timedOut?.detail }));
  ok('  ... and the word timeout is in the text, with the elapsed time',
    /timeout after 3000ms/.test(String(timedOut?.text)), String(timedOut?.text));

  const badCond = F('wait', { ok: false, code: 'invalid_argument', reason: 'unknown condition' });
  ok('an impossible wait is a refusal, NOT a timeout',
    badCond?.ok === false && badCond?.refusal === 'invalid_argument', JSON.stringify({ ok: badCond?.ok, refusal: badCond?.refusal }));
}

// ---- apply(): registration + real calls ---------------------------------------------------
const ctx = makeCtx();
const applyReturn = mod.apply(ctx, {});
const tool = ctx.registered[0];
ok('apply registers exactly one tool', ctx.registered.length === 1, `registered=${ctx.registered.length}`);
ok('the registered tool is the projected one', ctx.registered[0]?.name === TOOL_NAME, String(ctx.registered[0]?.name));
ok('the registered tool has a non-trivial description', (ctx.registered[0]?.description ?? '').length > 200,
  `len=${(ctx.registered[0]?.description ?? '').length}`);
ok('the registered tool validates arguments', typeof ctx.registered[0]?.execute === 'function');
ok('apply returns no value (Cordis would treat a returned object as an effect)', applyReturn === undefined,
  `returned ${applyReturn === null ? 'null' : typeof applyReturn}`);

// A real query through the real worker. This is the only assertion in this file that proves the
// plugin can actually reach the engine.
const status = await tool.execute({ action: 'status' });
ok('status reaches the engine', status.ok === true && /foreground=/.test(status.text), status.text?.slice(0, 160));
ok('status reports a refusal-free result', status.refusal === undefined || status.refusal === '', String(status.refusal));

// The control surface must be visible in the result the model and the user both read. On this
// machine Ctrl+Alt+Q is owned by another app, so the honest answer is "unavailable or a different
// chord" -- never a silent assertion that the documented key works.
ok('status reports the overlay state', /\boverlay=(on|off)\b/.test(status.text), status.text?.slice(0, 240));
// 0.32.0: the capture-exclusion state of the HUD is a standing property of the surface, so it travels
// with status rather than only with a screenshot -- "is the layer I can see also in the pictures the
// model gets" has to be answerable without taking a picture. Three spellings on purpose: `-1` (never
// attempted) must not read as "visible", which is the collapse this whole line exists to prevent.
ok('status reports whether the HUD is out of the capture',
  /\bhudExcl=(capture-excluded|visible-to-capture|not-attempted)\b/.test(status.text), status.text?.slice(0, 300));
ok('status reports which pause hotkey actually registered',
  /\bpauseHotkey=(unavailable|[A-Za-z+]+)/.test(status.text), status.text?.slice(0, 240));
// The read paths' coordinates are physical only while the process is DPI aware; the honest way to keep
// that from becoming a silent half-scale system is to make the stance a readable fact, not a promise.
ok('status reports dpiAware, the fact every snapshot rect and screenshot pixel depends on',
  /\bdpiAware=(true|false)\b/.test(status.text), status.text?.slice(0, 300));
// 0.11.0 G3: the restart budget is part of what "status" owes the reader — without it, a worker
// on its third death looks exactly like one on its first.
ok('status echoes the restart budget as restarts=N/max', /\brestarts=\d+\/3\b/.test(status.text), status.text?.slice(0, 320));
// 0.12.0 G4: the queue facts travel with status too. This call runs with nothing else in flight,
// so the honest snapshot is "idle": the concurrency shape itself is driven for real in
// worker-smoke §9, but the RENDERING contract belongs here, next to the restart echo.
ok('status reports the client queue as idle when nothing is queued',
  /\bworkerBusy=false\b/.test(status.text) && /\bqueueDepth=0\b/.test(status.text) && /\blastActionAgeMs=\d+\b/.test(status.text),
  status.text?.slice(0, 360));

const wins = await tool.execute({ action: 'windows' });
ok('windows reaches the engine', wins.ok === true && wins.text.length > 0, wins.text?.slice(0, 160));

// ---- refusals stay refusals -----------------------------------------------------------------
// A REFUSED CLICK MUST NOT PLACE A MARKER, and must not start the overlay either: the marker
// promise is "this is the point that was acted on", and there was no such point here. The overlay
// may already be on from an earlier run, so the invariant asserted is "this call did not CHANGE
// it" -- read before, read after, compare. (An `off || on` assertion would have been unfalsifiable;
// the first version of this block was exactly that and is why it is written as a comparison.)
const beforeDead = await tool.execute({ action: 'status' });
const wasOn = /\boverlay=on\b/.test(beforeDead.text);
const deadClick = await tool.execute({ action: 'click', hwnd: '1', x: 10, y: 10 });
const afterDeadClick = await tool.execute({ action: 'status' });
const nowOn = /\boverlay=on\b/.test(afterDeadClick.text);
ok('a refused click does not change the marker overlay state', wasOn === nowOn,
  `before=${wasOn} after=${nowOn} :: ${afterDeadClick.text?.slice(0, 200)}`);
ok('a dead hwnd is returned as a refusal, not an exception', deadClick.ok === false);
ok('the dead-hwnd refusal carries the engine code', deadClick.refusal === 'no_hwnd', String(deadClick.refusal));
ok('the refusal text leads with the code, so a caller can branch on it', deadClick.text.startsWith('no_hwnd'), deadClick.text);

// A REFUSAL HAS NO EFFECT TO REPORT: no action ran, so nobody can have reported success. Both
// halves are asserted -- the text a model reads and the field a program reads -- because "no
// effect= in the text" alone would still let a structural field leak out.
ok("a refused click reports no effect in its text", !/effect=/.test(deadClick.text), deadClick.text);
ok('a refused click carries no effect field at all', !('effect' in deadClick), JSON.stringify(Object.keys(deadClick)));

const emptyType = await tool.execute({ action: 'type', hwnd: '1', text: '' });
ok('an empty write is refused', emptyType.ok === false);
ok('the empty-write refusal uses a real code', ['unreachable', 'no_hwnd'].includes(emptyType.refusal), String(emptyType.refusal));

const missingArg = await tool.execute({ action: 'focus', hwnd: '1' });
ok('a missing required argument is refused with a code', missingArg.ok === false, JSON.stringify(missingArg).slice(0, 160));

// ---- task_53: a fresh action from the BROWSER layer refuses a write, with zero worker requests ----
// The guard reads the browser plugin's audit log tail. A row written a moment ago is exactly what a
// concurrent action looks like from this side, so it can be simulated without a second live layer --
// and the properties that matter are the ones a simulation can still get wrong:
//   * the refusal arrives BEFORE the worker (a guard consulted after the click has already failed);
//   * the code is the declared one, not a generic failure;
//   * effect is NOT "applied" (nothing was dispatched, and saying otherwise is the lie that matters).
{
  const { WorkerClient } = await import('../lib/engine.js');
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { homedir } = await import('node:os');
  const original = WorkerClient.prototype.request;
  const seen = [];
  WorkerClient.prototype.request = function patched(payload) {
    seen.push(payload);
    return original.call(this, payload);
  };
  const home = process.env.USERPROFILE || process.env.HOME || homedir();
  const dsh = process.env.DSH_HOME || join(home, '.dsh');
  const dir = join(dsh, 'cache', 'dsh-browser-cdp');
  const peerLog = join(dir, 'panel-audit.log');
  let made = false;
  const fenceWas = process.env.WPM_CROSS_LAYER;
  /** Second plugin instance; disposed in `finally` or its worker child keeps the process alive. */
  let ctx2 = null;
  try {
    process.env.WPM_CROSS_LAYER = '1';
    mkdirSync(dir, { recursive: true });
    writeFileSync(peerLog, JSON.stringify({ ts: Date.now(), tool: 'bcdp_click', action: 'click' }) + '\n');
    made = true;
    ctx2 = makeCtx();
    mod.apply(ctx2, {});
    const t2 = ctx2.registered[0];
    const blocked = await t2.execute({ action: 'click', hwnd: '1', x: 10, y: 20 });
    ok('a write inside the cross-layer window is refused with cross_layer_conflict',
      blocked.ok === false && blocked.refusal === 'cross_layer_conflict', JSON.stringify(blocked).slice(0, 220));
    ok('  ... and it costs no worker request at all', seen.length === 0, JSON.stringify(seen));
    ok('  ... and the effect is not "applied" (nothing was dispatched)',
      String(blocked.effect ?? '') !== 'applied', String(blocked.effect));

    // A READ must still go through: refusing it would hide the state that explains the refusal.
    const readAllowed = await t2.execute({ action: 'status' });
    ok('  ... while a READ inside the same window still answers', readAllowed.ok === true, JSON.stringify(readAllowed).slice(0, 160));

    // An OLD row is not a conflict: the window is what decides, not the existence of the file.
    writeFileSync(peerLog, JSON.stringify({ ts: Date.now() - 60_000 }) + '\n');
    const allowed = await t2.execute({ action: 'windows' });
    ok('a quiet peer log no longer refuses (the window, not the file, is the rule)',
      allowed.ok === true, JSON.stringify(allowed).slice(0, 160));
  } finally {
    WorkerClient.prototype.request = original;
    process.env.WPM_CROSS_LAYER = fenceWas;
    if (made) { try { rmSync(peerLog, { force: true }); } catch { /* best effort */ } }
    // A second plugin instance owns a worker CHILD. Without this the suite prints its summary and then
    // never exits -- which a piped run hides and a gate cannot.
    if (ctx2) { try { await ctx2.dispose(); } catch { /* best effort */ } }
  }
}

// ---- 0.5.0: image coordinates without a shotId cost ZERO worker requests ---------------------
// "space:'image' with no shotId" is not a coordinate the engine can interpret, and reinterpreting the
// raw numbers as screen pixels would click somewhere plausibly wrong. The refusal has to happen before
// the expensive part, or "the check exists" and "the check is checked first" are indistinguishable.
{
  const { WorkerClient } = await import('../lib/engine.js');
  const original = WorkerClient.prototype.request;
  const seen = [];
  WorkerClient.prototype.request = function patched(payload) {
    seen.push(payload);
    return original.call(this, payload);
  };
  try {
    const imgCtx = makeCtx();
    mod.apply(imgCtx, {});
    const imgTool = imgCtx.registered[0];
    const noShot = await imgTool.execute({ action: 'click', hwnd: '1', x: 10, y: 20, space: 'image' });
    ok('space:"image" without a shotId is refused with stale_screenshot, not reinterpreted',
      noShot.ok === false && noShot.refusal === 'stale_screenshot', JSON.stringify(noShot).slice(0, 200));
    ok('  ... and it costs no worker request at all', seen.length === 0, JSON.stringify(seen));

    // A label with no snapshot behind it can only be judged by the engine, so THAT one does travel.
    // It needs a LIVE hwnd though: liveness is checked before the label is resolved, and a dead handle
    // must stay no_hwnd rather than being reported as a stale reference (the two have different next
    // steps). Asserting both keeps the ordering from drifting.
    const liveHwnd = (wins.text || '').split('\n').slice(1).map((l) => l.trim().split(/\s+/)[0]).find(Boolean) || '';
    const beforeDead = seen.length;
    const deadLabel = await imgTool.execute({ action: 'click', hwnd: '1', x: 10, y: 20, label: 3, snapId: 'snap-nope' });
    ok('a label on a dead hwnd is still no_hwnd (liveness outranks the reference check)',
      deadLabel.refusal === 'no_hwnd', JSON.stringify(deadLabel).slice(0, 180));
    ok('  ... and liveness is decided by the ENGINE, so that call did travel (unlike the shotId gate)',
      seen.length === beforeDead + 1, `requests ${beforeDead}->${seen.length}`);
    if (liveHwnd) {
      const beforeLive = seen.length;
      const labelOnly = await imgTool.execute({ action: 'click', hwnd: liveHwnd, x: 10, y: 20, label: 3, snapId: 'snap-nope' });
      ok('a label with no live frame behind it is refused with stale_snapshot',
        labelOnly.refusal === 'stale_snapshot', JSON.stringify(labelOnly).slice(0, 220));
      ok('  ... and it too reached the engine exactly once',
        seen.length === beforeLive + 1, `requests ${beforeLive}->${seen.length}`);
    }

    // The read path must be reachable through the projection. Whether the CAPTURE itself can succeed
    // is an environment fact: measured 2026-12-18, some windows-latest runners answer every GDI screen
    // capture with "The handle is invalid" (the engine honestly reports it as action_failed), and the
    // same tree passes on other runners (v0.38.0's CI run #50012924787). The PROJECTION regression this
    // assertion guards is a refusal or an unhandled throw; a named capture failure is that environment,
    // so it is reported as a skip with the reason rather than a false red gate.
    const shotFull = await imgTool.execute({ action: 'screenshot', fullScreen: true });
    const captureUnavailable = shotFull.ok === false && shotFull.refusal === 'action_failed'
      && /capture threw|CopyFromScreen|handle is invalid/i.test(String(shotFull.text));
    if (captureUnavailable) {
      console.log('  SKIP  a full-screen screenshot is served without an hwnd -- GDI screen capture is unavailable on this desktop: '
        + String(shotFull.text).slice(0, 140));
    } else {
      ok('a full-screen screenshot is served without an hwnd', shotFull.ok === true,
        `${shotFull.refusal} ${String(shotFull.text).slice(0, 160)}`);
    }
    try { await imgCtx.dispose(); }
    catch (e) { ok('the image-block ctx disposes without throwing', false, String(e?.message ?? e).slice(0, 160)); }
  } finally {
    WorkerClient.prototype.request = original;
  }
}

// ---- 0.11.0 G3: a wedged worker is a refusal code, not a generic failure --------------------
// The cap itself is driven for real against a dying process in test/worker-smoke.mjs; what this
// arm pins is the MAPPING in the tool layer: when the client refuses with `worker_wedged`, the
// caller must get that code and the budget in the text — pre-0.11.0 every worker-layer error
// collapsed into action_failed, which is the silent-success family again ("retry" advice on a
// call where retrying is the wrong answer). Simulated by patching start(), so the arm needs no
// actual triple-crash and cannot pass by luck of a healthy desktop.
{
  const { WorkerClient } = await import('../lib/engine.js');
  const originalStart = WorkerClient.prototype.start;
  WorkerClient.prototype.start = function wedged() {
    const err = new Error('engine worker will not be restarted again: it has died 3/3 restart-allowed times (simulated)');
    /** @type {any} */ (err).refusal = 'worker_wedged';
    throw err;
  };
  try {
    const wedgeCtx = makeCtx();
    mod.apply(wedgeCtx, {});
    const wedgeTool = wedgeCtx.registered[0];
    const wedged = await wedgeTool.execute({ action: 'click', hwnd: '1', x: 5, y: 5 });
    ok('a capped-out worker surfaces as worker_wedged, not action_failed',
      wedged.ok === false && wedged.refusal === 'worker_wedged', JSON.stringify(wedged).slice(0, 200));
    ok('the wedge text names the restart budget', /restarts=\d+\/3/.test(String(wedged.text)), String(wedged.text).slice(0, 220));
    await wedgeCtx.dispose();
  } finally {
    WorkerClient.prototype.start = originalStart;
  }
}

// ---- 0.12.0 G4: a queue timeout is engine_busy, not action_failed ----------------------------
// The FIFO behaviour is driven against a real slow worker in test/worker-smoke.mjs §9/§10; this
// arm pins the TOOL-LAYER mapping the same way the wedge arm above does for rc.1: "busy, retry"
// must not collapse into "broken, fear the engine". Simulated by rejecting request() with the
// refusal attached, which is exactly the shape lib/engine.js throws on its queue deadline.
{
  const { WorkerClient } = await import('../lib/engine.js');
  const originalRequest = WorkerClient.prototype.request;
  WorkerClient.prototype.request = function busy() {
    const err = new Error('engine worker is busy: this request waited 5001 ms behind an in-flight action (simulated) and was never sent');
    /** @type {any} */ (err).refusal = 'engine_busy';
    return Promise.reject(err);
  };
  try {
    const busyCtx = makeCtx();
    mod.apply(busyCtx, {});
    const busyTool = busyCtx.registered[0];
    const busyCall = await busyTool.execute({ action: 'click', hwnd: '1', x: 5, y: 5 });
    ok('a queue-timeout surfaces as engine_busy, not action_failed',
      busyCall.ok === false && busyCall.refusal === 'engine_busy', JSON.stringify(busyCall).slice(0, 200));
    ok('the busy text says the request was never sent', /never sent/.test(String(busyCall.text)), String(busyCall.text).slice(0, 220));
    await busyCtx.dispose();
  } finally {
    WorkerClient.prototype.request = originalRequest;
  }
}

// ---- 0.12.0 G4: the schema speaks what the code now returns ----------------------------------
// The three queue facts are rendered since rc.1; rc.3's promise is that the CONTRACT and the
// registered description say so too -- a field a caller can only discover by reading lib/ is the
// documentation drift this repo keeps gating against. Text-level assertions, matching the style
// of the rest of this file.
{
  const statusTool = contract.tools.find((t) => t.name === 'wpm_status');
  const desc = String(statusTool?.description ?? '');
  ok('the contract declares the queue facts status renders',
    desc.includes('workerBusy') && desc.includes('queueDepth') && desc.includes('lastActionAgeMs'),
    desc.slice(0, 200));
  // 0.38.0: the resident DESCRIPTION + section no longer name every refusal code. They keep the
  // queue fact and point at `action=reference`; the on-demand reference is what must speak the
  // lifecycle codes. This is the same claim one layer out, not a deleted vocabulary assertion.
  const hostPrompt = String(ctx.registered[0]?.description ?? '') + '\n'
    + composeSectionText(loadGuidanceParts(), { cuaPresent: 'false' });
  ok('the registered host text points at action=reference and keeps the queue fact',
    /action=reference/.test(hostPrompt) && /Calls queue/.test(hostPrompt), hostPrompt.slice(-220));
  const hostReference = await ctx.registered[0].execute({ action: 'reference' });
  const hostReferenceText = String(hostReference?.text ?? '');
  ok('the host action=reference result speaks both lifecycle codes',
    /engine_busy/.test(hostReferenceText) && /worker_wedged/.test(hostReferenceText),
    hostReferenceText.slice(0, 220));
  const engineBusyEntry = contract.refusals.find((r) => r.code === 'engine_busy');
  ok('engine_busy is a declared runtime code with host ownership stated',
    engineBusyEntry?.layer === 'runtime' && /lib\/engine\.js/.test(String(engineBusyEntry?.summary)),
    JSON.stringify(engineBusyEntry?.summary ?? '').slice(0, 160));
}

// ---- the effect dimension reaches the caller (R1) -------------------------------------------
// The engine has always computed `effect` (src/engine/engine.ps1); 0.1.2 dropped it on the floor, so
// `proof=pass` could not be told apart from "the message was delivered and the app ignored it".
// Asserted on the shipped projection with hand-authored engine results: no desktop involved, so this
// arm cannot pass by luck.
// 0.6.0 added the fourth value. It is listed here rather than inferred: this arm is what keeps
// lib/index.js's `effect` comment, README's table, types' WpmEffect, and the engine's own vocabulary in
// one sentence -- the README table and this list are the two copies, and a drift between them is exactly
// what scripts/check-refusals.mjs was written to prevent for refusal codes.
const EFFECTS = ['unverified', 'reported-by-send', 'reported-by-pattern', 'readback-verified'];
{
  const quietSamples = Array.from({ length: 12 }, (_, i) => ({
    ts: 1000 + i * 20, cx: 40, cy: 60, fg: '1', focus: '2', inputAgeMs: 5000 + i * 20,
  }));
  for (const effect of EFFECTS) {
    const projected = mod._internals.formatResult('click', {
      channel: 'msg', tier: 'quiet', focusTaken: 'false', effect,
      proofSamples: quietSamples, proofControl: quietSamples,
    });
    ok(`click result carries effect=${effect} in the text`, projected.text.includes(`effect=${effect}`),
      projected.text);
    ok(`  ... and structurally, with a legal value`, EFFECTS.includes(projected.effect), String(projected.effect));
  }
  // THE HOST NEVER UPGRADES. `readback-verified` is the engine's to grant; a projection that promoted
  // `reported-by-send` on its own would put the strongest claim in the product on the weakest evidence.
  const notUpgraded = mod._internals.formatResult('type', {
    channel: 'msg', tier: 'quiet', effect: 'reported-by-send', focusTaken: 'false',
    detail: 'msg=char|3 readback=abc readbackMismatch=true',
    proofSamples: quietSamples, proofControl: quietSamples,
  });
  ok('a mismatching readback is carried through, not rewritten',
    notUpgraded.effect === 'reported-by-send' && /readbackMismatch=true/.test(notUpgraded.text),
    `${notUpgraded.effect} :: ${notUpgraded.text}`);
  const verbatim = mod._internals.formatResult('type', {
    channel: 'msg', tier: 'quiet', effect: 'readback-verified', focusTaken: 'false',
    detail: 'msg=settext|5 readback=Readback-7 readbackLen=9',
    proofSamples: quietSamples, proofControl: quietSamples,
  });
  ok('and the upgrade survives the projection untouched', verbatim.effect === 'readback-verified',
    String(verbatim.effect));
  // An engine result that never set effect must not invent a nicer word for itself.
  const silent = mod._internals.formatResult('click', { channel: 'msg', tier: 'quiet' });
  ok('a result with no effect defaults to unverified', silent.effect === 'unverified', String(silent.effect));
  ok('  ... and a channel that reported nothing cannot read as proof=pass',
    silent.proof !== 'pass', String(silent.proof));
}

// ---- the settings gate is server-side ------------------------------------------------------
const offCtx = makeCtx();
mod.apply(offCtx, { enabled: false });
const offTool = offCtx.registered[0];
const offResult = await offTool.execute({ action: 'status' });
ok('disabled plugin refuses before reaching the engine', offResult.ok === false && offResult.refusal === 'paused', JSON.stringify(offResult).slice(0, 160));

// ---- R3 GATES: refused BEFORE the worker, and stripped rather than forwarded -----------------
// "The gate is checked" is indistinguishable from "the gate is checked after the expensive part" unless
// the worker traffic is counted, so the client's request method is wrapped for these arms only.
{
  const { WorkerClient } = await import('../lib/engine.js');
  const original = WorkerClient.prototype.request;
  const seen = [];
  WorkerClient.prototype.request = function patched(payload) {
    seen.push(payload);
    // A launch is NEVER forwarded to the real worker in this file. Recording the payload is the entire
    // assertion -- "the gate let it through, and this is what the request looked like" -- while calling
    // through would start a real process on whatever machine runs the suite. An authorised action that
    // spawns something has to be testable without spawning it: stub the effect, keep the observation.
    if (payload.action === 'launch') {
      return Promise.resolve({ ok: true, result: { ok: true, action: 'launch', refusal: '', pid: 424242,
        processName: 'stubbed', hwnd: '', detail: 'launched pid=424242 window-not-yet waitedMs=1',
        effect: 'unverified', latencyMs: 1 } });
    }
    return original.call(this, payload);
  };
  try {
    // 0.7.0 gives `policy` the FIRST word: a takeover request needs the ceiling to reach the takeover rung
    // as well as the takeoverAllowed switch. These arms therefore open the ceiling so that the code they
    // assert is really the gate they name -- otherwise every one of them would now report policy_denied
    // and the R3 assertions would be testing the wrong branch while still passing on a code match.
    const gated = makeCtx();
    mod.apply(gated, { policy: 'full' });
    const gatedTool = gated.registered[0];

    const noTakeover = await gatedTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true });
    ok('takeover with takeoverAllowed off is refused', noTakeover.ok === false && noTakeover.refusal === 'takeover_unavailable',
      JSON.stringify(noTakeover).slice(0, 200));
    ok('  ... and the refusal never reached the worker', seen.length === 0, JSON.stringify(seen));

    // With BOTH gates off the takeover gate is the one that speaks first: the caller asked for a tier that
    // is switched off, and naming that is more useful than describing a keyboard it never reached.
    const noInject = await gatedTool.execute({ action: 'type', hwnd: '1', text: 'x', takeover: true, keyInput: 'inject' });
    ok('injection inside a switched-off takeover tier is refused at the takeover gate',
      noInject.ok === false && noInject.refusal === 'takeover_unavailable',
      JSON.stringify(noInject).slice(0, 200));
    ok('  ... and that refusal never reached the worker either', seen.length === 0, JSON.stringify(seen));

    // ---- 0.7.0: the ceiling is checked BEFORE the per-tier gates -------------------------------
    // Order is the safety design, and the way to prove an order is to make the two gates disagree about
    // which one spoke. Here takeoverAllowed is OFF and policy is left at its `balanced` default: the
    // answer must be policy_denied, because the ceiling is consulted first and a refusal that named the
    // settings in the wrong order would teach callers to raise the wrong knob.
    const ceilingFirst = makeCtx();
    mod.apply(ceilingFirst, { policy: 'balanced' });  // balanced ceiling pinned here: the DEFAULT is now full
    const cfTool = ceilingFirst.registered[0];
    const capped = await cfTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true });
    ok('a takeover request under the default balanced ceiling is policy_denied, not takeover_unavailable',
      capped.ok === false && capped.refusal === 'policy_denied', JSON.stringify(capped).slice(0, 240));
    ok('  ... and the refusal names both the level needed and the ceiling in force',
      /needs L1 system input/.test(capped.text) && /allows at most L2 foreground focus/.test(capped.text), capped.text);
    ok('  ... with zero worker requests', seen.length === 0, JSON.stringify(seen));

    // The same action with the ceiling raised is then refused by the OLD gate -- which is what proves the
    // two keys are independent rather than one gate wearing two names.
    const ceilingRaised = makeCtx();
    mod.apply(ceilingRaised, { policy: 'full' });
    const crTool = ceilingRaised.registered[0];
    const stillGated = await crTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true });
    ok('raising policy alone does not open takeover (takeoverAllowed is still required)',
      stillGated.ok === false && stillGated.refusal === 'takeover_unavailable', JSON.stringify(stillGated).slice(0, 200));

    // ---- 0.7.0 launch: two switches, both pre-worker, and a READ that stays allowed -------------
    const launchOff = makeCtx();
    mod.apply(launchOff, { policy: 'full', appLaunchAllowed: false, appLaunchAllow: ['notepad'] });
    const loTool = launchOff.registered[0];
    const launchDenied = await loTool.execute({ action: 'launch', target: 'notepad' });
    ok('launch with appLaunchAllowed off is refused with its own code',
      launchDenied.ok === false && launchDenied.refusal === 'app_launch_denied', JSON.stringify(launchDenied).slice(0, 220));
    ok('  ... and the refusal makes clear nothing was started', /no worker request|nothing/i.test(launchDenied.text), launchDenied.text);
    const notListed = await loTool.execute({ action: 'launch', target: 'calc' });
    ok('the gate being ON is not enough: the name must be on the list',
      notListed.refusal === 'app_launch_denied', JSON.stringify(notListed).slice(0, 220));

    const launchOn = makeCtx();
    mod.apply(launchOn, { policy: 'full', appLaunchAllowed: true, appLaunchAllow: ['notepad'] });
    const lnTool = launchOn.registered[0];
    const beforeLaunch = seen.length;
    const listed = await lnTool.execute({ action: 'launch', target: 'NOTEPAD' });
    ok('an exact, case-folded whitelist hit is forwarded to the worker',
      seen.length === beforeLaunch + 1 && seen[seen.length - 1].action === 'launch', JSON.stringify(seen.slice(-1)));
    ok('  ... and the request carries the gate state so the engine can re-check it',
      seen[seen.length - 1].launchAllowed === true && Array.isArray(seen[seen.length - 1].allowList),
      JSON.stringify(seen[seen.length - 1]));
    void listed;

    const launchCapped = makeCtx();
    mod.apply(launchCapped, { policy: 'balanced', appLaunchAllowed: true, appLaunchAllow: ['notepad'] });
    const lcTool = launchCapped.registered[0];
    const launchCapped2 = await lcTool.execute({ action: 'launch', target: 'notepad' });
    ok('launch needs the FULL ceiling even with both launch switches on',
      launchCapped2.refusal === 'policy_denied', JSON.stringify(launchCapped2).slice(0, 220));

    // `policy:'readonly'` must not become "nothing works": the reads stay open, and the loudest write is
    // the one that is refused. A ceiling that over-refuses would be tuned away by the first user hit.
    const readOnlyPolicy = makeCtx();
    mod.apply(readOnlyPolicy, { policy: 'readonly' });
    const roTool = readOnlyPolicy.registered[0];
    const readStill = await roTool.execute({ action: 'windows' });
    ok('policy:readonly still serves the read actions', readStill.refusal !== 'policy_denied',
      JSON.stringify(readStill).slice(0, 160));
    const writeStopped = await roTool.execute({ action: 'click', hwnd: '1', x: 5, y: 5 });
    ok('policy:readonly refuses a message-door click', writeStopped.refusal === 'policy_denied',
      JSON.stringify(writeStopped).slice(0, 200));

    // The K5 independence arm: injection open, takeover closed. Injection must stay impossible, because
    // SendInput writes to the foreground and the takeover tier is what makes that a declared action.
    const openInject = makeCtx();
    mod.apply(openInject, { keyInjectAllowed: true, policy: 'full' });
    const openTool = openInject.registered[0];
    const beforeInject = seen.length;
    const injectNoTakeover = await openTool.execute({ action: 'type', hwnd: '1', text: 'x', keyInput: 'inject' });
    ok('keyInjectAllowed alone does not enable injection (it needs the takeover tier)',
      injectNoTakeover.ok === false && injectNoTakeover.refusal === 'keyinject_unavailable',
      JSON.stringify(injectNoTakeover).slice(0, 200));
    // Counted as a DELTA, not against zero: by this point the block has legitimately forwarded other
    // requests, and "no NEW request" is the property the gate claims. An absolute `=== 0` here passes only
    // because of the order of the arms above it, and goes false the moment a forwarding arm is inserted
    // earlier -- which is a test that measures its own position in the file.
    ok('  ... with no new worker request', seen.length === beforeInject, `${beforeInject} -> ${seen.length}`);

    // The other direction: takeover open, injection closed. Same code, and still no request.
    const noKeyGate = makeCtx();
    mod.apply(noKeyGate, { takeoverAllowed: true, keyInjectAllowed: false, policy: 'full' });
    const noKeyTool = noKeyGate.registered[0];
    const beforeKeyGate = seen.length;
    const injectDenied = await noKeyTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true, keyInput: 'inject' });
    ok('an unauthorised keyInput is refused even when takeover is allowed',
      injectDenied.ok === false && injectDenied.refusal === 'keyinject_unavailable',
      JSON.stringify(injectDenied).slice(0, 200));
    ok('  ... and it costs no new worker request', seen.length === beforeKeyGate, `${beforeKeyGate} -> ${seen.length}`);

    // An AUTHORISED request is forwarded, with the per-call ceiling, and carries no keyInput at all when
    // the caller did not ask for injection.
    // requireSystemInputApproval is off HERE because this arm is about the FORWARDED PAYLOAD, not about
    // consent: with the default requirement on and no approval seam, the one-time gate would answer
    // approval_unavailable first and nothing would be forwarded to inspect. The consent behaviour has its
    // own arms above.
    const allowed = makeCtx();
    mod.apply(allowed, { takeoverAllowed: true, policy: 'full', requireSystemInputApproval: false });
    const allowedTool = allowed.registered[0];
    await allowedTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true });
    const forwarded = seen.find((p) => p.action === 'click' && p.takeover === true);
    ok('an authorised takeover reaches the worker with takeover:true', !!forwarded && forwarded.takeover === true,
      JSON.stringify(forwarded));
    ok('  ... with a numeric per-call ceiling', !!forwarded && typeof forwarded.takeoverMaxMs === 'number',
      JSON.stringify(forwarded));
    ok('  ... and no keyInput field when none was asked for', !!forwarded && !('keyInput' in forwarded),
      JSON.stringify(forwarded));
    ok('  ... and the ceiling travels with it so the engine can rank the call the same way',
      !!forwarded && forwarded.policy === 'full' && forwarded.requiredLevel === 1, JSON.stringify(forwarded));

    await gated.dispose();
    await ceilingFirst.dispose();
    await ceilingRaised.dispose();
    await launchOff.dispose();
    await launchOn.dispose();
    await launchCapped.dispose();
    await readOnlyPolicy.dispose();
    await openInject.dispose();
    await noKeyGate.dispose();
    await allowed.dispose();
  } finally {
    WorkerClient.prototype.request = original;
  }
}

// ---- 0.11.0 G7: the audit can carry a host event -------------------------------------------
// The timeout kill records itself as event=worker_killed. The shape is what a 3 a.m. reader
// filters on, so the field must arrive on the line without disturbing the decision/code
// contract -- asserted at unit level (auditLine is pure), wired end-to-end by the worker-smoke spy.
{
  const { auditLine } = await import('../lib/audit.js');
  const line = JSON.parse(auditLine({
    action: 'screenshot', decision: 'allow', code: 'worker_killed', event: 'worker_killed',
    detail: 'pid=4242 killed after 700ms without an answer; restarts=1/3',
  }));
  ok('audit lines can carry an event field', line.event === 'worker_killed', JSON.stringify(line).slice(0, 160));
  ok('  ... without breaking the decision/code contract',
    line.decision === 'allow' && line.code === 'worker_killed', JSON.stringify(line).slice(0, 160));
  const plain = JSON.parse(auditLine({ action: 'click', decision: 'deny', code: 'no_hwnd' }));
  ok('an ordinary decision line still carries no event field', !('event' in plain), JSON.stringify(Object.keys(plain)));
}

// ---- 0.19.0 native screenshot -> host attachment store ---------------------------------------
// The claim under test is narrow and checkable without a cooperating DSH host: a successful screenshot
// is handed to ctx.get('attachments').saveImage and, only when the host provides it AND accepts the
// bytes, gains an imageRef that render turns into an image block. Every absent/rejecting/old case must
// leave the result exactly the text-and-numbers it already was -- a degrade, never a throw, never a
// lost number. These are stubs on purpose (the profile here has no attachment store to talk to).
{
  const { attachScreenshotImage } = mod._internals;
  const { writeFileSync, unlinkSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: pjoin } = await import('node:path');
  const png = pjoin(tmpdir(), `wpm-attach-test-${Date.now()}.png`);
  // A handful of bytes is enough: the stub store does not decode, and the real host's saveImage does
  // the limit check -- what this test owns is the WIRING, not the validation.
  writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]));
  const shotRes = () => ({ action: 'screenshot', ok: true, text: 'screenshot ok: 8x8 px', file: png, screenRect: { left: 0, top: 0, right: 8, bottom: 8 }, scale: 1 });

  // A) host provides a working store -> imageRef set, and saveImage saw a Uint8Array + image/png.
  let saw = null;
  const goodCtx = { get: (n) => n === 'attachments' ? {
    saveImage: async ({ data, mediaType }) => { saw = { ctor: data.constructor.name, bytes: data.byteLength, mediaType }; return { attachmentId: 'att-9', mediaType: 'image/png', bytes: data.byteLength, width: 8, height: 8 }; },
  } : undefined };
  const a = await attachScreenshotImage(goodCtx, shotRes());
  ok('0.19.0: a screenshot attaches an imageRef when the host store accepts the bytes', a.imageRef?.attachmentId === 'att-9', JSON.stringify(a.imageRef ?? null));
  ok('  ... passing the encoded bytes as a Uint8Array with the declared png media type',
    saw?.ctor === 'Uint8Array' && saw?.bytes === 12 && saw?.mediaType === 'image/png', JSON.stringify(saw));

  // B) host without the service (ctx.get returns undefined) -> unchanged, no throw.
  const b = await attachScreenshotImage({ get: () => undefined }, shotRes());
  ok('a host without an attachments store keeps the result text-only (no imageRef, no throw)', b.imageRef === undefined && b.text.includes('screenshot ok'));

  // C) non-DSH ctx with no get (the MCP fake ctx, and this file's makeCtx) -> unchanged.
  const c = await attachScreenshotImage({}, shotRes());
  ok('a ctx without service lookup leaves the result untouched (MCP/older forms unaffected)', c.imageRef === undefined);

  // D) store rejects (over the deployment's own imageLimits, undecodable, storage down) -> degrade.
  const d = await attachScreenshotImage({ get: () => ({ saveImage: async () => { throw new Error('UNSUPPORTED_IMAGE_TYPE'); } }) }, shotRes());
  ok('a rejected byte degrades to text-only rather than failing the whole call', d.imageRef === undefined && d.ok === true);

  // E) a non-screenshot success never reaches the store even when one exists.
  let storeHit = false;
  const e = await attachScreenshotImage({ get: (n) => n === 'attachments' ? { saveImage: async () => { storeHit = true; return { attachmentId: 'x' }; } } : undefined },
    { action: 'status', ok: true, text: 'status ok' });
  ok('a non-screenshot result never consults the attachment store', !storeHit && e.imageRef === undefined);

  // F) render is pure and reflects the two states.
  const render = tool.output?.render ?? tool.render;
  const withImg = render({}, { text: 'shot', imageRef: { attachmentId: 'att-9' } });
  ok('render projects a text block AND an image block when an imageRef is present',
    withImg.length === 2 && withImg[1].type === 'image' && withImg[1].attachment?.attachmentId === 'att-9', JSON.stringify(withImg.map((b2) => b2.type)));
  const noImg = render({}, { text: 'shot' });
  ok('render is text-only when there is no imageRef (older hosts, non-screenshots)',
    noImg.length === 1 && noImg[0].type === 'text', JSON.stringify(noImg));

  unlinkSync(png);
}

// ---- 0.23.0 status says BOTH helper facts, and they are different facts --------------------------
// `elevationHelper: true` is a permission the owner granted; a High-IL process answering the pipe is a
// state that only exists after a UAC consent. The settings form can only ever show the first, so `status`
// is the surface that must not collapse them: a caller reading "on" and concluding "elevated writes will
// work" is exactly the misreading this feature has to prevent. Here there is no consented helper, so the
// honest answer is on/off -- and that answer must be in the TEXT, not only in a field nobody renders.
{
  const off = await tool.execute({ action: 'status' });
  ok('status states the switch is off by default', /elevationHelper=off/.test(off.text), String(off.text).split('\n').slice(-2).join(' | '));
  ok('an off switch does not also claim an online helper', !/elevHelperOnline=true/.test(off.text));

  const elCtx = makeCtx();
  mod.apply(elCtx, { enabled: true, elevationHelper: true });
  const elTool = elCtx.registered[0];
  const on = await elTool.execute({ action: 'status' });
  ok('status states the switch is on when the owner turned it on', /elevationHelper=on/.test(on.text));
  ok('  ... and the helper is offline until one is consented', /elevHelperOnline=false/.test(on.text),
    String(on.text).split('\n').filter((l) => l.includes('elev')).join(' | '));
  ok('  ... and it names the audit file it would write', /elevAuditLog=.*elevation-audit\.log/.test(on.text));
  await elCtx.dispose();
}

// ================================================================================================
// 0.25.0 -- the level ladder's HOST half: subagent fence, one-time approval, mouse gate, sequence.
// ================================================================================================
// These arms exist because every one of them is a permission that lives ONLY in the host: the engine
// never sees an agent, cannot ask a human, and cannot read settings. A gate with no assertion is a gate
// that can be deleted by the next refactor without anything turning red.
{
  const { _resetApprovalLatch } = await import('../lib/approval.js');
  // This block counts worker traffic on its own: the earlier wrapper is scoped to its own block, and a
  // shared counter across blocks would make "nothing reached the worker" depend on assertion order.
  const { WorkerClient } = await import('../lib/engine.js');
  const prevRequest = WorkerClient.prototype.request;
  const seen = [];
  WorkerClient.prototype.request = function patched(payload) {
    seen.push(payload);
    return Promise.resolve({ ok: true, result: { ok: true, action: payload.action, refusal: '', channel: 'message',
      tier: 'quiet', level: 4, door: 'message', effect: 'reported-by-send', latencyMs: 1, detail: 'stubbed' } });
  };

  // ---- the subagent fence. L1 is refused inside ANY delegated subagent, whatever the settings say:
  // the owner consented to a visible action by the main agent, not to a descendant it spawned.
  {
    const subCtx = makeCtx();
    mod.apply(subCtx, { policy: 'full', takeoverAllowed: true, requireSystemInputApproval: false });
    const subTool = subCtx.registered[0];
    const before = seen.length;
    const fenced = await subTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true }, { agent: { delegationDepth: 1 } });
    ok('a subagent cannot reach L1 (subagent_denied), whatever the settings say',
      fenced.ok === false && fenced.refusal === 'subagent_denied', JSON.stringify(fenced).slice(0, 240));
    ok('  ... and the fence costs no worker request', seen.length === before, 'requests ' + before + '->' + seen.length);
    ok('  ... and the result names the scope it was judged in', /agentScope=subagent/.test(fenced.text), fenced.text);
    const l4 = await subTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10 }, { agent: { delegationDepth: 1 } });
    ok('  ... while a silent level still works inside a subagent', l4.refusal !== 'subagent_denied', JSON.stringify(l4).slice(0, 200));
    await subCtx.dispose();
  }

  // ---- the one-time approval, in its three states. The seam is the host's; the latch is ours.
  {
    _resetApprovalLatch();
    let asked = 0;
    let answer = 'allowed-once';
    const seam = { request: async () => { asked += 1; return answer; } };
    const apCtx = makeCtx({ approval: seam });
    mod.apply(apCtx, { policy: 'full', takeoverAllowed: true });
    const apTool = apCtx.registered[0];
    const first = await apTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true });
    ok('an approved L1 call runs', first.refusal !== 'approval_unavailable' && first.refusal !== 'approval_denied', JSON.stringify(first).slice(0, 200));
    ok('  ... after exactly one approval question', asked === 1, 'asked=' + asked);
    const second = await apTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true });
    ok('  ... and the grant is latched: the second L1 call does not ask again', asked === 1, 'asked=' + asked);
    ok('  ... and the second call is not refused for it', second.refusal !== 'approval_denied', JSON.stringify(second).slice(0, 160));

    // A DENIAL is latched too, and S3 says it must not be re-asked: asking someone who already said no
    // is a second disturbance dressed as a question.
    _resetApprovalLatch();
    asked = 0;
    answer = 'rejected';
    const denied = await apTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true });
    ok('a declined approval is approval_denied', denied.refusal === 'approval_denied', JSON.stringify(denied).slice(0, 200));
    const deniedAgain = await apTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true });
    ok('  ... and the denial is latched: the next L1 call is refused WITHOUT asking again',
      deniedAgain.refusal === 'approval_denied' && asked === 1, 'asked=' + asked + ' refusal=' + deniedAgain.refusal);

    // A WITHDRAWN prompt is not a decision: cancelled must fail closed but NOT latch, so a human who
    // comes back can be asked.
    _resetApprovalLatch();
    asked = 0;
    answer = 'cancelled';
    const cancelled = await apTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true });
    ok('a cancelled approval fails closed as approval_unavailable', cancelled.refusal === 'approval_unavailable', JSON.stringify(cancelled).slice(0, 200));
    answer = 'allowed-once';
    const afterCancel = await apTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true });
    ok('  ... but it did NOT latch a denial: the next call asks again and can be granted',
      afterCancel.refusal !== 'approval_denied' && asked === 2, 'asked=' + asked + ' refusal=' + afterCancel.refusal);
    _resetApprovalLatch();
    await apCtx.dispose();
  }

  // ---- no seam + the default requirement = approval_unavailable, never a silent grant.
  {
    _resetApprovalLatch();
    const noSeam = makeCtx();
    mod.apply(noSeam, { policy: 'full', takeoverAllowed: true });
    const nsTool = noSeam.registered[0];
    const before = seen.length;
    const noSeamRes = await nsTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true });
    ok('with no approval seam and the requirement on, L1 is approval_unavailable',
      noSeamRes.refusal === 'approval_unavailable', JSON.stringify(noSeamRes).slice(0, 200));
    ok('  ... and it costs no worker request', seen.length === before);
    // The documented way to run unattended: turn the requirement off. The call then runs, and the audit
    // line records that nobody approved it.
    const off = makeCtx();
    mod.apply(off, { policy: 'full', takeoverAllowed: true, requireSystemInputApproval: false });
    const offTool = off.registered[0];
    const unattended = await offTool.execute({ action: 'click', hwnd: '1', x: 10, y: 10, takeover: true });
    ok('turning the requirement off lets the call run (the documented unattended mode)',
      unattended.refusal !== 'approval_unavailable', JSON.stringify(unattended).slice(0, 200));
    await noSeam.dispose();
    await off.dispose();
  }

  // ---- the mouse gate: three conditions, none implied by another, and no silent downgrade.
  {
    _resetApprovalLatch();
    const mCtx = makeCtx();
    mod.apply(mCtx, { policy: 'full', takeoverAllowed: true, requireSystemInputApproval: false });
    const mTool = mCtx.registered[0];
    const before = seen.length;
    const noSwitch = await mTool.execute({ action: 'mouse', hwnd: '1', x: 10, y: 10, takeover: true });
    ok('mouse with mouseInjectAllowed off is mouse_inject_unavailable',
      noSwitch.refusal === 'mouse_inject_unavailable', JSON.stringify(noSwitch).slice(0, 240));
    ok('  ... and it is refused rather than served by a message-door click', seen.length === before && /rather than served by a window-message click/.test(noSwitch.text), noSwitch.text.slice(0, 200));
    await mCtx.dispose();
  }

  // ---- sequence: judged by its loudest STEP, and refused as a whole before anything runs.
  {
    const seqCtx = makeCtx();
    mod.apply(seqCtx, { policy: 'balanced' });
    const sTool = seqCtx.registered[0];
    const before = seen.length;
    const loud = await sTool.execute({ action: 'sequence', steps: [{ action: 'click', hwnd: '1', x: 10, y: 10 }, { action: 'key', hwnd: '1', key: 'enter' }] });
    ok('a sequence containing an L1 step is refused whole at a balanced ceiling',
      loud.ok === false && loud.refusal === 'policy_denied', JSON.stringify(loud).slice(0, 240));
    ok('  ... and NOT ONE step ran', seen.length === before, 'requests ' + before + '->' + seen.length);
    const empty = await sTool.execute({ action: 'sequence', steps: [] });
    ok('an empty steps array is invalid_argument, not a silent success', empty.refusal === 'invalid_argument', JSON.stringify(empty).slice(0, 200));
    const nested = await sTool.execute({ action: 'sequence', steps: [{ action: 'sequence', steps: [] }] });
    ok('a nested sequence is refused (no unbounded batches)', nested.refusal === 'invalid_argument', JSON.stringify(nested).slice(0, 200));
    const quiet = await sTool.execute({ action: 'sequence', steps: [{ action: 'click', hwnd: '1', x: 10, y: 10 }] });
    ok('an all-silent sequence is allowed at a balanced ceiling', quiet.refusal !== 'policy_denied', JSON.stringify(quiet).slice(0, 200));
    // ---- 0.39.0 dry run: the per-step policy verdict, with zero worker traffic.
    const beforeDry = seen.length;
    const dry = await sTool.execute({ action: 'sequence', dryRun: true,
      steps: [{ action: 'click', hwnd: '1', x: 10, y: 10 }, { action: 'key', hwnd: '1', key: 'enter' }] });
    ok('a dry run succeeds without dispatching', dry.ok === true && dry.dryRun === true, JSON.stringify(dry).slice(0, 240));
    ok('  ... and it costs no worker request', seen.length === beforeDry, 'requests ' + beforeDry + '->' + seen.length);
    ok('  ... and it names the first step the ceiling would refuse',
      dry.wouldRefuseAt === 1 && dry.wouldRefuseCode === 'policy_denied'
      && dry.steps?.[0]?.allowed === true && dry.steps?.[1]?.allowed === false, JSON.stringify(dry.steps));
    const dryQuiet = await sTool.execute({ action: 'sequence', dryRun: true, steps: [{ action: 'click', hwnd: '1', x: 10, y: 10 }] });
    ok('  ... and an all-silent dry run names no refusal', dryQuiet.wouldRefuseAt === null && dryQuiet.wouldRefuseCode === '',
      JSON.stringify(dryQuiet));
    ok('  ... and the text says reachability was not resolved', /Reachability .* NOT resolved/.test(dry.text), dry.text.slice(0, 200));
    await seqCtx.dispose();
  }

  // ---- per-application consent. `off` by default (shipped behaviour preserved); `allowlist` filters
  // WRITES only, and an unidentifiable target is refused rather than assumed allowed.
  {
    const cCtx = makeCtx();
    mod.apply(cCtx, { appConsentMode: 'allowlist', appConsentAllow: ['notepad.exe'] });
    const cTool = cCtx.registered[0];
    const read = await cTool.execute({ action: 'snapshot', hwnd: '1' });
    ok('reads are never filtered by the app allowlist', read.refusal !== 'app_consent_denied', JSON.stringify(read).slice(0, 200));
    await cCtx.dispose();
  }
  WorkerClient.prototype.request = prevRequest;
}
// ---- 0.29.0: the HUD's language is resolved ONCE, in this half, and travels with the request ------
// "Pinning a language makes the HUD English" is a claim about three hops: the setting, the resolution,
// and the request the engine actually receives. The first two are cheap to assert and easy to get right
// while the third is empty -- a resolved language that never rides the payload looks exactly like a
// working setting until someone reads a HUD in the wrong language. So this arm reads the PAYLOAD, with
// the same stubbed request method the gate arms above use (no process is started, no desktop is touched).
{
  const { WorkerClient } = await import('../lib/engine.js');
  const prev = WorkerClient.prototype.request;
  const seen = [];
  WorkerClient.prototype.request = function patched(payload) {
    seen.push(payload);
    return Promise.resolve({ ok: false, refusal: 'no_hwnd', action: 'click', hwnd: '1',
      detail: 'stubbed: this arm reads the request, not the desktop', latencyMs: 1 });
  };
  try {
    // (a) an explicit tag is passed through UNTOUCHED, including a regional one: the engine owns the
    // table list and reports what it used, so clamping here would report a language nobody chose.
    const enCtx = makeCtx();
    mod.apply(enCtx, { policy: 'full', takeoverAllowed: true, requireSystemInputApproval: false, hudLanguage: 'en-US' });
    const enTool = enCtx.registered[0];
    await enTool.execute({ action: 'click', hwnd: '1', x: 5, y: 5, takeover: true });
    const enReq = seen[seen.length - 1];
    ok('a pinned hudLanguage reaches the worker request verbatim',
      enReq && enReq.hudLanguage === 'en-US', JSON.stringify(enReq && enReq.hudLanguage));
    ok('  ... and it rides the SAME request as the takeover flag it belongs to',
      enReq && enReq.takeover === true && typeof enReq.hudLanguage === 'string', JSON.stringify(enReq).slice(0, 200));

    // (b) `auto` is resolved HERE, from the process locale, and the result is a primary subtag -- the
    // engine ships ten tables keyed that way. Asserted against the exported resolver rather than a
    // hardcoded 'en' or 'zh': the machine running the suite decides, and the assertion is the CONTRACT.
    const autoCtx = makeCtx();
    mod.apply(autoCtx, { policy: 'full', takeoverAllowed: true, requireSystemInputApproval: false, hudLanguage: 'auto' });
    const autoTool = autoCtx.registered[0];
    await autoTool.execute({ action: 'click', hwnd: '1', x: 5, y: 5, takeover: true });
    const autoReq = seen[seen.length - 1];
    ok('auto resolves to the same primary subtag the exported resolver returns',
      autoReq && autoReq.hudLanguage === mod.resolveHudLocale('auto'),
      `request=${autoReq && autoReq.hudLanguage} resolver=${mod.resolveHudLocale('auto')}`);
    ok('  ... and the resolution is a bare primary tag, not a regional one',
      !!autoReq && /^[a-z]{2,3}$/.test(String(autoReq.hudLanguage)), String(autoReq && autoReq.hudLanguage));

    // (c) the resolver's own contract, including the shapes a settings form actually produces.
    ok('the resolver keeps an explicit regional tag as given', mod.resolveHudLocale('pt-BR') === 'pt-BR');
    ok('the resolver treats an empty/absent setting as auto rather than as a language',
      mod.resolveHudLocale('') === mod.resolveHudLocale('auto') && mod.resolveHudLocale(undefined) === mod.resolveHudLocale('auto'));
    ok('the resolver never returns an empty string', mod.resolveHudLocale('   ') !== '');
    // The MCP half and this one must agree: the wrapper inherits apply() and adds no locale policy.
    const mcpSrc = readFileSync(new URL('../lib/mcp-server.mjs', import.meta.url), 'utf8');
    ok('the MCP transport defines no locale resolution of its own',
      !/resolveHudLocale\s*\(/.test(mcpSrc.replace(/^\s*\*.*$/gm, '')) && /WPM_HUD_LANGUAGE/.test(mcpSrc));

    await enCtx.dispose();
    await autoCtx.dispose();
  } finally {
    WorkerClient.prototype.request = prev;
  }
}

// ---- 0.30.0: the turn object -- same turn counts up, a new turn starts at one --------------------
// The number the progress overlay will draw, asserted where it can be wrong without a window: with the
// same stubbed request method the gate arms use, so the payload is readable and no process is started.
{
  const { WorkerClient } = await import('../lib/engine.js');
  const prev = WorkerClient.prototype.request;
  const seen = [];
  WorkerClient.prototype.request = function patched(payload) {
    seen.push(payload);
    return Promise.resolve({ ok: true, action: payload.action, refusal: '', effect: 'readback-verified', latencyMs: 1 });
  };
  try {
    const tCtx = makeCtx();
    mod.apply(tCtx, { policy: 'full', requireSystemInputApproval: false });
    const tTool = tCtx.registered[0];
    const agent = { id: 'session-turn' };
    const step1 = { agent, rootCallId: 'root-a', callId: 'c1' };
    const step2 = { agent, rootCallId: 'root-a', callId: 'c2' };
    const step3 = { agent, rootCallId: 'root-b', callId: 'c3' };

    await tTool.execute({ action: 'windows' }, step1);
    ok('the first call of a turn carries turnKey and turnStep=1',
      seen[seen.length - 1].turnKey === 'session-turn#root-a' && seen[seen.length - 1].turnStep === 1,
      JSON.stringify(seen[seen.length - 1]).slice(0, 160));
    await tTool.execute({ action: 'status' }, step2);
    ok('a second call in the same turn increments the step on the SAME key',
      seen[seen.length - 1].turnKey === 'session-turn#root-a' && seen[seen.length - 1].turnStep === 2,
      JSON.stringify(seen[seen.length - 1]).slice(0, 160));
    await tTool.execute({ action: 'windows' }, step3);
    ok('a new turn starts at step 1 under a key of its own',
      seen[seen.length - 1].turnKey === 'session-turn#root-b' && seen[seen.length - 1].turnStep === 1,
      JSON.stringify(seen[seen.length - 1]).slice(0, 160));

    // The MCP projection has no exec at all. Its payload must be byte-identical to 0.29.x -- asserted on
    // the KEY SET, so a future field cannot quietly appear on that path.
    const before = seen.length;
    await tTool.execute({ action: 'windows' }, undefined);
    const noExec = seen[seen.length - 1];
    ok('a call with no exec context adds no turn fields at all',
      seen.length === before + 1 && !('turnKey' in noExec) && !('turnStep' in noExec),
      JSON.stringify(Object.keys(noExec)).slice(0, 200));

    // A REFUSED call still counts as a step: it happened, and a "step N" that skips refusals would show
    // a smaller number than the number of actions the caller took.
    const beforeRefused = seen.length;
    const refused = await tTool.execute({ action: 'click', hwnd: '1', x: 1, y: 1, takeover: true }, { agent, rootCallId: 'root-c' });
    ok('a refused call opens its turn and is counted', refused.ok === false && seen.length === beforeRefused,
      JSON.stringify(refused).slice(0, 160));

    // The pixel promise of this rc: the turn fields are the ONLY change to the request. Asserted as the
    // exact key set so that a future field has to be added here on purpose.
    await tTool.execute({ action: 'screenshot', hwnd: '1' }, { agent, rootCallId: 'root-d' });
    const shotKeys = Object.keys(seen[seen.length - 1]).sort().join(',');
    // A READ carries no authorization fields (they are attached to the door actions only), so the
    // expected set is the screenshot payload plus the three turn fields -- nothing else may appear.
    ok('a screenshot request differs from 0.29.0 only by the turn fields',
      shotKeys === 'action,fullScreen,hwnd,maxWidth,shotsKeep,turnKey,turnStartedAt,turnStep',
      shotKeys);
    await tCtx.dispose();
  } finally {
    WorkerClient.prototype.request = prev;
  }
}

// ---- the worker lifetime is owned -----------------------------------------------------------
await ctx.dispose();
await offCtx.dispose();
ok('dispose does not throw', true);

console.log(`\nplugin-test: ${pass} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(`failed: ${failures.join(', ')}`);
  process.exit(1);
}
