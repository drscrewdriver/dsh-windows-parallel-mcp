// test/mcp-image-cap.mjs -- the inline size guard, driven over the WIRE.
//
// WHY A SECOND SPAWN. The default-attach path (a normal screenshot arrives with an image block) is
// already pinned in mcp-stdio.mjs. What is NOT covered there is the branch that keeps a pathological
// capture from ballooning the request: WPM_MCP_MAX_IMAGE_BYTES caps the raw PNG bytes, and when a
// capture exceeds it the server must DROP the image block while KEEPING every number. That trade is
// the whole point of the guard -- tokens, never truth -- so it needs its own assertion that the picture
// is gone AND the measurements survived, not just a weaker "still answered".
//
// The cap is set to 1 byte so any real full-screen PNG (which is always larger) trips it deterministically,
// without depending on what happens to be on screen or on a 4K monitor.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

let pass = 0, fail = 0;
const problems = [];
const ok = (name, cond, detail = '') => {
  if (cond) pass++;
  else { fail++; problems.push(`${name} :: ${detail}`); }
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? '  :: ' + detail : ''}`);
};

// Spawn the server with a 1-byte inline cap so any real screenshot is left out.
const child = spawn(process.execPath, [join(root, 'lib', 'mcp-server.mjs')], {
  stdio: ['pipe', 'pipe', 'pipe'],
  cwd: root,
  env: { ...process.env, WPM_MCP_MAX_IMAGE_BYTES: '1' },
});
let stderr = '';
child.stderr.on('data', (d) => { stderr += d.toString(); });

const pending = new Map();
let buf = '';
child.stdout.on('data', (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const raw = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!raw) continue;
    let msg;
    try { msg = JSON.parse(raw); } catch { continue; }
    const res = pending.get(msg.id);
    if (res) { pending.delete(msg.id); res(msg); }
  }
});

let seq = 0;
function request(method, params, timeoutMs = 30000) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), timeoutMs);
    pending.set(id, (msg) => { clearTimeout(t); resolve(msg); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

try {
  const init = await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'wpm-image-cap-test', version: pkg.version },
  });
  ok('the capped server initializes', !!init.result?.protocolVersion, JSON.stringify(init).slice(0, 80));
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  const shot = await request('tools/call', { name: 'wpm', arguments: { action: 'screenshot', fullScreen: true } });
  const blocks = shot.result?.content ?? [];
  const img = blocks.find((b) => b.type === 'image');
  const allText = blocks.filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('\n');
  const sc = shot.result?.structuredContent ?? {};

  ok('a screenshot over the inline cap carries NO image block', !img,
    `blocks=${blocks.map((b) => b.type).join('+')}`);
  ok('the drop is explained as a budget note, naming the cap',
    /inline budget/i.test(allText) && /WPM_MCP_MAX_IMAGE_BYTES/.test(allText),
    allText.split('\n').find((l) => l.includes('image-note='))?.slice(0, 120) ?? '(no note)');
  ok('every number survives the drop (screenRect + scale kept)',
    !!sc.screenRect && typeof sc.scale === 'number' && /screenRect=/.test(allText),
    `scale=${sc.scale} hasRect=${!!sc.screenRect}`);
  ok('the call is still reported as success, not a transport error', shot.result?.isError === false,
    String(shot.result?.isError));
} catch (err) {
  ok('the cap test completed without throwing', false, err.message);
} finally {
  child.stdin.end();
  const code = await new Promise((r) => child.once('exit', r));
  ok('stdin close exits 0 (worker disposed, not orphaned)', code === 0, `code=${code}`);
}

console.log(`stderr tail: ${stderr.trim().split('\n').slice(-1)[0]?.slice(0, 120) ?? ''}`);
console.log(`\nmcp-image-cap: ${pass} passed, ${fail} failed`);
if (problems.length) console.log(problems.map((p) => '  - ' + p).join('\n'));
process.exit(fail === 0 ? 0 : 1);
