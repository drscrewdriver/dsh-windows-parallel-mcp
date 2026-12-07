// check-policy-table.mjs -- gate 21: the authorization ladder exists in two languages, and this is the
// only thing that keeps them the same ladder.
//
// WHY THIS IS A GATE. 0.25.0 replaces the four-name TIER ladder (readonly < quiet < flash < takeover) with
// the official numbered DISTURBANCE LEVELS (1 loudest .. 4 silent). Every action declares two numbers in
// src/schema/tools.json -- `level`, what it typically achieves, and `worstLevel`, the loudest it can fall
// back to -- and the owner sets ONE ceiling, `policy`. The ceiling is compared against `worstLevel`, fail
// closed: `click`'s usual message door is silent (L4) but its UIA fallback costs one foreground flash (L2),
// and a permission that only counted the happy path would authorise the flash the owner excluded.
//
// That design only holds if three copies agree:
//   1. the contract file       -- what the model is told each action costs;
//   2. lib/policy.js           -- the ladder the HOST compares against, in JS;
//   3. src/engine/decide.ps1   -- the ladder the ENGINE compares against, in PowerShell, because the
//      ceiling has to be enforced in the process that can also measure last-input age.
// Two copies of a constant is the drift this repo has now met four times (refusal codes, effect values,
// the version string, the geometry oracle), and here the drift is a PERMISSION: a level listed in the
// contract but missing from the JS ladder reads as "undeclared", which `policyDecision` deliberately maps
// to DENIED -- fail closed. That failure is safe and invisible, which is the worst combination: the owner
// raises the ceiling and calls keep being refused, and nothing points at why.
//
// WHAT IT CHECKS, in order:
//   A. every action in tools.json declares `level` AND `worstLevel`, both integers in 1..4, and
//      `level` <= `worstLevel` is NOT required -- a quieter typical path than the worst case is the
//      normal shape (click: level 4, worstLevel 2). What IS required is that neither number is missing;
//   B. every `levelFor` op value is an integer in 1..4, and every op it names is an op the tool's own
//      schema accepts (a refinement for an op that cannot be sent is dead text in a permission table);
//   C. lib/policy.js's `POLICY_MIN_LEVEL` and decide.ps1's `$WpmPolicyMinLevel` are the same four keys
//      with the same four numbers, and the four level LABELS agree too;
//   D. an action with no declared level is a red, not a default.
//
// NON-VACUITY: --self-test mutates copies for each assertion and requires the corresponding red (delete one
// action's level, invent a level 5, swap two policy ceilings in the PS mirror, point a levelFor at a
// non-existent op, and flip one label). A gate that has never been red is a comment.
//
// Usage: node scripts/check-policy-table.mjs [--self-test]
import { readFileSync } from 'node:fs';

const SCHEMA = 'src/schema/tools.json';
const POLICY = 'lib/policy.js';
const DECIDE = 'src/engine/decide.ps1';

/** A numeric-keyed JS object literal, read as data (no eval, no import of the module under test). */
function jsNumberObject(src, name) {
  const m = src.match(new RegExp('export const ' + name + ' = \\{([\\s\\S]*?)\\n\\};'));
  if (!m) return null;
  const out = {};
  for (const e of m[1].matchAll(/(\w+):\s*(-?\d+)/g)) out[e[1]] = Number(e[2]);
  return Object.keys(out).length ? out : null;
}

/** The string array literal in a JS file. */
function jsArray(src, name) {
  const m = src.match(new RegExp('export const ' + name + ' = \\[([^\\]]*)\\]', 's'));
  if (!m) return null;
  // `[^']*`, not `[^']+`: LEVEL_LABELS starts with an EMPTY string at index 0 (level 0 is not a level),
  // and a + quantifier silently skipped it -- then matched the comma-and-space between the quotes as if
  // it were a label. Every level read one slot off, which the label comparison then reported as four
  // drifts that did not exist.
  return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
}

