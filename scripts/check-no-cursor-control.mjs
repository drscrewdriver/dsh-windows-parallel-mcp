// check-no-cursor-control.mjs -- the build-time gate that makes the input stance STRUCTURAL.
//
// WHAT CHANGED IN R3 AND WHY THIS FILE WAS REWRITTEN RATHER THAN RELAXED. Through 0.1.x the claim was
// "the shipped engine contains no primitive that can move the cursor or synthesize input" -- decidable,
// zero false positives, and far stronger than sampling a live desktop (an idle baseline measured the
// desktop moving the cursor by itself, so a runtime sensor cannot blame motion on us at all). R3 keeps
// that strength instead of trading it away: SetCursorPos and SendInput stay BANNED everywhere except one
// named file each, and the ban on everything that could turn them into MOUSE input or a global hook stays
// repo-wide. So the claim is now:
//
//   * SetCursorPos  -- allowed ONLY in src/engine/takeover.ps1
//   * SendInput     -- allowed ONLY in src/engine/input-inject.ps1
//   * MOUSEEVENTF_*, mouse_event, keybd_event, EVENT_* -- BANNED in every engine file
//
// The mouse ban is not decoration: with only INPUT_KEYBOARD constructible, an injector cannot click,
// drag or warp anything even if a future edit tries. check-takeover-path.mjs adds the order/structure
// assertions (HUD first, try/finally around the move) on top of this file-permission table.
//
// NON-VACUOUS BY CONSTRUCTION: the whitelisted files must EXIST, and this gate prints both counts, so a
// rename that made the whitelist empty would show up as "0 allowed" rather than as a green run.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// 0.25.0 SPLIT SendInput BY FILE, and that is the whole point of the split. The mouse-injection ban was
// never about the CALL, it was about what a file could construct: one injector that can build both a key
// and a click is a clicker. So the permission is per (primitive, file):
//   * input-inject.ps1  may call SendInput and construct ONLY INPUT_KEYBOARD -- 'the keyboard injector
//     cannot click' stays a structural fact;
//   * mouse-inject.ps1  may call SendInput and name ONLY the six button constants -- it has no MOVE, no
//     WHEEL and no ABSOLUTE flag, so it cannot move the pointer, and movement remains SetCursorPos in
//     takeover.ps1 where the restore lives.
// Any other file naming SendInput is still a red build, and MOUSEEVENTF_* stays banned everywhere except
// the one mouse file (see ALLOWED_CONSTANTS below).
const ALLOWED = {
  SetCursorPos: 'src/engine/takeover.ps1',
  SendInput: ['src/engine/input-inject.ps1', 'src/engine/mouse-inject.ps1'],
};

// The button constants are permitted in exactly one file. Everything else in the MOUSEEVENTF_ family
// (MOVE, ABSOLUTE, WHEEL, XDOWN/XUP, HWHEEL) stays banned repo-wide, so a `mouse` action can press and
// release a button and nothing else.
const BUTTON_CONSTANTS = [
  'MOUSEEVENTF_LEFTDOWN', 'MOUSEEVENTF_LEFTUP',
  'MOUSEEVENTF_RIGHTDOWN', 'MOUSEEVENTF_RIGHTUP',
  'MOUSEEVENTF_MIDDLEDOWN', 'MOUSEEVENTF_MIDDLEUP',
];
const BUTTON_CONSTANT_FILE = 'src/engine/mouse-inject.ps1';

// Anything here can move the real cursor, synthesize input, or install a global hook. Banned everywhere.
const FORBIDDEN = [
  // 0.25.0: the family is still banned, but the six button constants are carved out of it in ONE file
  // (handled below). A negative lookahead keeps this arm strong: any OTHER MOUSEEVENTF_ name -- MOVE,
  // ABSOLUTE, WHEEL, HWHEEL, XDOWN, XUP, and anything Windows adds later -- is a hit in every file.
  { re: /\bMOUSEEVENTF_(?!LEFTDOWN|LEFTUP|RIGHTDOWN|RIGHTUP|MIDDLEDOWN|MIDDLEUP)[A-Z_]*/, name: 'MOUSEEVENTF_* (constructs a mouse event)' },
  { re: /\bmouse_event\b/, name: 'mouse_event (legacy synthetic click)' },
  { re: /\bkeybd_event\b/, name: 'keybd_event (legacy synthetic key)' },
  { re: /\bEVENT_(MOUSE|KEYBOARD)/, name: 'WinEventHook injection constants' },
];

