// diagnosis-tristate.mjs -- the A slice (0.36.0), made executable without a desktop.
//
// The worker lifecycle is three mutually exclusive states: never-started, exited-early (with the
// exit facts), or registered-and-alive. The launch log must keep reading old rows that predate the
// optional diagnostic fields. Everything here is pure state or a temp-directory JSONL read.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkerClient } from '../lib/engine.js';
import { workerStateOf, _internals } from '../lib/index.js';
import { launchLogAppend, launchLogRead, launchLogPath } from '../lib/launch-log.js';

let pass = 0;
const failures = [];
function ok(name, condition, detail = '') {
  if (condition) { pass += 1; console.log(`  PASS  ${name}`); }
  else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` :: ${detail}` : ''}`); }
}

// ---- 1. the exit handler records code, signal and the last stderr line --------------------
const engSrc = readFileSync(new URL('../lib/engine.js', import.meta.url), 'utf8');
ok('the child exit handler stores lastExit through recordExit',
  /child\.on\('exit'[\s\S]*?this\.recordExit\(code, signal\)/.test(engSrc));
const worker = new WorkerClient({ script: 'unused.ps1' });
worker.stderrTail.push('first line', 'last line');
const last = worker.recordExit(7, 'SIGTERM');
ok('recordExit sets this.lastExit with code/signal/stderrLast',
  worker.lastExit === last && last.code === 7 && last.signal === 'SIGTERM' && last.stderrLast === 'last line',
  JSON.stringify(worker.lastExit));
ok('recordExit with empty stderr keeps an empty stderrLast',
  new WorkerClient({ script: 'unused.ps1' }).recordExit(null, null).stderrLast === '');

// ---- 2. the three states are mutually exclusive -------------------------------------------
const never = workerStateOf({ started: false, alive: false, lastExit: null });
const early = workerStateOf({ started: true, alive: false, lastExit: { code: 2, signal: null, stderrLast: 'boom' } });
const alive = workerStateOf({ started: true, alive: true, lastExit: null });
const restarted = workerStateOf({ started: true, alive: true, lastExit: { code: 1, signal: null, stderrLast: 'old crash' } });
ok('never-started is the no-spawn state', never.workerState === 'never-started');
ok('exited-early carries code/signal/stderrLast',
  early.workerState === 'exited-early' && early.workerExitCode === 2 && early.workerExitSignal === null && early.workerStderrLast === 'boom',
  JSON.stringify(early));
ok('registered-and-alive is the live state', alive.workerState === 'registered-and-alive');
ok('a live restarted worker is registered-and-alive, not exited-early',
  restarted.workerState === 'registered-and-alive');
for (const [name, state] of [['never', never], ['early', early], ['alive', alive], ['restarted', restarted]]) {
  const states = ['never-started', 'exited-early', 'registered-and-alive'].filter((s) => state.workerState === s);
  ok(`${name} maps to exactly one state`, states.length === 1, state.workerState);
}

// ---- 3. status text uses the same fields as the structured result ------------------------
const statusBase = {
  paused: false, foreground: '0x1', foregroundPid: 12, focusControl: 'edit', lastInputAgeMs: 5,
  lastAction: 'status', overlayRunning: false, hudOn: false, hotkeyRegistered: false,
  dpiAware: true, workerRestarts: 0, workerMaxRestarts: 3, workerBusy: false, queueDepth: 0,
  lastActionAgeMs: 0, workerState: 'exited-early', workerExitCode: 2, workerExitSignal: null,
  workerStderrLast: 'boom', stance: 'test', elevationHelperSetting: false,
};
const earlyText = _internals.formatResult('status', statusBase).text;
ok('status text prints workerState=exited-early', /workerState=exited-early/.test(earlyText));
ok('status text prints the exit code and signal from the fields',
  /workerExitCode=2/.test(earlyText) && /workerExitSignal=null/.test(earlyText));
ok('status text prints the stderr last line from the field', /workerStderr=boom/.test(earlyText));
const aliveText = _internals.formatResult('status', { ...statusBase, workerState: 'registered-and-alive', workerExitCode: undefined, workerExitSignal: undefined, workerStderrLast: undefined }).text;
ok('a live worker prints only workerState=registered-and-alive',
  /workerState=registered-and-alive/.test(aliveText) && !/workerExitCode=/.test(aliveText));

// ---- 4. launch log: new fields persist, old rows still read ------------------------------
const oldLocal = process.env.LOCALAPPDATA;
const tmp = mkdtempSync(join(tmpdir(), 'wpm-diag-'));
process.env.LOCALAPPDATA = tmp;
try {
  mkdirSync(join(tmp, 'wpm'), { recursive: true });
  writeFileSync(launchLogPath(), '{"pid":11,"target":"old.exe","args":"","ts":1}\nnot-json\n', 'utf8');
  const appended = launchLogAppend({ pid: 22, target: 'new.exe', args: '--x', lastExitCode: 5, stderrFirstLine: 'first stderr' });
  const rows = launchLogRead();
  const oldRow = rows.find((r) => r.pid === 11);
  const newRow = rows.find((r) => r.pid === 22);
  ok('new rows record lastExitCode and stderrFirstLine',
    appended.ok && newRow?.lastExitCode === 5 && newRow?.stderrFirstLine === 'first stderr',
    JSON.stringify(newRow));
  ok('old rows missing the new fields still read without crashing',
    !!oldRow && oldRow.target === 'old.exe' && oldRow.lastExitCode === undefined && oldRow.stderrFirstLine === undefined,
    JSON.stringify(oldRow));
  const raw = readFileSync(launchLogPath(), 'utf8');
  ok('the persisted new line contains both optional fields',
    /"lastExitCode":5/.test(raw) && /"stderrFirstLine":"first stderr"/.test(raw));
  ok('mixed old/new JSONL returns one row per valid line', rows.length === 2, String(rows.length));
} finally {
  if (oldLocal === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = oldLocal;
  rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
