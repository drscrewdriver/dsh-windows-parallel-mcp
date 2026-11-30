// check-host-schema.mjs — the registered tool schema must stay within the host's DSL vocabulary.
//
// WHY THIS GATE EXISTS (0.15.5). The plugin shipped 0.13.0 through 0.15.4 with a parameter spec that
// carried `integer`, `minimum` and `maximum` per field. Those are this plugin's own extensions; the
// host's value-schema DSL accepts a closed set and throws
//   unsupported JSON schema: parameters.x.integer is not supported by the value schema DSL
// from inside `defineTool()`, i.e. during `apply()`. The failure mode is the worst shape available:
// the plugin does not crash loudly, it simply never registers a tool, shows up as 异常 in the plugin
// list, and every mitigation ("reinstall", "restart", "enable it again") does nothing. Nothing in
// this repository could see it, because the reproduction needs a HOST version, and the unit tests
// import the plugin directly.
//
// WHAT IS ASSERTED, in four arms:
//   1. Every key of the projected spec is in HOST_DSL_KEYS. This is the regression the gate is for.
//   2. Every projected property whose PARAMETERS field said `integer: true` declares `type:'integer'`
//      — the translation, not just the removal.
//   3. The projection is BEHAVIOUR-PRESERVING where it claims to be: the local (full) schema still
//      rejects a fraction and an out-of-range value, so dropping minimum/maximum from the host copy
//      is a relocation of the check, not a loss of it.
//   4. SELF-TEST: a spec deliberately seeded with `integer` must make arm 1 fail. A gate that cannot
//      prove it detects the bug it was written for is decoration — the same discipline
//      check-mcp-schema.mjs applies to its two arms.
//
// Zero dependencies; runs in `npm run check` (see check.mjs).
import { PARAMETERS, validateArguments, parametersToJsonSchema, hostParameterSpec, HOST_DSL_KEYS } from '../lib/host-tools.js';

const failures = [];
const note = (ok, label, detail = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures.push(label);
};

/** Arm 1 + 2 over one spec. Returns the offending keys, so the self-test can reuse the same code. */
function auditSpec(spec) {
  const bad = [];
  const notInteger = [];
  for (const [name, field] of Object.entries(spec)) {
    for (const key of Object.keys(field)) {
      if (!HOST_DSL_KEYS.includes(key)) bad.push(`${name}.${key}`);
    }
    const original = PARAMETERS[name];
    if (original && original.integer === true && field.type !== 'integer') notInteger.push(name);
  }
  return { bad, notInteger };
}

console.log('check-host-schema');
const projected = hostParameterSpec(PARAMETERS);
const { bad, notInteger } = auditSpec(projected);

note(bad.length === 0, 'arm 1: every registered key is in the host DSL vocabulary',
  bad.length === 0 ? `${Object.keys(projected).length} fields, ${HOST_DSL_KEYS.length}-key vocabulary` : `offending: ${bad.join(', ')}`);
note(notInteger.length === 0, 'arm 2: integer:true became type:integer',
  notInteger.length === 0 ? `${Object.values(PARAMETERS).filter((f) => f.integer === true).length} integer fields translated` : `not translated: ${notInteger.join(', ')}`);

// ---- arm 3: the dropped bounds are still enforced somewhere that can see the call ----------------
const fullSchema = parametersToJsonSchema(PARAMETERS);
const fractional = validateArguments(fullSchema, { action: 'click', x: 1.5, y: 2 });
note(fractional.some((p) => p.includes("'x' must be a whole number")), 'arm 3a: the local schema still rejects a fraction');
const outOfRange = validateArguments(fullSchema, { action: 'snapshot', maxElements: 99999 });
note(outOfRange.some((p) => p.includes("must be <= 5000")), 'arm 3b: the local schema still rejects an out-of-range value',
  outOfRange.join('; ') || '(nothing)');

// ---- arm 4: the gate must fail on the bug it was written for -------------------------------------
const seeded = structuredClone(PARAMETERS);
seeded.x.integer = true;
const sabotage = auditSpec(hostParameterSpec(seeded));
// hostParameterSpec translates rather than drops, so a sabotaged *input* is still legal after
// projection — the arm therefore checks the projector's output would be illegal if it did not.
const unprojected = auditSpec({ x: { type: 'number', integer: true, minimum: 0 } });
note(unprojected.bad.includes('x.integer'), 'arm 4: self-test — an unprojected spec is caught',
  unprojected.bad.join(', ') || '(the gate would have missed the 0.13.0–0.15.4 bug)');

console.log(failures.length === 0 ? 'check-host-schema: PASS' : `check-host-schema: FAIL (${failures.length})`);
process.exit(failures.length === 0 ? 0 : 1);
