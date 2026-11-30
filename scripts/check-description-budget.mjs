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

const PKG = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const verbose = process.argv.includes('--verbose');

const mod = await import(new URL('../lib/index.js', import.meta.url).href);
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
const schemaJson = JSON.stringify(params);
const chars = description.length + schemaJson.length;
const tokens = Math.round(chars / 3.6);

/**
 * The budget. It is a CEILING, not a target: measured 6,117 chars when the trim landed, and the cap
 * sits ~7% above that so an ordinary wording fix passes while re-adding a rationale paragraph (the
 * cheapest way to bloat this text) fails. Raise it only together with a fresh measurement, in the
 * same commit — and if the number had to rise twice in a row, the right fix is the skill, not the cap.
 *
 * For scale: the pre-trim registered size was 12,467 chars (~3,460 tokens) for this one tool.
 */
const CHAR_BUDGET = 6400;

// ---- 1. budget ---------------------------------------------------------------------------------
const budgetOk = chars <= CHAR_BUDGET;
console.log(`registered size: description ${description.length}c + schema ${schemaJson.length}c `
  + `= ${chars}c (~${tokens} tokens)   budget ${CHAR_BUDGET}c`);
console.log(`  parameter descriptions: ${paramText.length}c across ${Object.keys(params.properties ?? {}).length} fields`);
console.log(`  budget: ${budgetOk ? 'PASS' : 'FAIL'}`);

// ---- 2. contract inventory ---------------------------------------------------------------------
const all = description + '\n' + paramText;

/** Every refusal code the engine/host can return. Losing one silently breaks error branching. */
const REFUSAL_CODES = [
  'no_hwnd', 'paused', 'elevated_target', 'unreachable', 'uia_tree_empty', 'uia_probe_failed',
  'terminal_no_door', 'needs_facts', 'action_failed', 'restore_failed', 'takeover_unavailable',
  'keyinject_unavailable', 'takeover_aborted', 'stale_ref', 'app_launch_denied', 'policy_denied',
  'user_active', 'invalid_argument', 'worker_wedged', 'engine_busy',
];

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
  ['11 actions', 'the action count'],
  ['hwnd', 'the mandatory target selector'],
  ['takeoverAllowed', 'the takeover gate'],
  ['keyInjectAllowed', 'the key-inject gate'],
  ['appLaunchAllowed', 'the launch gate'],
  ['appLaunchAllow', 'the launch whitelist'],
  ['readback-verified', 'the only strong effect claim'],
  ['reported-by-send', 'the weak effect claim'],
  ['report lengths', 'clipboard never returns contents'],
  ['stale_ref', 'superseded references'],
  ['never degrades silently', 'takeover refusal semantics'],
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

process.exit(budgetOk && contractOk ? 0 : 1);