/** A numeric-keyed PowerShell hashtable literal (`$script:Name = @{ 1 = 4; 2 = 3 }`). */
function psNumberHash(src, name) {
  const m = src.match(new RegExp('\\$script:' + name + '\\s*=\\s*@\\{([\\s\\S]*?)\\n\\}'));
  if (!m) return null;
  const out = {};
  for (const e of m[1].matchAll(/(\w+)\s*=\s*(-?\d+)/g)) out[e[1]] = Number(e[2]);
  return Object.keys(out).length ? out : null;
}

/** A string-valued PowerShell hashtable literal. */
function psStringHash(src, name) {
  const m = src.match(new RegExp('\\$script:' + name + '\\s*=\\s*@\\{([\\s\\S]*?)\\n\\}'));
  if (!m) return null;
  const out = {};
  for (const e of m[1].matchAll(/(\w+)\s*=\s*'([^']*)'/g)) out[e[1]] = e[2];
  return Object.keys(out).length ? out : null;
}

const isLevel = (n) => Number.isInteger(n) && n >= 1 && n <= 4;

export function check(files) {
  const schema = JSON.parse(files[SCHEMA]);
  const policy = files[POLICY];
  const decide = files[DECIDE];
  const problems = [];

  const levels = jsArray(policy, 'POLICY_LEVELS');
  const minLevel = jsNumberObject(policy, 'POLICY_MIN_LEVEL');
  const labels = jsArray(policy, 'LEVEL_LABELS');
  if (!levels || !minLevel || !labels) {
    return [POLICY + ': could not read POLICY_LEVELS / POLICY_MIN_LEVEL / LEVEL_LABELS as literals -- the ladder cannot be checked (this is a gate bug, not a policy bug: it means the module shape changed and this reader was not told)'];
  }
  const psMin = psNumberHash(decide, 'WpmPolicyMinLevel');
  const psLabel = psStringHash(decide, 'WpmLevelLabel');
  if (!psMin || !psLabel) return [DECIDE + ': could not read $WpmPolicyMinLevel / $WpmLevelLabel'];

  // (C) the two ladders are one ladder.
  const ks = Object.keys(minLevel).sort();
  const pk = Object.keys(psMin).sort();
  if (JSON.stringify(ks) !== JSON.stringify(pk)) {
    problems.push(DECIDE + ': policy levels ' + JSON.stringify(pk) + ' != ' + POLICY + ' ' + JSON.stringify(ks));
  }
  for (const k of ks) {
    if (psMin[k] !== minLevel[k]) problems.push('policy level ' + JSON.stringify(k) + ': ceiling is L' + minLevel[k] + ' in ' + POLICY + ' but L' + psMin[k] + ' in ' + DECIDE);
  }
  // Every policy value must have a ceiling, or `policy:<value>` parses and then refuses everything.
  for (const l of levels) if (!(l in minLevel)) problems.push(POLICY + ': POLICY_LEVELS lists ' + JSON.stringify(l) + ' but POLICY_MIN_LEVEL has no entry for it');
  for (const l of Object.keys(minLevel)) if (!levels.includes(l)) problems.push(POLICY + ': POLICY_MIN_LEVEL names ' + JSON.stringify(l) + ' which POLICY_LEVELS does not list');
  // A ceiling outside 1..4 would make the comparison meaningless in one direction or the other.
  for (const l of ks) if (!isLevel(minLevel[l])) problems.push(POLICY + ': POLICY_MIN_LEVEL.' + l + ' = ' + minLevel[l] + ' is not a level in 1..4');
  // The labels are what the refusal text and the audit line print. Two vocabularies for one ladder is how
  // a reader ends up told 'L2' by the host and 'bounded-flash' by the engine for the same call.
  for (const n of ['1', '2', '3', '4']) {
    if (!psLabel[n]) problems.push(DECIDE + ': $WpmLevelLabel has no entry for level ' + n);
    else if (String(labels[Number(n)] ?? '') !== psLabel[n]) {
      problems.push('level ' + n + ' label is ' + JSON.stringify(labels[Number(n)]) + ' in ' + POLICY + ' but ' + JSON.stringify(psLabel[n]) + ' in ' + DECIDE);
    }
  }

  // (A) + (B): every action declares its two numbers, in the contract's own vocabulary.
  const ops = {};
  for (const t of schema.tools) {
    if (!isLevel(t.level)) {
      problems.push(SCHEMA + ': tool ' + JSON.stringify(t.name) + ' (action ' + JSON.stringify(t.action) + ') declares no valid level (got ' + JSON.stringify(t.level) + ') -- an undeclared action is refused at runtime, which is safe but invisible, and invisibility is not a design');
      continue;
    }
    if (!isLevel(t.worstLevel)) {
      problems.push(SCHEMA + ': tool ' + JSON.stringify(t.name) + ' declares no valid worstLevel (got ' + JSON.stringify(t.worstLevel) + ') -- the ceiling is checked against worstLevel, so a missing one is a missing permission check');
    }
    const spec = t.inputSchema?.properties?.op;
    const legal = spec && Array.isArray(spec.enum) ? spec.enum : [];
    if (t.levelFor) {
      for (const [op, lvl] of Object.entries(t.levelFor)) {
        if (!isLevel(lvl)) problems.push(SCHEMA + ': ' + t.name + '.levelFor.' + op + ' = ' + JSON.stringify(lvl) + ' is not a level in 1..4');
        // A refinement for an op the schema does not accept would never be consulted: the permission
        // table would describe a door the tool does not have.
        if (legal.length && !legal.includes(op)) {
          problems.push(SCHEMA + ': ' + t.name + '.levelFor names ' + JSON.stringify(op) + ' but that tool op enum is ' + JSON.stringify(legal));
        }
      }
      // And the reverse: an op the tool accepts that the map leaves out silently inherits the action's
      // level. That is a legitimate choice only when it is stated, so it must be the SAME number as the
      // declared level -- anything else means someone added an op and forgot its level.
      for (const op of legal) {
        if (!(op in t.levelFor)) problems.push(SCHEMA + ': ' + t.name + ' accepts op ' + JSON.stringify(op) + ' with no levelFor entry');
      }
      ops[t.action] = Object.keys(t.levelFor);
    }
    // A levelFor that names an op the tool does not accept is already a red above; a tool that HAS an op
    // enum but no levelFor at all is a red too, because every op would then share one number silently.
    if (legal.length && !t.levelFor) {
      problems.push(SCHEMA + ': ' + t.name + ' has an op enum ' + JSON.stringify(legal) + ' but no levelFor -- each op must state its own level');
    }
  }
  // The action set the projection exposes must be the set that declares a level, or a model can reach an
  // action with no level at all.
  const projected = Object.values(schema.hostProjection?.actions ?? {});
  for (const a of projected) {
    if (!schema.tools.some((t) => t.action === a)) problems.push(SCHEMA + ': hostProjection exposes action ' + JSON.stringify(a) + ' with no tool entry (and therefore no level)');
  }
  // Every action the contract declares must also be reachable through the projection, or the table
  // describes an action nobody can call (the reverse direction of the check above).
  for (const t of schema.tools) {
    if (projected.length && !projected.includes(t.action)) problems.push(SCHEMA + ': tool ' + JSON.stringify(t.name) + ' declares action ' + JSON.stringify(t.action) + ' which hostProjection does not expose');
  }
  // An empty rung is a red in the other direction: every level must be USED by at least one action, or the
  // ladder has a number nobody can reach and the documentation is describing a capability that is gone.
  const used = new Set(schema.tools.flatMap((t) => [t.level, ...Object.values(t.levelFor ?? {})]).filter((n) => typeof n === 'number'));
  for (const n of [1, 2, 3, 4]) if (!used.has(n)) {
    problems.push(SCHEMA + ': no action declares level ' + n + ' -- the ladder has an empty rung, which usually means an action was reclassified and the table was not re-read');
  }
  return problems;
}

