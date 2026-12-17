#!/usr/bin/env node
// check-mcp-description-budget.mjs -- the MCP projection's per-turn invoice gate.
//
// The MCP server builds its tools/list answer from src/schema/tools.json at start-up. Measuring that
// real answer over stdio is the only honest way to budget the bytes a client receives; importing the
// server is not safe because it wires stdin and process.exit at module load.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REFUSAL_CODES } from './lib/refusal-codes.mjs';
import { POLICY_LEVELS } from '../lib/policy.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_DESCRIPTION = 4096;
const TARGET_DESCRIPTION = 3200;

/** Ask the real stdio server for the exact tool entry a client receives. */
function askToolsList() {
  const child = spawn(process.execPath, ['lib/mcp-server.mjs'], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  const lines = [];
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const s = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (s) lines.push(s);
    }
  });
  const send = (o) => child.stdin.write(JSON.stringify(o) + '\n');
  const wait = (id, ms = 20000) => new Promise((resolve, reject) => {
    const at = setInterval(() => {
      const hit = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .find((m) => m && m.id === id);
      if (hit) { clearInterval(at); clearTimeout(timer); resolve(hit); }
    }, 20);
    const timer = setTimeout(() => { clearInterval(at); reject(new Error(`no reply to ${id} in ${ms}ms; lines=${lines.length}`)); }, ms);
  });
  return (async () => {
    try {
      send({ jsonrpc: '2.0', id: 'i', method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-budget-gate', version: '0' } } });
      await wait('i');
      send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
      send({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
      const list = await wait('l');
      const tools = list?.result?.tools;
      if (!Array.isArray(tools)) throw new Error(`tools/list returned no tools array: ${JSON.stringify(list).slice(0, 160)}`);
      if (tools.length !== 1) throw new Error(`expected exactly 1 tool, got ${tools.length} (${tools.map((t) => t.name).join(',')})`);
      return tools[0];
    } finally {
      child.stdin.end();
      child.kill();
    }
  })();
}

const tool = await askToolsList();
const description = String(tool.description ?? '');
const contract = JSON.parse(readFileSync(join(ROOT, 'src/schema/tools.json'), 'utf8'));
const actions = contract.tools.map((t) => t.action);

// 0.37.0: the guidance corpus is a SHIPPED artifact read at apply() time (package.json `files`). An
// MCP-only deployment never registers the section and still needs the description, so this gate does
// not measure the corpus -- it only refuses to let the file go missing or empty, which would disable
// the native section with no error anywhere.
let sectionSource;
try { sectionSource = readFileSync(join(ROOT, 'src/guidance/wpm-section.md'), 'utf8'); } catch { sectionSource = ''; }
const budgetOk = description.length <= MAX_DESCRIPTION;
console.log(`mcp description: ${description.length}c (hard max ${MAX_DESCRIPTION}, target ${TARGET_DESCRIPTION})`);
console.log(`  budget: ${budgetOk ? 'PASS' : 'FAIL'}`);

const missing = [];
for (const code of REFUSAL_CODES) if (!description.includes(code)) missing.push(`refusal code: ${code}`);
for (const action of actions) if (!description.includes(`action=${action}`)) missing.push(`action: ${action}`);
for (const policy of POLICY_LEVELS) if (!description.includes(policy)) missing.push(`policy level: ${policy}`);
const countString = new RegExp(`\\b${actions.length} (?:declared )?actions\\b`);
if (!countString.test(description)) missing.push(`action count string: ${actions.length} actions`);
if (sectionSource.trim() === '') missing.push('guidance corpus: src/guidance/wpm-section.md is missing or empty');
if (contract.mcpReference) {
  const ref = contract.mcpReference;
  const tier = `action=${ref.action} | L${ref.level}/L${ref.worstLevel}`;
  if (!description.includes(tier)) missing.push(`reference action/tier: ${tier}`);
}

console.log(`  contract inventory: ${missing.length === 0 ? 'PASS' : 'FAIL'} `
  + `(${REFUSAL_CODES.length} codes, ${actions.length} actions, ${POLICY_LEVELS.length} policy levels, ${actions.length} actions count)`);
for (const m of missing) console.log('    MISSING ' + m);

process.exit(budgetOk && missing.length === 0 ? 0 : 1);
