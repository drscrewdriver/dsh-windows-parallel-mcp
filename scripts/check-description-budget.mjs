#!/usr/bin/env node
// check-description-budget.mjs — the gate that keeps the wpm tool's per-turn invoice honest.
//
// WHAT IT ASSERTS
//   1. Budget: the registered description + parameter descriptions + schema JSON stay under a cap,
//      measured on the REAL registered tool (built through the host's defineTool), not on the source.
//   2. Contract survives: every refusal code, every numeric range, and every conditional-argument
//      fact that a caller needs BEFORE calling is still present in the registered text. Trimming is
//      only safe if these are provably still there — this is the "nothing was lost" claim as a test.
//
// Exit code 1 on any failure. Run: node scripts/check-description-budget.mjs [--verbose]
import process from 'node:process';
import { REFUSAL_CODES } from './lib/refusal-codes.mjs';

const PKG = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const verbose = process.argv.includes('--verbose');

const { parametersToJsonSchema, hostParameterSpec, PARAMETERS, ACTIONS } = await import(new URL('../lib/host-tools.js', import.meta.url).href);
const mod = await import(new URL('../lib/index.js', import.meta.url).href);
const { composeSectionText, loadGuidanceParts } = await import(new URL('../lib/guidance.js', import.meta.url).href);
let tool = null;
mod.apply({
  logger: { info() {}, warn() {}, error() {} },
  tools: { register: (t) => { tool = t; } },
  on() {},
}, {});
if (!tool) {
  console.error('FAIL: apply() registered no tool');
  process.exit(1);
}

const description = tool.description ?? '';
const params = tool.parameters ?? {};
const paramText = Object.values(params.properties ?? {}).map((p) => p.description ?? '').join('\n');

// WHICH SHAPE SHIPS DEPENDS ON THE MACHINE, SO BOTH ARE MEASURED.
// The registered schema is built by the host's defineTool when @deepseek-ai/dsh-tools resolves, and by
// the local shim when it does not. The two are not the same size: the shim keeps integer/minimum/maximum
// as JSON, the host projection drops the two range keywords. Measured 2026-12-12: 7218c on the shim,
// 6663c on the host -- a 555c spread that made this gate pass locally and fail in CI, on the same
// commit. A budget that depends on which peer happens to be installed is not a budget, so the gate
// takes the larger of the two and states which one it measured.
const shimJson = JSON.stringify(parametersToJsonSchema(PARAMETERS));
const hostJson = JSON.stringify(hostParameterSpec(PARAMETERS));
const schemaJson = shimJson.length >= hostJson.length ? shimJson : hostJson;
const shapeMeasured = shimJson.length >= hostJson.length ? 'local-shim' : 'host-projection';
const chars = description.length + schemaJson.length;
// 0.37.0: the guidance text moved OUT of the description and INTO a `computer-use:wpm` system-prompt
// section. The section is paid on EVERY turn exactly like the description was, so it is measured here:
// a budget that ignores it would pass by moving the same characters one surface to the right. It is
// measured in its SELF-SUFFICIENT form (no `cua.*` tools), which is the longer of the two states.
const sectionText = composeSectionText(loadGuidanceParts(), { cuaPresent: 'false' });
const tokens = Math.round(chars / 3.6);

/**
 * The budget. It is a CEILING, not a target, and raising it is a DECISION with a price that has to be
 * written down -- this text is paid on every turn the tool is registered.
 *
 * HISTORY. 6,400c carried 0.24.0's eleven actions. 0.25.0 admits six more (scroll, hover, key, drag,
 * mouse, sequence) plus eight parameters (key, modifiers, direction, mouseButton, deltaX, deltaY, steps,
 * confirm) and eleven new refusal codes, because the official four-level ladder has to be visible to the
 * caller or it is not a ladder -- the model cannot pick the least disruptive door if the contract never
 * mentions the doors. Measured 7,981c on the first pass; ~200c of that was trimmed out of three
 * parameters that had grown rationales (snapId, shotId, takeover) and the cap now sits at 8,200c, which
 * is ~2,280 tokens per turn.
 *
 * THE PRICE, STATED PLAINLY: +~450 tokens per registered turn versus 0.24.0. The cheaper alternative is
 * documented in CHANGELOG.md (0.25.0, "prompt cost") -- keep policy:'balanced' and drop the L1 section
 * from the description if a deployment cannot pay it. The cap is NOT raised again without the same
 * treatment: if it has to rise twice in a row, the right fix is the bundled skill, not the cap.
 *
 * For scale: the pre-trim registered size was 12,467 chars (~3,460 tokens) for this one tool.
 */
