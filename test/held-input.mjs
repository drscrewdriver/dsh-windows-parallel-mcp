// held-input.mjs -- the press-and-hold contract, made executable.
//
// WHY THIS FILE EXISTS. 0.25.0 added `mouse` down/up across calls and the one-gesture `drag`, but no
// suite pinned the HELD SEMANTICS themselves:
//   * test/engine-coverage-test.ps1 checks only the foreground-refusal branch;
//   * test/plugin-test.mjs checks only the host gate (mouseInjectAllowed / policy / takeover);
//   * bdd/src/engine/mouse-inject.feature is a GENERATED anchor mirror -- two 【现状】 scenarios,
//     zero behaviour (a new .feature under bdd/ would trip bdd-anchors as an orphan).
// docs/held-input-contract.md states the BDD scenarios; this file is their TDD half. Every assertion
// is decidable from shipped bytes without a desktop and without sending a single input event.
//
// These assertions describe the product semantics ("a hold is two explicit halves"), not the current
// implementation's incidental shape. If one goes red after a behaviour change, decide which is wrong:
// the change or the contract -- do not edit the assertion to make the build green.
//
// Exit code 1 on any failed assertion.
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

let pass = 0;
const failures = [];
function ok(name, condition, detail = '') {
  if (condition) { pass += 1; console.log(`  PASS  ${name}`); }
  else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` :: ${detail}` : ''}`); }
}

// ---------------------------------------------------------------------------------------------
// A. The schema must SAY what a hold is. An agent only knows "down holds / up releases" from the
//    tool description; if that sentence is weakened, the two-call gesture becomes undiscoverable.
// ---------------------------------------------------------------------------------------------
const contract = JSON.parse(read('src/schema/tools.json'));
const tool = (name) => contract.tools.find((t) => t.name === name);
const mouse = tool('wpm_mouse');
const drag = tool('wpm_drag');
const key = tool('wpm_key');

ok('wpm_mouse is an L1 action', !!mouse && mouse.action === 'mouse' && mouse.level === 1);
ok('  direction is down|up plus explicit click (no implicit click)',
  !!mouse && JSON.stringify(mouse.inputSchema.properties.direction.enum) === '["down","up","click"]',
  JSON.stringify(mouse?.inputSchema?.properties?.direction?.enum));
ok('  the direction field promises down holds and up releases across calls',
  /down presses and holds/.test(mouse?.inputSchema?.properties?.direction?.description ?? '')
  && /up releases it/.test(mouse?.inputSchema?.properties?.direction?.description ?? ''));
ok('  the top-level description states the two-call hold across actions',
  /'down' then later 'up' across calls, for a hold that spans another action/.test(mouse?.description ?? ''));
ok('  the direction field names the one-gesture alternative',
  /use action=drag for one gesture/.test(mouse?.inputSchema?.properties?.direction?.description ?? ''));
ok('  this path never synthesises a cursor move and always restores it',
  /never synthesises a move/.test(mouse?.description ?? '') && /always restored/.test(mouse?.description ?? ''));
ok('  takeover:true is required, not implied',
  mouse?.inputSchema?.properties?.takeover?.default === false
  && /Required true/.test(mouse.inputSchema.properties.takeover.description));
ok('wpm_drag is the one-press/move/release counterpart',
  !!drag && /move by deltaX\/deltaY and release/.test(drag.description));
ok('wpm_key documents the same down/up-across-calls shape (parity of hold semantics)',
  !!key && /down \/ up across calls/.test(key.description));

// ---------------------------------------------------------------------------------------------
// B. The host half must not silently coerce a hold into a click, and must not downgrade the gate.
// ---------------------------------------------------------------------------------------------
const idx = read('lib/index.js');
ok('host normalises direction to down|up|click only (anything else becomes down)',
  /args\.direction === 'up' \? 'up' : args\.direction === 'click' \? 'click' : 'down'/.test(idx));
ok('mouse gate requires switch AND full ceiling AND explicit takeover',
  /actionName === 'mouse' && \(!settings\.mouseInjectAllowed \|\| settings\.policy !== 'full' \|\| args\.takeover !== true\)/.test(idx));
ok('mouse gate refuses rather than serving a message-door click',
  /refused rather than served by a window-message click/.test(idx));
const workerPs = read('src/engine/worker.ps1');
ok('worker forwards mouse x/y to the engine takeover primitive',
  /-Action mouse `[\s\S]{0,120}-X \(\[int\]\(Get-Arg \$req 'x' -1\)\) -Y \(\[int\]\(Get-Arg \$req 'y' -1\)\)/.test(workerPs));
ok('subagent sessions are fenced off from the loud path',
  /subagent/.test(mouse?.description ?? ''));

// ---------------------------------------------------------------------------------------------
// C. The engine half must treat mouse as injection (no message-door substitute) and require the
//    takeover the host already authorised. The foreground assertion is repeated at send time --
//    same rule as keyboard injection -- so "up" cannot land in a window the owner did not choose.
// ---------------------------------------------------------------------------------------------
const eng = read('src/engine/engine.ps1');
ok('engine has no message door for mouse (it is injection, not a door)',
  /\$facts\.messageDoor = \$false/.test(eng) && /\$Action -eq 'key' -or \$Action -eq 'mouse'/.test(eng));
ok('engine refuses mouse without a requested takeover',
  /-not \$facts\.takeoverRequested/.test(eng) && /mouse_inject_unavailable/.test(eng));
ok('engine repeats the foreground assertion at send time for held KEY input',
  /foreground assertion is repeated here, at the moment of sending/.test(eng));
ok('engine delegates the MOUSE foreground assertion to the injector',
  /what the engine adds is the foreground assertion/.test(eng));

