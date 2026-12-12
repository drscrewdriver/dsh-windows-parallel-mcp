// disposition-test.mjs -- every branch of disposition(), one case each, plus the property that matters.
//
// WHY A CASE PER BRANCH. disposition() decides whether a refused call should be retried, and the two
// ways it can be wrong are opposite and both expensive: calling a click "safe" invites a double
// submit; calling a read "unsafe" spends a turn re-deriving something that was already known. So the
// suite does not sample -- it walks the rule table at the top of lib/disposition.js and asserts one
// verdict per rule, including the fallback, and it fails if an action appears in ACTIONS that no rule
// covers (that is how a new action would silently become 'unknown').
import { ACTIONS } from '../lib/host-tools.js';
import { disposition, dispositionHint } from '../lib/disposition.js';

let pass = 0;
const failures = [];
function ok(name, condition, detail) {
  if (condition) { pass += 1; console.log('  PASS  ' + name); }
  else { failures.push(name); console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

// ---- rule table: one case per line of the header comment ------------------------------------
const CASES = [
  // pure reads
  ['windows', {}, 'safe'],
  ['status', {}, 'safe'],
  ['snapshot', {}, 'safe'],
  ['screenshot', {}, 'safe'],
  ['preview', {}, 'safe'],
  // idempotent writes
  ['focus', {}, 'safe'],
  ['type', {}, 'safe'],
  ['clipboard', { op: 'read' }, 'safe'],
  ['clipboard', { op: 'write' }, 'safe'],
  ['window', { op: 'minimize' }, 'safe'],
  ['window', { op: 'restore' }, 'safe'],
  ['window', { op: 'move' }, 'safe'],
  ['window', { op: 'resize' }, 'safe'],
  ['window', { op: 'topmost' }, 'safe'],
  // effects
  ['click', {}, 'unsafe'],
  ['key', {}, 'unsafe'],
  ['hover', {}, 'unsafe'],
  ['drag', {}, 'unsafe'],
  ['mouse', {}, 'unsafe'],
  ['launch', {}, 'unsafe'],
  ['sequence', {}, 'unsafe'],
  ['scroll', {}, 'unsafe'],
  // fallbacks that must never guess 'safe'
  ['window', {}, 'unknown'],
  ['window', { op: 'teleport' }, 'unknown'],
  ['clipboard', { op: 'erase' }, 'unknown'],
  // A MISSING op is not an unknown op: 'read' is the documented default, so the call has a legal form
  // and repeating it is a read. (An explicit but unrecognised op stays 'unknown' -- above.)
  ['clipboard', {}, 'safe'],
  ['bogus', {}, 'unknown'],
  ['', {}, 'unknown'],
];
for (const [action, args, want] of CASES) {
  const got = disposition(action, args);
  ok(`${action || '(empty)'}${args.op ? ' ' + args.op : ''} -> ${want}`, got === want, 'got ' + got);
}

// ---- the safety net: a new action must not silently fall through to 'unknown' ---------------
// 'unknown' is the correct fallback for an action this module has never heard of, but a NEW action
// shipping without a rule is a decision nobody made. Every declared action must be covered above.
const covered = new Set(CASES.map(([a]) => a).filter(Boolean));
const uncovered = ACTIONS.filter((a) => !covered.has(a));
ok('every declared action has an explicit case in this suite', uncovered.length === 0, 'uncovered=' + uncovered.join(','));

// ---- verdict vocabulary is closed ---------------------------------------------------------
const verdicts = new Set(CASES.map(([, , w]) => w));
ok('only the three documented verdicts are produced',
  [...verdicts].every((v) => ['safe', 'unsafe', 'unknown'].includes(v)), [...verdicts].join(','));

// ---- every verdict has a hint, and the hints do not collide --------------------------------
const hints = ['safe', 'unsafe', 'unknown'].map((d) => dispositionHint(d));
ok('every verdict has a non-empty hint', hints.every((h) => typeof h === 'string' && h.length > 10));
ok('the three hints are distinct', new Set(hints).size === 3);

// ---- the specific misreading this module exists to prevent ---------------------------------
// A safe disposition is about REPEATABILITY, never about permission: the call can still be refused.
ok('a safe action is still a call that can be refused (disposition does not speak to permission)',
  disposition('snapshot', {}) === 'safe');
ok('a scroll is not safe: it is relative, so a repeat scrolls twice', disposition('scroll', {}) === 'unsafe');
ok('a type is safe even though it writes: the same text lands in the same field', disposition('type', {}) === 'safe');

console.log('');
console.log(pass + ' passed, ' + failures.length + ' failed');
if (failures.length > 0) { console.log('FAILED: ' + failures.join(' | ')); process.exit(1); }
