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
