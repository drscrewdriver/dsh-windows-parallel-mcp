#!/usr/bin/env node
// measure-guidance.mjs -- the per-turn invoice for the real 0.3.0-rc.3 coexistence shape.
//
// Four numbers are reported separately, never collapsed into a misleading total:
//   1. WPM-only (no host CUA): the self-sufficient section, including our ladder;
//   2. the real host CUA guidance excerpt that is already paid in the prompt;
//   3. WPM's marginal section after `auto` merges a real `cua_run_code` assembly (ladder omitted);
//   4. description + schema + that WPM marginal section.
//
// The before number is the 0.37.0-rc.1 measurement recorded in docs/release-milestones.md, so it
// cannot drift into a pleasant memory. `--json` prints the same numbers for scripted checks.
// Run: node scripts/measure-guidance.mjs [--json]
import { readFileSync } from 'node:fs';
import process from 'node:process';

const { applyOverlay, composeSectionText, guidanceStatus, loadGuidanceParts } = await import(new URL('../lib/guidance.js', import.meta.url).href);
const { parametersToJsonSchema, hostParameterSpec, PARAMETERS } = await import(new URL('../lib/host-tools.js', import.meta.url).href);

const mod = await import(new URL('../lib/index.js', import.meta.url).href);
let tool = null;
mod.apply({ logger: { info() {}, warn() {}, error() {} }, tools: { register: (t) => { tool = t; } }, on() {} }, {});

const description = String(tool?.description ?? '');
const shimJson = JSON.stringify(parametersToJsonSchema(PARAMETERS));
const hostJson = JSON.stringify(hostParameterSpec(PARAMETERS));
const schema = shimJson.length >= hostJson.length ? shimJson.length : hostJson.length;
const parts = loadGuidanceParts();
const hostText = readFileSync(new URL('../test/fixtures/cua-0.3.0-rc.3-guidance.txt', import.meta.url), 'utf8')
  .split(/\r?\n/).filter((line) => !line.startsWith('# ')).join('\n').trim();

// 1. The self-sufficient form (no CUA at all) still carries the only ladder in the prompt.
const wpmOnly = composeSectionText(parts, { cuaPresent: 'false' });
// 2. The host's native excerpt is paid whether or not WPM runs.
const realCuaNative = hostText;
// 3. With a real cua_run_code in the tool table, auto recognises CUA and drops our duplicate ladder.
const marginal = composeSectionText(parts, { cuaPresent: 'true', omitLadder: true });
const assembly = {
  sections: [{ name: 'computer-use:dsh-cua', text: hostText, order: 3000 }],
  tools: [{ name: 'wpm' }, { name: 'cua_run_code' }],
};
const merged = applyOverlay(assembly, { parts, mode: 'auto', order: 3001 });
const own = merged.sections.find((entry) => entry.name === 'computer-use:wpm');
const mergedText = String(own?.text ?? '');
const checks = {
  cuaDetected: guidanceStatus.cuaPresent === 'true',
  realToolName: assembly.tools.some((entry) => entry.name === 'cua_run_code'),
  marginalMatched: mergedText.startsWith(marginal),
  ladderOmitted: !/Disturbance ladder, loudest first/.test(mergedText),
  hostKeptOnce: mergedText.split(hostText).length - 1 === 1,
};
if (Object.values(checks).some((ok) => !ok)) {
  console.error('FAIL: auto merge did not produce the measured real-CUA shape: ' + JSON.stringify(checks));
  process.exit(1);
}

const previousTotal = 10172;
const total = description.length + schema + marginal.length;
const report = {
  tool: 'cua_run_code',
  cuaPresent: guidanceStatus.cuaPresent,
  description: description.length,
  schema,
  wpmOnlySection: wpmOnly.length,
  realCuaNativeSection: realCuaNative.length,
  wpmMarginalSection: marginal.length,
  autoMergedSection: mergedText.length,
  total,
  previousTotal,
  deltaFromPrevious: total - previousTotal,
  checks,
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

const n = (value) => String(value).padStart(5) + 'c';
console.log('guidance invoice (characters paid per turn, one tool)');
console.log(`  WPM only (no CUA)                         ${n(wpmOnly.length)}`);
console.log(`  real CUA native section                    ${n(realCuaNative.length)}  @deepseek-ai/dsh-cua 0.3.0-rc.3 excerpt`);
console.log(`  WPM marginal with real CUA (auto)          ${n(marginal.length)}  cuaPresent=${guidanceStatus.cuaPresent}; ladder omitted`);
console.log(`  description+schema+WPM marginal            ${n(total)}  ${description.length} + ${schema} + ${marginal.length}`);
console.log('');
console.log(`  0.37.0-rc.1 total was ${previousTotal}c; now ${total}c (${total - previousTotal >= 0 ? '+' : ''}${total - previousTotal}c)`);
console.log(`  auto merge: ${mergedText.length}c including host text verbatim once; marginal matched ${checks.marginalMatched ? 'yes' : 'no'}`);