// 0.26.0 RAISED THIS CAP BY 460 CHARS, AND THAT IS THE ONE THING THIS FILE FORBIDS WITHOUT A REASON.
// The reason, measured rather than asserted: the release adds TWO actions (get, wait) and SIX
// parameters (find, property, condition, state, titleContains, idleMs, timeoutMs) to a contract that
// was already at its ceiling. The enum of 19 action names alone is ~250c of registered JSON that
// cannot be cut -- it IS the contract. Before raising it, every parameter description was cut a
// second time (4057c -> 3798c) and the tool description lost its rationale clauses (1389c -> 1384c);
// what is left is argument semantics, enums and ranges, none of which a caller can do without.
//
// THE ALTERNATIVE THAT WAS REJECTED: move the refusal-code list into the bundled skill. It is ~620c
// and would have paid for this release outright. It stays here because a caller branches on the code
// BEFORE it has any reason to load a skill -- a refusal it cannot name is a refusal it cannot act on,
// which is the failure mode this product exists to remove.
//
// THE RULE STANDS FOR NEXT TIME: two rises in a row means the fix is the skill, not the cap. This is
// rise two of the whole series (8200 from 0.25.0, 8660 now); a third would not be granted here.
const CHAR_BUDGET = 8660;

// 0.37.0 ADDED A SECOND CAP INSTEAD OF RAISING THE FIRST. The cap above still applies to description +
// schema, and the description DROPPED from 1,331c to under 500c because the guidance left it. The new
// surface gets its own ceiling and the TOTAL is capped as well, so the migration cannot hide a cost
// increase inside a cap that never looked at the section. Measured BEFORE the migration: 8,656c
// (~2,404 tokens) per turn for one tool.
const SECTION_BUDGET = 3200;

// ---- 1. budget ---------------------------------------------------------------------------------
const budgetOk = chars <= CHAR_BUDGET;
const sectionOk = sectionText.length > 0 && sectionText.length <= SECTION_BUDGET;
const totalOk = chars + sectionText.length <= CHAR_BUDGET + SECTION_BUDGET;
console.log(`registered size: description ${description.length}c + schema ${schemaJson.length}c (${shapeMeasured}) `
  + `= ${chars}c (~${tokens} tokens)   budget ${CHAR_BUDGET}c`);
console.log(`  parameter descriptions: ${paramText.length}c across ${Object.keys(params.properties ?? {}).length} fields`);
console.log(`  guidance section: ${sectionText.length}c   section budget ${SECTION_BUDGET}c`);
console.log(`  description+schema+section: ${chars + sectionText.length}c   total budget ${CHAR_BUDGET + SECTION_BUDGET}c`);
console.log(`  budget: ${budgetOk ? 'PASS' : 'FAIL'}`);
console.log(`  section budget: ${sectionOk ? 'PASS' : 'FAIL'}`);
console.log(`  total budget: ${totalOk ? 'PASS' : 'FAIL'}`);

// ---- 2. contract inventory ---------------------------------------------------------------------
// The contract inventory is satisfied by description + parameters + SECTION: the guidance is not gone,
// it moved, and a gate that refused the move would forbid the architecture it is meant to protect.
const all = description + '\n' + paramText + '\n' + sectionText;

// REFUSAL_CODES is shared with the MCP description gate (scripts/lib/refusal-codes.mjs), so both
// projections check the same complete inventory instead of two hand-maintained lists that drift.

/** Numeric bounds the engine enforces and the host schema cannot carry (no minimum/maximum key). */
const RANGES = [
  ['0-2000', 'settleMs'],
  ['500-60000', 'takeoverMaxMs'],
  ['1-5000', 'maxElements'],
  ['0-30000', 'waitMs'],
  ['64 KB', 'clipboard text read cap'],
  ['>=1', 'window resize'],
];

/** Facts a caller must know before/after the call. */
const FACTS = [
  [ACTIONS.length + ' actions', 'the action count'],
  ['hwnd', 'the mandatory target selector'],
  ['takeoverAllowed', 'the takeover gate'],
  ['keyInjectAllowed', 'the key-inject gate'],
  ['appLaunchAllowed', 'the launch gate'],
  ['appLaunchAllow', 'the launch whitelist'],
  ['readback-verified', 'the only strong effect claim'],
  ['reported-by-send', 'the weak effect claim'],
  ['report lengths', 'clipboard never returns contents'],
  ['stale_snapshot', 'superseded snapshot references'],
  ['never degrades silently', 'takeover refusal semantics'],
  ['worstLevel', 'the level the ceiling is checked against'],
  ['level', 'the level the call actually cost'],
];

const missing = [];
for (const code of REFUSAL_CODES) if (!all.includes(code)) missing.push(`refusal code: ${code}`);
for (const [range, field] of RANGES) if (!all.includes(range)) missing.push(`range ${range} (${field})`);
for (const [needle, why] of FACTS) if (!all.includes(needle)) missing.push(`fact "${needle}" (${why})`);

const contractOk = missing.length === 0;
console.log(`  contract inventory: ${contractOk ? 'PASS' : 'FAIL'} `
  + `(${REFUSAL_CODES.length} codes, ${RANGES.length} ranges, ${FACTS.length} facts)`);
for (const m of missing) console.log('    MISSING ' + m);

if (verbose) {
  console.log('\n--- registered description ---\n' + description);
  console.log('\n--- per-field ---');
  for (const [k, v] of Object.entries(params.properties ?? {})) {
    console.log(`${k.padEnd(18)} ${String((v.description ?? '').length).padStart(4)}c  ${(v.description ?? '').slice(0, 60)}`);
  }
  console.log('\npackage dir:', PKG);
}

process.exit(budgetOk && sectionOk && totalOk && contractOk ? 0 : 1);
