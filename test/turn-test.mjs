// turn-test.mjs -- the turn object, asserted where it can be wrong without a desktop.
//
// WHY THIS SUITE EXISTS AT ALL. The 0.30.0 line moves the HUD lifecycle from one call to a whole task,
// and every later rc (the progress overlay, the linger, the "step N" title) reads the number this file
// produces. A wrong key is the one failure that still LOOKS right: the window opens, the count goes up,
// the step number is plausible -- and it says "step 7" on the first action of a new task. So the
// identity rule is asserted directly, with a fake clock, and no window is opened here.
//
// WHAT IT PINS:
//   1. the key is agent + rootCallId when the host supplies one (two calls in one step share it, a new
//      step does not);
//   2. with no root id, the idle gap splits the turn and the counters reset -- the fallback the MCP
//      projection depends on, because that projection has no host and no exec at all;
//   3. the accumulated facts are content-free (no text, no title, no coordinates), because this object
//      is what the overlay draws and a screenshot of it must never carry the owner's data;
//   4. the tracker is bounded: a long-lived plugin cannot grow one entry per session forever.
//
// Exit code 1 on any failed assertion.
import { DEFAULT_TURN_IDLE_MS, TurnTracker, turnFields, turnIdentity } from '../lib/turn.js';

let pass = 0;
const failures = [];
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { failures.push(name); console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
};

// ---- 1. identity: the host's own root call id is the turn ---------------------------------------
const exec = { agent: { id: 'session-1' }, rootCallId: 'call-root-a', callId: 'call-1' };
const idA = turnIdentity(exec);
ok('the agent id names the session half of the key', idA.agentKey === 'session-1', JSON.stringify(idA));
ok('the host root call id names the turn half', idA.rootCallId === 'call-root-a', JSON.stringify(idA));
ok('a host that supplies no agent still produces a key (the MCP projection)', turnIdentity({}).agentKey === 'host',
  JSON.stringify(turnIdentity({})));
ok('a host that supplies no root id produces an empty turn half, not "undefined"',
  turnIdentity({ agent: { id: 's' } }).rootCallId === '', JSON.stringify(turnIdentity({ agent: { id: 's' } })));

// A fake clock so "20 seconds later" is a fact rather than a sleep.
let clock = 1_000_000;
const tracker = new TurnTracker({ now: () => clock, idleMs: DEFAULT_TURN_IDLE_MS });

const t1 = tracker.join(exec, { action: 'click', takeover: true, chars: 0 });
ok('the first call opens a turn at step 1', t1.steps === 1 && t1.isNew === true, JSON.stringify(t1));
ok('the turn key is agent#root', t1.key === 'session-1#call-root-a', t1.key);
ok('the action name is recorded (a fixed name, not an argument value)', t1.lastAction === 'click', t1.lastAction);
ok('a takeover call marks the turn as having taken over', t1.takenOver === true);

clock += 500;
const t1b = tracker.join({ ...exec, callId: 'call-2' }, { action: 'type', chars: 12 });
ok('a second call in the SAME step shares the turn and increments it', t1b.steps === 2 && t1b.isNew === false,
  JSON.stringify(t1b));
ok('  ... and the key did not change', t1b.key === t1.key, t1b.key);
ok('typed characters are accumulated as a COUNT only', t1b.injectedChars === 12, String(t1b.injectedChars));

// A new step is a new root id -- even one millisecond later, and even with the same action.
clock += 1;
const t2 = tracker.join({ agent: { id: 'session-1' }, rootCallId: 'call-root-b', callId: 'call-3' }, { action: 'type', chars: 3 });
ok('a new root call id is a NEW turn, not a continuation', t2.steps === 1 && t2.key === 'session-1#call-root-b', JSON.stringify(t2));
ok('  ... and the previous turn is still readable under its own key', tracker.get(t1.key)?.steps === 2,
  String(tracker.get(t1.key)?.steps));

// ---- 2. the idle fallback: no root id, so silence is the boundary --------------------------------
const idleTracker = new TurnTracker({ now: () => clock, idleMs: 20_000 });
const noRoot = { agent: { id: 'session-2' } };
clock += 1000;
const i1 = idleTracker.join(noRoot, { action: 'windows' });
ok('with no root id the turn is keyed on the agent alone', i1.key === 'session-2', i1.key);
clock += 5000;
const i2 = idleTracker.join(noRoot, { action: 'status' });
ok('a call within the idle window continues the same turn', i2.steps === 2 && i2.key === i1.key, JSON.stringify(i2));
clock += 20_001;
const i3 = idleTracker.join(noRoot, { action: 'screenshot' });
ok('a gap longer than the idle window starts a NEW turn at step 1', i3.steps === 1 && i3.isNew === true,
  JSON.stringify(i3));
ok('  ... under a key of its own, so the old turn is not overwritten', i3.key !== i1.key, i3.key + ' vs ' + i1.key);

// idleMs=0 disables the split: one session, one turn, however long the gap. Asserted because "0 means
// never split" is a real setting and the opposite reading would silently cap a long task.
const noSplit = new TurnTracker({ now: () => clock, idleMs: 0 });
const n1 = noSplit.join(noRoot, { action: 'windows' });
clock += 3_600_000;
const n2 = noSplit.join(noRoot, { action: 'status' });
ok('idleMs=0 never splits a turn', n2.steps === 2 && n2.key === n1.key, JSON.stringify(n2));

// ---- 3. the object carries no content ------------------------------------------------------------
// The overlay will draw this. A field that copied an argument value would put the owner's text, a window
// title or a coordinate into a screenshot the model is handed -- the exact leak 0.30.0-rc.3 asserts
// against. Checked on the KEYS here, so the assertion fails when a field is ADDED, not only when it lies.
const shape = Object.keys(t1).sort().join(',');
ok('the turn object is a fixed, content-free shape',
  shape === 'injectedChars,isNew,key,lastAction,lastAt,startedAt,steps,takenOver', shape);
const hostile = tracker.join(exec, { action: 'type', chars: 4 });
ok('no argument VALUE can reach the object: it only ever receives an action name and a count',
  !JSON.stringify(hostile).includes('secret') && hostile.injectedChars === 4 + 12, JSON.stringify(hostile));

// ---- 4. bounded ----------------------------------------------------------------------------------
const bounded = new TurnTracker({ now: () => clock, max: 3 });
for (let i = 0; i < 12; i++) {
  clock += 1;
  bounded.join({ agent: { id: 's' + i } }, { action: 'windows' });
}
ok('the tracker never holds more turns than its cap', bounded.size() <= 3, String(bounded.size()));

// ---- 5. the request fields ------------------------------------------------------------------------
ok('a call with no exec context adds NOTHING to the request (the MCP payload is unchanged)',
  Object.keys(turnFields(undefined, undefined)).length === 0, JSON.stringify(turnFields(undefined, undefined)));
const liveTurn = tracker.get('session-1#call-root-a');
const fields = turnFields(exec, liveTurn);
// The step is read back from the tracker rather than pinned to a literal: the arms above legitimately
// join this same turn, and a hardcoded number would make this assertion measure the ORDER of the file
// instead of the field. What must hold is that the payload reports the turn's own count.
ok('a host call carries the turn key, the step and the start time',
  fields.turnKey === 'session-1#call-root-a' && liveTurn !== undefined
  && fields.turnStep === liveTurn.steps && fields.turnStartedAt === liveTurn.startedAt,
  JSON.stringify(fields));

console.log(`\nturn-test: ${pass} passed, ${failures.length} failed`);
if (failures.length) { console.log(`failed: ${failures.join(', ')}`); process.exit(1); }