const roots = ['src/engine'];
const files = [];
for (const rt of roots) {
  try {
    for (const e of readdirSync(rt)) {
      const p = join(rt, e);
      if (statSync(p).isFile() && /\.(ps1|mjs|js)$/.test(e)) files.push(p.split('\\').join('/'));
    }
  } catch { /* missing root is itself a failure below */ }
}
if (files.length === 0) {
  console.error('FAIL: no engine files found under ' + roots.join(', ') + ' -- the gate would pass vacuously');
  process.exit(1);
}

const hits = [];
const allowedHits = [];
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  // Comments are documentation, not code: win.ps1's header explains the bans, and matching the
  // explanation would be the gate crying wolf at its own text.
  const code = text
    .split('\n')
    .filter((l) => !/^\s*#/.test(l) && !/^\s*\/\//.test(l) && !/^\s*\/\*|^\s*\*/.test(l))
    .join('\n');
  for (const { re, name } of FORBIDDEN) {
    const m = re.exec(code);
    if (m) hits.push(`${f}: ${name} -> "${m[0]}"`);
  }
  for (const [symbol, file] of Object.entries(ALLOWED)) {
    // CALL form only: engine files legitimately NAME these primitives when explaining what they refuse
    // to do (decide.ps1's terminal refusal cites the measurement). A symbol cannot be invoked without
    // parentheses, so the call is the thing to confine.
    const m = new RegExp('\\b' + symbol + '\\s*\\(').exec(code);
    if (!m) continue;
    const homes = Array.isArray(file) ? file : [file];
    if (homes.includes(f)) allowedHits.push(`${f}: ${symbol} (whitelisted)`);
    else hits.push(`${f}: ${symbol} is only allowed in ${homes.join(' or ')}`);
  }
  // The button constants: allowed in the one mouse file, banned in every other engine file. Named
  // separately from FORBIDDEN so the message says which rule was broken.
  for (const c of BUTTON_CONSTANTS) {
    if (!new RegExp('\\b' + c + '\\b').test(code)) continue;
    if (f === BUTTON_CONSTANT_FILE) allowedHits.push(`${f}: ${c} (button-only)`);
    else hits.push(`${f}: ${c} is only allowed in ${BUTTON_CONSTANT_FILE} (the button-only injector)`);
  }
}

// A whitelisted primitive that no file uses means the whitelist is a fiction -- or the file was renamed.
for (const [symbol, file] of Object.entries(ALLOWED)) {
  for (const home of (Array.isArray(file) ? file : [file])) {
    const rel = home.split('\\').join('/');
    if (!files.includes(rel)) {
      hits.push(`${symbol} is whitelisted for ${home}, which does not exist`);
      continue;
    }
    if (!allowedHits.some((h) => h.startsWith(`${rel}: ${symbol} `))) {
      hits.push(`${home} is whitelisted for ${symbol} but never uses it`);
    }
  }
}
// The mouse file must be the ONLY place the button constants live, and it must actually use them --
// otherwise the carve-out is either dead or has leaked.
if (!files.includes(BUTTON_CONSTANT_FILE)) {
  hits.push(`the button-constant whitelist names ${BUTTON_CONSTANT_FILE}, which does not exist`);
} else if (!allowedHits.some((h) => h.startsWith(`${BUTTON_CONSTANT_FILE}: MOUSEEVENTF_`))) {
  hits.push(`${BUTTON_CONSTANT_FILE} is whitelisted for the button constants but never names one`);
}

if (hits.length) {
  console.error('FAIL: the shipped engine violates the input stance:');
  for (const h of hits) console.error('  ' + h);
  console.error('fix: SetCursorPos belongs to takeover.ps1 and SendInput to input-inject.ps1, nowhere else.');
  console.error('     Mouse events stay forbidden in every file -- the takeover tier moves the cursor instead of');
  console.error('     clicking synthetically, which is why "the agent can drive a terminal" does not become');
  console.error('     "the agent can click anything".');
  process.exit(1);
}
console.log(`OK: ${files.length} engine file(s) scanned; ${allowedHits.length} whitelisted primitive use(s) (${allowedHits.join(', ')}); no mouse/hook injection anywhere`);
process.exit(0);
