// test/p0-surface.mjs -- the 0.32.0 reads: region/maxEdge on wpm_screenshot, and wpm_monitors.
//
// These are the two cheapest gaps the capability matrix found (G-08, G-09), so the assertions are
// deliberately about the CONTRACT rather than about pixels looking nice:
//
//   * omitting region/maxEdge keeps the request byte-identical (the regression case -- a new optional
//     argument that quietly changes the default payload is how a "no-op" upgrade breaks a caller);
//   * a cropped capture reports the rectangle it ACTUALLY took, and the reported image size agrees
//     with regionApplied and with maxEdge;
//   * a malformed region is refused before the worker is asked for a capture;
//   * wpm_monitors exists, is reachable without arguments, and its rectangles are non-degenerate.
//
// It drives the real MCP stdio surface, so it also proves the options are wired through tools/list.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const schema = JSON.parse(readFileSync(join(root, 'src', 'schema', 'tools.json'), 'utf8'));

let pass = 0;
const problems = [];
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { problems.push(`${name} :: ${detail}`); console.log(`  FAIL ${name}  :: ${detail}`); }
};

const child = spawn(process.execPath, [join(root, 'lib', 'mcp-server.mjs')], { stdio: ['pipe', 'pipe', 'pipe'], cwd: root });
const pending = new Map();
let buf = '';
let seq = 0;
child.stdout.setEncoding('utf8');
child.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const raw = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!raw) continue;
    let msg;
    try { msg = JSON.parse(raw); } catch { continue; }
    const slot = pending.get(msg.id);
    if (slot) { pending.delete(msg.id); slot(msg); }
  }
});
const request = (method, params) => new Promise((resolve, reject) => {
  const id = `r${++seq}`;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`no reply to ${method}`)); }, 40000);
  pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
});
const call = (name, args) => request('tools/call', { name, arguments: args });
const textOf = (r) => (r.result?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
const codeOf = (r) => /^([a-z][a-z0-9_]*)\s*:/.exec(textOf(r))?.[1] ?? null;

try {
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'p0-surface', version: '0' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');

  // ---- surface -----------------------------------------------------------------------------
  const list = await request('tools/list', {});
  const branch = (list.result?.tools?.[0]?.inputSchema?.oneOf ?? []).find((b) => b.properties?.action?.const === 'screenshot');
  ok('the wire schema carries region', !!branch?.properties?.region, JSON.stringify(Object.keys(branch?.properties ?? {})));
  ok('the wire schema carries maxEdge', !!branch?.properties?.maxEdge);
  const monitorsBranch = (list.result?.tools?.[0]?.inputSchema?.oneOf ?? []).find((b) => b.properties?.action?.const === 'monitors');
  ok('monitors is an action on the wire', !!monitorsBranch);
  ok('monitors takes no required argument', (monitorsBranch?.required ?? []).filter((x) => x !== 'action').length === 0);
  // 0.33.0: 21 -- handoff joined the surface. The assertion stays a hard count on purpose: a tool that
  // appears without this line being updated is a contract change nobody reviewed.
  ok('src/schema/tools.json declares 21 tools (a new one is a contract change)', schema.tools.length === 21, String(schema.tools.length));
  // 0.33.0 (task_40): the ownership face must survive the MCP projection too. It travels as
  // structuredContent -- the same object the host tool returns -- so a client that reads the wire
  // (rather than the rendered text) sees who held the desktop without parsing a sentence.
  const lease = await call('wpm', { action: 'handoff', op: 'status' });
  const leaseObj = lease.result?.structuredContent ?? {};
  ok('MCP: wpm_handoff status answers', leaseObj.ok === true, textOf(lease).slice(0, 90));
  ok('MCP: the ownership face rides in structuredContent',
    typeof leaseObj.owner === 'string' && typeof leaseObj.lastHumanAt === 'number' && typeof leaseObj.lastAgentAt === 'number',
    JSON.stringify({ owner: leaseObj.owner, lastHumanAt: leaseObj.lastHumanAt, lastAgentAt: leaseObj.lastAgentAt }));

  // ---- wpm_monitors ------------------------------------------------------------------------
  const mon = await call('wpm', { action: 'monitors' });
  ok('monitors answers', mon.result?.isError === false && !codeOf(mon), codeOf(mon) || '');
  const monData = mon.result?.structuredContent ?? {};
  const monitors = monData.monitors ?? monData.result?.monitors ?? [];
  ok('monitors returns at least one rectangle', Array.isArray(monitors) && monitors.length >= 1, `count=${monitors.length}`);
  const first = monitors[0] ?? {};
  ok('each monitor reports bounds and dpi', !!(first.bounds && typeof first.bounds.width === 'number' && typeof first.dpi === 'number'), JSON.stringify(first));
  ok('every rectangle is non-degenerate', monitors.every((m) => m.bounds.width > 0 && m.bounds.height > 0));
  ok('exactly one monitor is primary', monitors.filter((m) => m.primary === true).length === 1, String(monitors.filter((m) => m.primary).length));
  ok('the virtual screen covers the monitors', typeof (monData.virtualScreen ?? monData.result?.virtualScreen)?.width === 'number');

  // ---- screenshot WITHOUT region: the pre-0.32 payload -------------------------------------
  const plain = await call('wpm', { action: 'screenshot', fullScreen: true, maxWidth: 320 });
  const plainData = plain.result?.structuredContent ?? {};
  ok('a plain capture still answers', plain.result?.isError === false && !codeOf(plain), codeOf(plain) || '');
  ok('a plain capture reports no regionApplied', plainData.regionApplied === undefined, JSON.stringify(plainData.regionApplied));

  // ---- screenshot WITH region + maxEdge ----------------------------------------------------
  const shot = await call('wpm', { action: 'screenshot', fullScreen: true, region: [100, 80, 900, 1200], maxEdge: 640 });
  const data = shot.result?.structuredContent ?? {};
  ok('a cropped capture answers', shot.result?.isError === false && !codeOf(shot), codeOf(shot) || '');
  const applied = data.regionApplied;
  ok('the crop is reported', !!applied && typeof applied.left === 'number', JSON.stringify(applied));
  if (applied) {
    ok('the applied crop starts where asked', applied.left === 100 && applied.top === 80, `${applied.left},${applied.top}`);
    ok('the applied crop is clamped to the frame', applied.right <= 1920 * 8 && applied.bottom <= 100000, `${applied.right}x${applied.bottom}`);
    ok('regionApplied agrees with screenRect', (() => {
      const r = data.screenRect ?? {};
      return r.left === applied.left && r.top === applied.top && r.right === applied.right && r.bottom === applied.bottom;
    })(), JSON.stringify(data.screenRect));
  }
  const size = data.imageSize ?? {};
  ok('maxEdge caps the LONGEST edge', Math.max(size.width ?? 0, size.height ?? 0) <= 640, JSON.stringify(size));
  ok('centre span is respected: image height/width follow the crop ratio',
    applied ? Math.abs((size.width / size.height) - ((applied.right - applied.left) / (applied.bottom - applied.top))) < 0.02 : false,
    `img=${size.width}x${size.height}`);
  ok('scale still means imagePixels/screenPixels', applied ? Math.abs(data.scale - size.width / (applied.right - applied.left)) < 0.002 : false, String(data.scale));

  // ---- a malformed region is refused BEFORE a capture --------------------------------------
  const bad = await call('wpm', { action: 'screenshot', fullScreen: true, region: [1, 2, 3] });
  ok('a 3-number region is invalid_argument', bad.result?.isError === true && codeOf(bad) === 'invalid_argument', codeOf(bad) || 'no code');
  ok('the refusal names the shape', /region must be \[x, y, width, height\]/.test(textOf(bad)), textOf(bad).slice(0, 90));
  ok('nothing was captured for the malformed request', !/shotId=/.test(textOf(bad)));
} catch (err) {
  ok('the p0 surface test completed without throwing', false, err.message);
} finally {
  child.stdin.end();
  await new Promise((r) => child.once('exit', r));
}

console.log(`\np0-surface: ${pass} passed, ${problems.length} failed`);
if (problems.length) console.log(problems.map((p) => '  - ' + p).join('\n'));
process.exit(problems.length === 0 ? 0 : 1);
