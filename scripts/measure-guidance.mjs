#!/usr/bin/env node
// measure-guidance.mjs -- the migration's invoice, printed rather than asserted.
//
// Moving guidance from a tool description into a system-prompt section is an ARCHITECTURE change, not a
// saving by itself: both surfaces are paid on every turn. This script prints the three numbers a reader
// needs to judge the move -- description, schema, section -- for both conditional states, plus the
// before/after total. The before numbers are the 0.36.0 measurement recorded in
// docs/release-milestones.md, so they cannot drift into a pleasant memory.
//
// Run: node scripts/measure-guidance.mjs [--json]
import process from 'node:process';

const { composeSectionText, loadGuidanceParts } = await import(new URL('../lib/guidance.js', import.meta.url).href);
const { parametersToJsonSchema, hostParameterSpec, PARAMETERS } = await import(new URL('../lib/host-tools.js', import.meta.url).href);

const mod = await import(new URL('../lib/index.js', import.meta.url).href);
let tool = null;
mod.apply({ logger: { info() {}, warn() {}, error() {} }, tools: { register: (t) => { tool = t; } }, on() {} }, {});

const description = String(tool?.description ?? '');
const shimJson = JSON.stringify(parametersToJsonSchema(PARAMETERS));
const hostJson = JSON.stringify(hostParameterSpec(PARAMETERS));
const schema = shimJson.length >= hostJson.length ? shimJson.length : hostJson.length;
const parts = loadGuidanceParts();
const self = composeSectionText(parts, { cuaPresent: 'false' });
const cua = composeSectionText(parts, { cuaPresent: 'true' });
const before = { description: 1331, schema: 7325, section: 0 };
const after = { description: description.length, schema, section: self.length };
const total = (x) => x.description + x.schema + x.section;
const pct = (from, to) => (from === 0 ? 'n/a' : `${((to - from) / from * 100).toFixed(1)}%`);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ before, after, cuaTail: cua.length - self.length }, null, 2));
  process.exit(0);
}

console.log('guidance invoice (characters paid per turn, one tool)');
console.log('  surface       0.36.0   now');
console.log(`  description   ${String(before.description).padStart(6)}  ${String(after.description).padStart(6)}   ${pct(before.description, after.description)}`);
console.log(`  schema        ${String(before.schema).padStart(6)}  ${String(after.schema).padStart(6)}   ${pct(before.schema, after.schema)}`);
console.log(`  section       ${String(before.section).padStart(6)}  ${String(after.section).padStart(6)}   (new surface)`);
console.log(`  total         ${String(total(before)).padStart(6)}  ${String(total(after)).padStart(6)}   ${pct(total(before), total(after))}`);
console.log('');
console.log('  the CUA-conditional tail adds ' + (cua.length - self.length) + 'c when cua.* tools are present');
console.log('  the deduction appears in auto/wpm mode when the host section is merged away:');
console.log('    host computer-use section text stops being paid twice (ladder deduplicated)');