// ---------------------------------------------------------------------------------------------
// D. The injector must construct only the six button halves, never a move/wheel/side-button. A
//    second way to move the pointer would be a second thing to remember to put back.
// ---------------------------------------------------------------------------------------------
const mi = read('src/engine/mouse-inject.ps1');
const code = mi.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n');
for (const flag of ['LEFTDOWN', 'LEFTUP', 'RIGHTDOWN', 'RIGHTUP', 'MIDDLEDOWN', 'MIDDLEUP']) {
  ok(`MOUSEEVENTF_${flag} is exposed`, code.includes('MOUSEEVENTF_' + flag));
}
ok('no MOVE / ABSOLUTE / WHEEL / side-button primitive came back',
  !/MOUSEEVENTF_(MOVE|ABSOLUTE|WHEEL|XDOWN|XUP)/.test(code));
ok('SendButton maps (button, up) to exactly one flag', /FlagsFor\(int button, bool up\)/.test(code));
ok('SendButton sends dx=0 and dy=0 -- the press lands where takeover placed the cursor',
  /mi\.dx = 0; one\[0\]\.mi\.dy = 0/.test(code));
ok('the foreground is asserted BEFORE the button is sent',
  code.indexOf('ForegroundRoot()') >= 0
  && code.indexOf('ForegroundRoot()') < code.indexOf('SendButton($b, $up)'));
ok('a wrong foreground answers ok=false/sent=0 and names the reason',
  /ok = \$false; sent = 0/.test(mi) && /not the foreground window/.test(mi));
ok('mouse injection is stateless: no held-button registry is written to disk',
  !/(Set-Content|Out-File|Add-Content|WriteAllText|Export-Csv)/.test(code));

// ---------------------------------------------------------------------------------------------
// D2. L1 gate/struct repair (candidate 0.40.1): a mouse takeover on a doorless modern window is
//     real input just like keyInput:inject, its cursor must be positioned/restored, and the Win32
//     INPUT struct must be its real size or SendInput rejects every event.
// ---------------------------------------------------------------------------------------------
const decide = read('src/engine/decide.ps1');
ok('doorless mouse takeover is allowed through the input channel without keyInput',
  /\$Facts\.takeoverRequested -and \(\$Facts\.keyInjectRequested -or \$Facts\.action -eq 'mouse'\) -and \$Facts\.factsMeasured/.test(decide));
ok('mouse and click both expose forceUserActive in the public schema',
  mouse?.inputSchema?.properties?.forceUserActive?.type === 'boolean'
  && mouse?.inputSchema?.properties?.forceUserActive?.default === false
  && tool('wpm_click')?.inputSchema?.properties?.forceUserActive?.type === 'boolean');
ok('takeover positions the cursor for mouse as well as click',
  /\$Action -eq 'click' -or \$Action -eq 'mouse'/.test(eng));
ok('mouse injector INPUT struct has exactly type+mi (no pad fields)',
  /public struct INPUT\s*\{\s*public uint type; public MOUSEINPUT mi;\s*\}/.test(code)
  && !/public int pad0|public int pad1/.test(code));

// ---------------------------------------------------------------------------------------------
// E. Keyboard parity: the other held primitive documents that "up" must be sendable on its own,
//    because a failed sequence leaving a held key is the failure mode BOTH injectors share. The
//    BDD doc records this as a known trade-off, not as a mouse-only bug; this assertion keeps the
//    principle visible in the codebase.
// ---------------------------------------------------------------------------------------------
const ii = read('src/engine/input-inject.ps1');
ok('keyboard documents the stuck-key principle for a partial up',
  /must be sendable on its own or a failed sequence leaves a key stuck/.test(ii));


// ---------------------------------------------------------------------------------------------
// F. Keyboard hold parity and the drag fallback contract (KS-1..KS-4).
// ---------------------------------------------------------------------------------------------
const keyDir = key?.inputSchema?.properties?.direction;
ok('wpm_key exposes direction press|down|up',
  JSON.stringify(keyDir?.enum) === '["press","down","up"]',
  JSON.stringify(keyDir?.enum));
ok('the direction field promises down/up hold a key across calls',
  /down \/ up hold a key across calls/.test(keyDir?.description ?? ''));
ok('wpm_key requires the target to be the foreground window',
  /must be the foreground window/.test(key?.inputSchema?.properties?.hwnd?.description ?? ''));
ok('wpm_drag schema promises the L4 message door first',
  /window messages \(L4, zero foreground change\)/.test(drag?.description ?? ''));
ok('wpm_drag schema promises L1 bounded segments, restore and dragSegments reporting',
  /bounded segments/.test(drag?.description ?? '')
  && /cursor always restored/.test(drag?.description ?? '')
  && /reports door, level and how many segments/.test(drag?.description ?? ''));
ok('engine message drag uses MessageDrag and reports dragSegments=1',
  /\[WpmWin\]::MessageDrag\(/.test(eng) && /dragSegments = 1/.test(eng));
ok('engine refuses doorless drag naming the L1 takeover alternative',
  /use takeover:true to drag with the real cursor \(L1\)/.test(eng));
const fgProbe = '$fgNow = Test-WpmTargetForeground -Hwnd $Hwnd';
const keyBranch = "} elseif ($Action -eq 'key')";
const fgAt = eng.indexOf(fgProbe);
const keyAt = eng.indexOf(keyBranch);
ok('engine asserts foreground at send time before the held KEY send branch',
  fgAt >= 0 && keyAt > fgAt && eng.slice(fgAt, keyAt).includes("$result.refusal = 'keyinject_unavailable'"));
ok('input-inject sends the up half as its own KEYEVENTF_KEYUP event',
  ii.includes("$flags = if ($Direction -eq 'up') { 0x0002 } else { 0 }")
  && ii.includes('Send-WpmVkPress'));

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
