// test/handoff-test.mjs -- the person's lease (0.33.0, task_37/38/40), end to end.
//
// The three things this file exists for, in the order they cost most when wrong:
//   * WHO IS DRIVING: hold -> owner=human and handoffActive=true; release -> back to the agent. A lease
//     that says the wrong owner is a permission claim, and the whole desktop gate reads it.
//   * TTL IS ENFORCED WITHOUT A TIMER: hold with a 1000 ms ttl, wait past it, and the next read answers
//     owner=agent AND flags `autoReleased` -- the transition is reported, never silent.
//   * THE OWNERSHIP FACE RIDES ON EVERY WORKER RESULT (task_40): a plain `status` call carries owner +
//     lastHumanAt + lastAgentAt, and its own fields (foreground, paused, ...) are untouched.
//
// It runs the real host half against the real worker, both shipped files -- not copies.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const contract = JSON.parse(readFileSync(new URL('../src/schema/tools.json', import.meta.url), 'utf8'));

let pass = 0;
const failures = [];
function ok(name, condition, detail = '') {
  if (condition) { pass += 1; console.log(`  PASS  ${name}`); }
  else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` :: ${detail}` : ''}`); }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A private data dir per run: the lease is a FILE, and a test that inherits a developer's held lease
// would pass or fail depending on what they were doing five minutes ago.
const STATE_DIR = join(tmpdir(), `wpm-handoff-test-${Date.now()}`);
process.env.LOCALAPPDATA = STATE_DIR;

const schemaEntry = contract.tools.find((t) => t.action === 'handoff');
ok('the contract declares the handoff action', Boolean(schemaEntry), String(schemaEntry?.name));
ok('its op is a closed set hold|release|status',
  JSON.stringify(schemaEntry?.inputSchema?.properties?.op?.enum) === JSON.stringify(['hold', 'release', 'status']),
  JSON.stringify(schemaEntry?.inputSchema?.properties?.op?.enum));
ok('its ttl is bounded by the contract',
  schemaEntry?.inputSchema?.properties?.ttlMs?.minimum === 1000 && schemaEntry?.inputSchema?.properties?.ttlMs?.maximum === 3600000);
ok('hold/release are graded as writes and status as a read',
  schemaEntry?.levelFor?.hold === 2 && schemaEntry?.levelFor?.release === 2 && schemaEntry?.levelFor?.status === 4,
  JSON.stringify(schemaEntry?.levelFor));

// ---- the human-control HUD phase (task_39), asserted as TEXT -----------------------------------
// The live arms need a desktop (test/handoff-hud-test.ps1 behind WPM_GATE_DESKTOP=1), so the SHAPE is
// pinned here where every `npm test` runs. Each assertion fails when the feature is reverted:
//   * drop 'handoff' from the phase set and Set-WpmHudPhase refuses the phase the host script asks for;
//   * drop the routing and the chord keeps aborting an action that does not exist in this phase;
//   * drop the words and the phase renders its key names on screen (the obvious-wrong failure).
{
  const hud = readFileSync(new URL('../src/engine/hud.ps1', import.meta.url), 'utf8');
  const win = readFileSync(new URL('../src/engine/win.ps1', import.meta.url), 'utf8');
  const strings = readFileSync(new URL('../src/engine/strings.ps1', import.meta.url), 'utf8');
  const hostScript = readFileSync(new URL('../src/engine/handoff-hud.ps1', import.meta.url), 'utf8');

  ok('the phase set accepts the human-control phase', /ValidateSet\('arming', 'active', 'settle', 'handoff', 'done'\)/.test(hud));
  ok('the pump renders that phase as its own branch', /elseif \(\$phase -eq 'handoff'\)/.test(hud));
  ok('the window can be CREATED in it (resident start, not a repaint later)', /\[string\]\$StartPhase = 'arming'/.test(hud) && /\[ValidateSet\('arming', 'handoff'\)\]/.test(hud));
  ok('the chord routes by phase: release here, abort elsewhere',
    /HudPhase -eq 'handoff'\) \{ \[WpmCtl\]::HudReleaseReq = \[WpmCtl\]::HudReleaseReq \+ 1 \}/.test(hud) &&
    (hud.match(/HudReleaseReq = \[WpmCtl\]::HudReleaseReq \+ 1/g) || []).length === 2,
    'one routing site for the chord, one for the button');
  ok('the button routes the same way', /btn\.Add_Click\(\{\s*\n\s*if \(\[string\]\[WpmCtl\]::HudPhase -eq 'handoff'\)/.test(hud));
  ok('the request channel exists on the control type', /public static volatile int HudReleaseReq = 0;/.test(win));
  ok('taking the request consumes it (one press, one release)', /function Get-WpmHudReleaseRequest/.test(hud) && /HudReleaseReq = 0/.test(hud));
  ok('every word table carries the three new keys',
    ['handoffLine', 'chordRelease', 'btnRelease'].every((k) => (strings.match(new RegExp(`\\n\\s+${k}\\s+=`, 'g')) || []).length === 10),
    'expected 10 occurrences of each');
  ok('the line keeps its {0} placeholder in every language',
    (strings.match(/handoffLine\s+=\s+'[^\n]*\{0\}/g) || []).length === 10);
  ok('the resident host exists and releases through the lease, not by hand',
    /Invoke-WpmHandoff -Op 'release'/.test(hostScript) && /Start-WpmHudHandoff/.test(hostScript));

  // ---- ONE phase vocabulary (task_43) ------------------------------------------------------------
  // The pump, the state machine's closed set and the banner's state words must describe the same
  // phases. Three files agreeing by hand is how a settlement phase gets added to one of them and shows
  // up as an unknown word in the other two.
  const vocab = /^\$script:WpmHudPhases = @\(([^)]*)\)/m.exec(hud);
  ok('the phase vocabulary is declared once, as data',
    Boolean(vocab) && /'arming', 'active', 'settle', 'handoff', 'done'/.test(vocab[1]),
    String(vocab?.[1]));
  ok('the state machine accepts exactly that set',
    /ValidateSet\('arming', 'active', 'settle', 'handoff', 'done'\)/.test(hud));
  ok('the pump renders a settle branch (the interval between held and returned)',
    /elseif \(\$phase -eq 'settle'\)/.test(hud) && /W 'settleLine'/.test(hud));
  ok('the banner word for that phase exists in all ten tables',
    (strings.match(/\n\s+stateSettle\s+=/g) || []).length === 10);
  ok('the vocabulary is readable from outside the engine',
    /function Get-WpmHudPhaseVocabulary/.test(hud));

  // ---- the contract document (task_44) -----------------------------------------------------------
  // A doc that drifts from the code is worse than no doc: it teaches a field the engine does not have.
  // So the document is asserted against the SAME names the code uses, in both languages.
  const docEn = readFileSync(new URL('../docs/handoff-contract.md', import.meta.url), 'utf8');
  const docZh = readFileSync(new URL('../docs/handoff-contract.zh.md', import.meta.url), 'utf8');
  const leaseFields = ['owner', 'since', 'expiresAt', 'lastHumanAt', 'lastAgentAt', 'autoReleased'];
  const phases = ['arming', 'active', 'settle', 'handoff', 'done'];
  ok('the handoff contract exists in both languages', docEn.length > 1500 && docZh.length > 800);
  ok('it names every lease field the engine writes',
    leaseFields.every((f) => docEn.includes('`' + f + '`') && docZh.includes('`' + f + '`')),
    leaseFields.filter((f) => !docEn.includes('`' + f + '`')).join(','));
  ok('it names every phase in the vocabulary',
    phases.every((p) => docEn.includes('`' + p + '`') && docZh.includes('`' + p + '`')),
    phases.filter((p) => !docEn.includes('`' + p + '`')).join(','));
  ok('it names the result-side ownership fields',
    ['handoffNote', 'handoff_active'].every((f) => docEn.includes('`' + f + '`') && docZh.includes('`' + f + '`')));
  ok('it names both audit files and the degraded-write marker',
    docEn.includes('panel-audit.log') && docEn.includes('audit.log') && docEn.includes('unlogged') &&
    docZh.includes('panel-audit.log') && docZh.includes('audit.log') && docZh.includes('unlogged'));
}

// ---- the registered host surface -------------------------------------------------------------
const { PARAMETERS, ACTIONS } = await import('../lib/host-tools.js');
ok('the registered action enum carries handoff', ACTIONS.includes('handoff'), ACTIONS.join(','));
ok('the registered parameters carry ttlMs', 'ttlMs' in PARAMETERS);

const mod = await import('../lib/index.js');
function makeCtx() {
  const registered = [];
  const disposers = [];
  return {
    registered,
    tools: { register: (tool) => { registered.push(tool); } },
    logger: { info: () => {}, warn: () => {} },
    on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
    get: () => null,
    dispose: async () => { for (const fn of disposers) await fn(); },
  };
}

const ctx = makeCtx();
mod.apply(ctx, { policy: 'full' });
const tool = ctx.registered[0];
ok('the plugin registered one tool', Boolean(tool), String(ctx.registered.length));

try {
  // ---- status is a read: no window, no prompt ------------------------------------------------
  const before = await tool.execute({ action: 'handoff', op: 'status' });
  ok('status answers ok with no target and no prompt', before?.ok === true, JSON.stringify(before?.refusal ?? ''));
  ok('the fresh lease reports the agent as owner', before?.owner === 'agent' || before?.owner === 'none', String(before?.owner));
  ok('status carries the ownership face (task_40)',
    typeof before?.lastHumanAt === 'number' && typeof before?.lastAgentAt === 'number',
    JSON.stringify({ lastHumanAt: before?.lastHumanAt, lastAgentAt: before?.lastAgentAt }));

  // ---- hold ------------------------------------------------------------------------------------------
  const held = await tool.execute({ action: 'handoff', op: 'hold', ttlMs: 60_000 });
  ok('hold succeeds', held?.ok === true, JSON.stringify(held?.refusal ?? ''));
  ok('hold reports the person as owner', held?.owner === 'human', String(held?.owner));
  ok('hold reports the lease as active', String(held?.text ?? '').includes('handoffActive=true'), String(held?.text ?? '').slice(0, 120));
  ok('hold stamps lastHumanAt', Number(held?.lastHumanAt) > 0, String(held?.lastHumanAt));

  const during = await tool.execute({ action: 'handoff', op: 'status' });
  ok('status while held still says human', during?.owner === 'human', String(during?.owner));

  // ---- release ---------------------------------------------------------------------------------------
  const released = await tool.execute({ action: 'handoff', op: 'release' });
  ok('release succeeds', released?.ok === true, JSON.stringify(released?.refusal ?? ''));
  ok('release hands the desktop back to the agent', released?.owner === 'agent', String(released?.owner));

  // ---- ttl expires on read, and says so -----------------------------------------------------------------
  const short = await tool.execute({ action: 'handoff', op: 'hold', ttlMs: 1000 });
  ok('a 1s hold is accepted', short?.owner === 'human', String(short?.owner));
  await sleep(1250);
  const expired = await tool.execute({ action: 'handoff', op: 'status' });
  ok('after the ttl the owner is the agent again', expired?.owner === 'agent', String(expired?.owner));
  ok('the read that expired it flags autoReleased', expired?.handoffAutoReleased === true || String(expired?.text ?? '').includes('expired'), String(expired?.text ?? '').slice(0, 140));

  // ---- the ownership face on a NON-handoff result -------------------------------------------------------
  const status = await tool.execute({ action: 'status' });
  ok('a status call still answers', status?.ok === true, JSON.stringify(status?.refusal ?? ''));
  // The pre-0.33 fields live in the TEXT (they always did: status is a rendering, not a struct), so
  // "old fields unchanged" is asserted against the rendering, not against invented object keys.
  ok('its own reading is untouched (paused/foreground still in the text)',
    /paused=/.test(String(status?.text ?? '')) && /foreground=/.test(String(status?.text ?? '')),
    String(status?.text ?? '').slice(0, 90));
  ok('and it carries owner + both timestamps',
    typeof status?.owner === 'string' && typeof status?.lastHumanAt === 'number' && typeof status?.lastAgentAt === 'number',
    JSON.stringify({ owner: status?.owner, lastHumanAt: status?.lastHumanAt, lastAgentAt: status?.lastAgentAt }));

  // ---- an unknown op is refused, never guessed -----------------------------------------------------------
  // The REGISTERED enum is the first line: the host's own validator rejects the call before the plugin
  // handler runs, which is the cheapest possible refusal (no worker, no state file). Asserting the throw
  // keeps that boundary in place -- if the enum ever stops covering handoff ops, this turns red instead
  // of silently letting a typo through to the lease.
  let rejected = null;
  try { rejected = await tool.execute({ action: 'handoff', op: 'steal' }); } catch (err) { rejected = err; }
  ok('an unknown op never reaches the lease (host enum refuses it)',
    Boolean(rejected && typeof rejected === 'object' && (rejected.code === 'INVALID_ARGS' || rejected.refusal === 'invalid_argument')),
    String(rejected?.code ?? rejected?.refusal));

  // ---- and the FALLBACK answers the same thing ------------------------------------------------
  // The assertion above runs whichever `defineTool` this checkout resolves. A developer tree that
  // finds the real peer passes; CI installs only schemastery, so the same assertion runs against
  // localDefineTool -- and the two disagreed (the shim threw ToolArgsError with no `code`), which
  // made the gate red only in CI. Asserting the shim DIRECTLY pins the shape regardless of which
  // path is in play, so a drift between them fails here instead of on the release runner.
  const { localDefineTool } = await import('../lib/host-tools.js');
  const shimTool = localDefineTool({
    name: 'shim-probe',
    description: 'argument validation only',
    parameters: { op: { type: 'string', enum: ['a', 'b'] } },
    output: { schema: { type: 'object' }, render: (v) => v },
    execute: async () => 'unreachable',
  });
  let shimRejected = null;
  try { shimRejected = await shimTool.execute({ op: 'zzz' }); } catch (err) { shimRejected = err; }
  ok('the local-shim fallback carries the host\'s INVALID_ARGS code, not just a name',
    shimRejected?.code === 'INVALID_ARGS',
    `${shimRejected?.name} code=${String(shimRejected?.code)}`);
} finally {
  try { await tool?.execute({ action: 'handoff', op: 'release' }); } catch { /* best effort */ }
  try { await ctx.dispose(); } catch { /* stub */ }
  try { rmSync(STATE_DIR, { recursive: true, force: true }); } catch { /* windows may hold the file briefly */ }
}

console.log(`\nhandoff: ${pass} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('failed: ' + failures.join('; '));
  process.exit(1);
}
