// check-needs-human.mjs — gate: the secure-desktop refusal exists, fires EARLY, and does not block status.
//
// WHY A STRUCTURAL GATE AND NOT A TEST. Provoking this refusal means putting the machine on a secure
// desktop (a UAC prompt or the lock screen), which a build gate must never do: the owner would be locked
// out of the machine to prove a refusal. So the behaviour that CAN be pinned without a secure desktop is
// pinned here, in the two forms that matter:
//   1. text and order inside the engine — the refusal is returned BEFORE any input primitive is touched,
//      because a "needs_human" that arrives after a click is a click that already happened;
//   2. the pure name→verdict table — every row (Default / Winlogon / Screensaver / unknown) is asserted
//      by running the real function under PowerShell, so the interesting rows are not left to prose.
// The runtime probe itself is exercised for the CURRENT desktop (a read, safe on any machine): if this
// session is a normal desk, the probe must say so.
//
// WHAT IT CANNOT DO. It cannot prove the refusal fires during a real UAC prompt. That requires the owner
// at the keyboard, and it is declared as an uncovered reason in tools.json rather than pretended.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(p, 'utf8');
const problems = [];

const win = read('src/engine/win.ps1');
const engine = read('src/engine/engine.ps1');
const worker = read('src/engine/worker.ps1');
const schema = JSON.parse(read('src/schema/tools.json'));

// ---- 1. the probe ------------------------------------------------------------------------------
for (const needle of [
  'function Get-WpmInputDesktopInfo',
  'function Get-WpmDesktopVerdict',
  'OpenInputDesktop',
  'GetUserObjectInformation',
  'CloseDesktop',
]) {
  if (!win.includes(needle)) problems.push(`src/engine/win.ps1: '${needle}' is missing (the probe would answer nothing)`);
}
// UOI_NAME is index 2. A probe that read the wrong index would return an empty name and look like
// "unknown desktop", which is the wrong answer in the dangerous direction.
if (!/GetUserObjectInformation\(\$h,\s*2,/.test(win)) {
  problems.push('src/engine/win.ps1: the probe no longer reads UOI_NAME (index 2) -- the desktop name would be empty');
}
if (!/CloseDesktop\(\$h\)/.test(win)) {
  problems.push('src/engine/win.ps1: the probe never closes the desktop handle it opened (one leak per call)');
}

// ---- 2. the refusal, and its POSITION ----------------------------------------------------------
const refusalAt = engine.indexOf("$result.refusal = 'needs_human'");
if (refusalAt < 0) {
  problems.push("src/engine/engine.ps1: no branch sets refusal = 'needs_human'");
} else {
  // Everything that touches the machine for an action: the UIA walk, the primitive calls, the message
  // door. The refusal has to precede ALL of them, so the earliest one is the comparison point.
  const firstPrimitive = ['Get-WpmFacts', 'Invoke-WpmUia', 'Send-WpmKeyText', 'Set-WpmCursorTakeover',
    'Invoke-WpmDesktopAction', 'PostMessage'].map((s) => engine.indexOf(s)).filter((i) => i >= 0).sort((a, b) => a - b)[0];
  if (firstPrimitive === undefined) problems.push('src/engine/engine.ps1: could not find any primitive call site to order against');
  else if (refusalAt > firstPrimitive) {
    problems.push('src/engine/engine.ps1: needs_human is returned AFTER a primitive call site -- by then something may already have been sent');
  }
}
if (!/\$Action -ne 'status'/.test(engine)) {
  problems.push("src/engine/engine.ps1: the needs_human gate is not exempting status -- the only action that explains the state would be refused too");
}

// ---- 3. status carries the fact (both paths) ---------------------------------------------------
if (!/\$st\.desktop = Get-WpmInputDesktopInfo/.test(worker)) {
  problems.push('src/engine/worker.ps1: status does not attach the desktop probe result, so needsHuman is unreadable');
}
if (!/needsHuman=\$\{r\.desktop\.needsHuman === true\}|needsHuman=/.test(read('lib/index.js'))) {
  problems.push('lib/index.js: the status text does not report needsHuman');
}

// ---- 4. the contract agrees with the code ------------------------------------------------------
const entry = schema.refusals.find((r) => r.code === 'needs_human');
if (!entry) problems.push('src/schema/tools.json: needs_human is not declared in the refusal contract');
else if (!entry.uncoveredReason) problems.push('src/schema/tools.json: needs_human has no uncoveredReason (it cannot be provoked by a gate)');
const carriers = schema.tools.filter((t) => t.refusals.includes('needs_human')).map((t) => t.name);
if (carriers.length < 5) problems.push(`src/schema/tools.json: needs_human is promised by only ${carriers.length} tool(s) -- the engine path covers every targeted action`);
if (carriers.includes('wpm_status')) problems.push('src/schema/tools.json: wpm_status claims needs_human, but status is exempt from that refusal');

// ---- 5. the pure table, run for real -----------------------------------------------------------
const ps = spawnSync('powershell', [
  '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
  ". ./src/engine/win.ps1; " +
  "$rows = @(); " +
  "foreach ($n in @('Default','Winlogon','Screensaver','SomeOtherDesk')) { $v = Get-WpmDesktopVerdict -Name $n; " +
  "$rows += ('{0}={1}' -f $n.ToLower(), [int]$v.needsHuman) }; " +
  "$live = Get-WpmInputDesktopInfo; " +
  "[Console]::Out.WriteLine(($rows -join ',') + ';live=' + $live.name + ';liveNeedsHuman=' + [int]$live.needsHuman)",
], { encoding: 'utf8', cwd: process.cwd() });
const out = `${ps.stdout || ''}${ps.stderr || ''}`.trim();
const line = out.split('\n').map((l) => l.trim()).filter((l) => l.includes('live=')).pop() || '';
const table = line.split(';')[0] || '';
const expected = 'default=0,winlogon=1,screensaver=1,someotherdesk=1';
if (table !== expected) {
  problems.push(`the desktop verdict table is wrong: got '${table}', expected '${expected}'${out ? ` (ps said: ${out.slice(0, 200)})` : ''}`);
} else if (!/live=/.test(line)) {
  problems.push('the probe returned nothing for the CURRENT desktop (it is a read; it must always answer)');
} else if (/liveNeedsHuman=1/.test(line)) {
  // Not a failure: it means the gate ran while the machine really was on a secure desktop. Say so, loudly.
  problems.push('the probe says THIS machine is on a secure desktop right now -- the gate ran while the owner was away; re-run when the desk is back');
}

if (problems.length) {
  console.log(`FAIL: ${problems.length} needs-human problem(s).`);
  for (const p of problems) console.log(`  ${p}`);
  console.log('\nThe refusal exists so a click is never sent into a desktop this process cannot reach.');
  process.exit(1);
}
console.log(`needs-human: probe + verdict table + refusal order + contract (${carriers.length} tools) agree`);