const selfTest = process.argv.includes('--self-test');
// Normalize CRLF on read (same reason as check-frame-single-source.mjs): the mutators match literal
// strings containing \n, which a CRLF checkout silently defeats.
const nf = (s) => s.replace(/\r\n/g, '\n');
const files = {
  [SCHEMA]: nf(readFileSync(SCHEMA, 'utf8')),
  [POLICY]: nf(readFileSync(POLICY, 'utf8')),
  [DECIDE]: nf(readFileSync(DECIDE, 'utf8')),
};
const problems = check(files);
const notes = [];

if (selfTest) {
  const mutators = [
    ['one action loses its level', (f) => ({ ...f, [SCHEMA]: f[SCHEMA].replace('      "level": 4,\n      "worstLevel": 2,\n', '      "worstLevel": 2,\n') })],
    ['a worstLevel goes missing', (f) => ({ ...f, [SCHEMA]: f[SCHEMA].replace('      "worstLevel": 3,\n', '') })],
    ['a level outside 1..4', (f) => ({ ...f, [SCHEMA]: f[SCHEMA].replace('"level": 3,', '"level": 5,') })],
    ['the PS mirror swaps two ceilings', (f) => ({ ...f, [DECIDE]: f[DECIDE].replace('readonly = 4; quiet = 3; balanced = 2; full = 1', 'readonly = 3; quiet = 4; balanced = 2; full = 1') })],
    ['one label drifts between the copies', (f) => ({ ...f, [DECIDE]: f[DECIDE].replace("3 = 'L3 background restore'", "3 = 'L3 background flash'") })],
    // The mutator matches the contract file's own one-line style for a levelFor map. It was written
    // against an expanded form first and silently matched nothing after the file was re-formatted --
    // which the self-test caught, because a mutation that changes nothing is reported as vacuous rather
    // than counted as a pass. That is the whole reason --self-test exists.
    // Contract-shaped mutation: parse, add the bogus op, re-serialize. A TEXT mutation has to track the
    // file's formatting, and this gate has already been broken by exactly that: tools.json was
    // pretty-printed, the pattern stopped matching, and the assertion went vacuous while still green.
    ['a levelFor names an op the tool cannot receive', (f) => {
      const doc = JSON.parse(f[SCHEMA]);
      const clip = doc.tools.find((t) => t.levelFor);
      if (!clip) return f;
      clip.levelFor.paste = 4;
      return { ...f, [SCHEMA]: JSON.stringify(doc, null, 2) };
    }],
    ['a policy value has no ceiling', (f) => ({ ...f, [POLICY]: f[POLICY].replace('  full: 1,\n', '') })],
  ];
  for (const [name, mutate] of mutators) {
    const mutated = mutate(files);
    let changed = false;
    for (const k of Object.keys(files)) if (mutated[k] !== files[k]) changed = true;
    if (!changed) { problems.push('self-test: mutation "' + name + '" changed nothing -- the pattern no longer matches the code it was written for'); continue; }
    const found = check(mutated);
    if (!found.length) problems.push('self-test: mutation "' + name + '" was NOT caught -- the assertion is vacuous');
    else notes.push('self-test red as expected: ' + name);
  }
}

if (problems.length) {
  console.error('FAIL: ' + problems.length + ' policy-table problem(s).\n');
  for (const p of problems) console.error('  ' + p);
  console.error('\nThe ladder is copied on purpose (host JS + engine PS) and a copy without a check is');
  console.error('a permission that drifts. Add a level in all three places or in none.');
  process.exit(1);
}
const schema = JSON.parse(files[SCHEMA]);
const declared = schema.tools.filter((t) => t.level && t.worstLevel).length;
console.log('OK: ' + declared + '/' + schema.tools.length + ' actions declare level+worstLevel in 1..4; '
  + 'POLICY_MIN_LEVEL == $WpmPolicyMinLevel and LEVEL_LABELS == $WpmLevelLabel; every levelFor op is an op the tool accepts'
  + (notes.length ? ' | ' + notes.join('; ') : ''));
process.exit(0);
