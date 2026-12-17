// check-elevation.mjs — the privileged helper's two-sided invariants, checked without a desktop.
//
// WHY A GATE AND NOT ONLY A TEST. test/elevation-helper-test.ps1 proves the protocol by RUNNING it, and it
// is a desktop arm: it spawns a helper and a target window. That is the right proof and the wrong home for
// `npm run check`, which must stay fast and must not touch the owner's screens. The pieces that are PURE
// TEXT AGREEMENTS between two files -- the string both sides sign, the message constants the helper
// duplicates, and which settings the stdio server is allowed to activate -- are decidable here in
// milliseconds, and they are the pieces whose failure mode is silent: a helper that rejects every frame
// because one field moved looks identical to an attacker, and a config field that never reaches the MCP
// server looks identical to a field nobody added.
//
// SELF-TESTED, per this repo's rule for any gate that parses source: the extractor is run against a broken
// fixture and must report the break. A gate that passes because its parser found nothing is worse than no
// gate, because it buys confidence in both directions.
import { readFileSync } from 'node:fs';

const problems = [];
const fail = (m) => problems.push(m);

const fHelper = readFileSync('src/engine/elevation-helper.ps1', 'utf8');
const fClient = readFileSync('src/engine/elevation.ps1', 'utf8');
const fEngine = readFileSync('src/engine/engine.ps1', 'utf8');
const fWorkerClient = readFileSync('lib/engine.js', 'utf8');
const fWin = readFileSync('src/engine/win.ps1', 'utf8');
const fIndex = readFileSync('lib/index.js', 'utf8');
const fMcp = readFileSync('lib/mcp-server.mjs', 'utf8');
const fPack = readFileSync('scripts/check-pack.mjs', 'utf8');
const fConfig = readFileSync('lib/config.js', 'utf8');

/**
 * Pull the element list out of a PowerShell canonical builder: the top-level comma-separated items of the
 * `@( ... ) -join '|'` expression. Depth-tracked, because every element contains nested calls with their
 * own commas -- counting commas naively reports twelve fields for a nine-field string, and the gate would
 * then pass on a shape it cannot read.
 * @param {string} src @param {string} fnName @returns {string[]|null}
 */
function canonicalElements(src, fnName) {
  const at = src.indexOf(`function ${fnName}`);
  if (at < 0) return null;
  const open = src.indexOf('@(', at);
  const close = src.indexOf('-join', open);
  if (open < 0 || close < 0 || close < open) return null;
  const body = src.slice(open + 2, close);
  const items = [];
  let depth = 0;
  let cur = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { items.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) items.push(cur.trim());
  return items;
}

/** The last single-quoted literal in an element, which is the field name or sentinel it contributes. */
function lastLiteral(item) {
  const m = [...item.matchAll(/'([^']*)'/g)];
  return m.length ? m[m.length - 1][1] : '';
}

// ---- 1. the signature contract ---------------------------------------------------------------------
const CLIENT_FIELDS = ['v1', 'action', 'hwnd', 'child', 'x', 'y', 'text', 'replace', 'caret', 'op', 'width', 'height'];
const cItems = canonicalElements(fClient, 'Get-WpmElevCanonical');
const hItems = canonicalElements(fHelper, 'Get-WpmCanonical');
if (!cItems) fail('client canonical builder Get-WpmElevCanonical not found in src/engine/elevation.ps1');
if (!hItems) fail('helper canonical builder Get-WpmCanonical not found in src/engine/elevation-helper.ps1');
if (cItems && hItems) {
  if (cItems.length !== CLIENT_FIELDS.length) {
    fail(`client canonical has ${cItems.length} elements, contract says ${CLIENT_FIELDS.length}`);
  }
  if (hItems.length !== cItems.length) {
    fail(`the two canonical builders disagree: client ${cItems.length} fields vs helper ${hItems.length}`);
  }
  if (lastLiteral(cItems[0]) !== 'v1' || lastLiteral(hItems[0]) !== 'v1') {
    fail(`both builders must open with the version sentinel 'v1' (got '${lastLiteral(cItems[0])}' / '${lastLiteral(hItems[0])}')`);
  }
  // Field NAMES must appear in the same order on both sides. The helper reads them as string keys off the
  // decoded frame; the client reads them as parameters. Renaming one side's key is the drift that makes
  // every frame fail auth, and it is invisible until a helper is actually running.
  for (const field of CLIENT_FIELDS.slice(1)) {
    const hc = hItems.findIndex((x) => x.includes(`'${field}'`));
    const cc = cItems.findIndex((x) => x.includes(`'${field}'`) || x.includes(`$${field[0].toUpperCase()}${field.slice(1)}`));
    if (hc < 0) fail(`helper canonical no longer reads the '${field}' field`);
    if (cc < 0) fail(`client canonical no longer carries the '${field}' field`);
    if (hc >= 0 && cc >= 0 && hc !== cc) fail(`'${field}' sits at position ${hc} in the helper and ${cc} in the client`);
  }
}

// ---- 2. the duplicated message constants -----------------------------------------------------------
// The helper re-declares the primitives it needs instead of loading win.ps1 (see the header there for why).
// A copy is only safe while it MEANS the same thing, so every shared constant is compared numerically.
const SHARED = ['WM_CHAR', 'WM_SETTEXT', 'WM_GETTEXT', 'WM_GETTEXTLENGTH', 'EM_SETSEL', 'EM_GETSEL', 'SMTO_ABORTIFHUNG'];
/** @param {string} src @returns {Record<string, string>} */
function constMap(src) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const m of src.matchAll(/(?:public\s+const\s+uint|const\s+uint)\s+(\w+)\s*=\s*0x([0-9A-Fa-f]+)/g)) {
    out[m[1]] = m[2].toUpperCase();
  }
  // `A = 0x1, B = 0x2` on one line yields several names; the regex above catches only the first, so the
  // same line is scanned for continuation pairs.
  for (const m of src.matchAll(/(?:public\s+const\s+uint|const\s+uint)\s+[^;\n]+/g)) {
    for (const pair of m[0].matchAll(/(\w+)\s*=\s*0x([0-9A-Fa-f]+)/g)) out[pair[1]] = pair[2].toUpperCase();
  }
  return out;
}
const winC = constMap(fWin);
const helpC = constMap(fHelper);
for (const name of SHARED) {
  if (!(name in winC)) fail(`win.ps1 no longer declares ${name}; the shared-constant list needs updating`);
  else if (!(name in helpC)) fail(`the helper does not declare ${name}, which its executor depends on`);
  else if (winC[name] !== helpC[name]) fail(`${name} differs: win.ps1 0x${winC[name]} vs helper 0x${helpC[name]}`);
}
// THE MOUSE MESSAGES HAVE NO NAMES IN win.ps1 -- it sends 0x0201/0x0202 as literals inside MessageClick
// (win.ps1:327). Reading the literals it actually passes is the comparison that means something; listing
// WM_LBUTTONDOWN as a "shared named constant" would have been a gate asserting a fact neither file states.
const clickAt = fWin.indexOf('MessageClick(IntPtr child');
const clickEnd = fWin.indexOf('MessageText(', clickAt);
const winClick = [...fWin.slice(clickAt, clickEnd > 0 ? clickEnd : clickAt + 1200)
  .matchAll(/SendMessageW\(child,\s*0x([0-9A-Fa-f]{4})/g)].map((m) => m[1].toUpperCase());
if (winClick.length < 2) {
  fail('could not read the two mouse messages out of win.ps1 MessageClick; the comparison is blind');
} else {
  const pair = [['WM_LBUTTONDOWN', winClick[0]], ['WM_LBUTTONUP', winClick[1]]];
  for (const [name, hex] of pair) {
    if (!(name in helpC)) fail(`the helper does not declare ${name}`);
    else if (helpC[name] !== hex) fail(`${name} differs: win.ps1 sends 0x${hex}, the helper sends 0x${helpC[name]}`);
  }
}

// ---- 2b. the duplicated WINDOW primitives, and the op vocabulary ----------------------------------
// The `window` verb (0.23.0) copies Invoke-WpmWindowOp's numbers as well as its messages. These four are
// `const int`, which the uint scanner above deliberately does not claim, so they get their own comparison;
// a SW_MINIMIZE that drifted to 3 would still "work" on most windows and be unverified on none of them.
const SHARED_INT = ['SW_MINIMIZE', 'SW_RESTORE', 'GWL_EXSTYLE', 'WS_EX_TOPMOST'];
/** @param {string} src @returns {Record<string, string>} */
function intConstMap(src) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const m of src.matchAll(/(?:public\s+const\s+int|const\s+int)\s+[^;\n]+/g)) {
    for (const pair of m[0].matchAll(/(\w+)\s*=\s*(-?0x[0-9A-Fa-f]+|-?\d+)/g)) out[pair[1]] = pair[2].toLowerCase();
  }
  return out;
}
const winI = intConstMap(fWin);
const helpI = intConstMap(fHelper);
for (const name of SHARED_INT) {
  if (!(name in winI)) fail(`win.ps1 no longer declares ${name}; the shared-int list needs updating`);
  else if (!(name in helpI)) fail(`the helper does not declare ${name}, which its window branch depends on`);
  else if (winI[name] !== helpI[name]) fail(`${name} differs: win.ps1 ${winI[name]} vs helper ${helpI[name]}`);
}
// MakeTopmostNoActivate is a flag COMBINATION, not a constant, and the combination is the behaviour: swap
// one of the three bits and the raise either activates the window or moves it. Read the call, not a name.
const topAtWin = fWin.indexOf('public static bool MakeTopmostNoActivate');
const topAtHelp = fHelper.indexOf('public static bool TopmostNoActivate');
if (topAtWin < 0) fail('win.ps1 no longer has MakeTopmostNoActivate to compare against');
if (topAtHelp < 0) fail('the helper no longer has TopmostNoActivate; its topmost op has no primitive');
if (topAtWin >= 0 && topAtHelp >= 0) {
  const flagsOf = (/** @type {string} */ text) => {
    const m = /SetWindowPos\([^\n]*?0x([0-9A-Fa-f]+)u\s*\|\s*0x([0-9A-Fa-f]+)u\s*\|\s*0x([0-9A-Fa-f]+)u/.exec(text);
    return m ? [m[1], m[2], m[3]].sort().join('|') : '';
  };
  const fw = flagsOf(fWin.slice(topAtWin, topAtWin + 400));
  const fh = flagsOf(fHelper.slice(topAtHelp, topAtHelp + 400));
  if (!fw) fail('could not read the three SWP flags out of win.ps1 MakeTopmostNoActivate');
  else if (!fh) fail('could not read the three SWP flags out of the helper TopmostNoActivate');
  else if (fw !== fh) fail(`the topmost flag set differs: win.ps1 0x${fw} vs helper 0x${fh}`);
}
// The five ops the schema advertises must be the five the helper names, and an unknown one must be refused
// by name. This is the closed vocabulary again, one level down: `window` is not "whatever ShowWindow takes".
const opEnum = JSON.parse(readFileSync('src/schema/tools.json', 'utf8'))
  .tools.flatMap((t) => Object.values(t.inputSchema?.properties ?? {}))
  .flatMap((p) => (p && Array.isArray(p.enum) && p.enum.includes('minimize') ? [p.enum] : []))[0];
if (!opEnum) fail('could not read the window op enum out of src/schema/tools.json');
else {
  for (const op of opEnum) {
    if (!fHelper.includes(`'${op}' {`)) fail(`the helper does not implement the advertised window op '${op}'`);
  }
  if (!fHelper.includes('unknown_window_op')) fail('the helper lost its unknown-window-op default');
  if (!fHelper.includes('not_top_level')) fail('the helper no longer binds a window op to a top-level hwnd');
}

// ---- 3. what the helper is forbidden to hold -------------------------------------------------------
// Redundant with check-no-cursor-control.mjs ON PURPOSE. That gate proves the shipped engine has no cursor
// primitive; this one states what the PRIVILEGED process in particular may not do, because the argument
// "we banned mouse injection" is materially weaker if some later change adds it to a High-IL helper and the
// only thing noticing is a reviewer reading a file almost nothing opens.
for (const banned of ['SendInput', 'SetCursorPos', 'mouse_event', 'keybd_event', 'MOUSEEVENTF_', 'EVENT_MODIFY']) {
  if (fHelper.includes(banned)) fail(`the elevation helper declares ${banned}; it is a message-only delegate`);
}
if (!fHelper.includes('unknown_action')) fail('the helper lost its closed-vocabulary default branch');
if (!fHelper.includes('child_not_under_target')) fail('the helper no longer binds the child handle to the named target');
// The idle self-destruct is the second of the two kill conditions, and it shipped broken for one release
// because `$idleMs` and `$IdleMs` are THE SAME VARIABLE to PowerShell: the elapsed time was written into the
// budget and then compared with itself, so the exit could never fire while the header promised it. Only the
// POSITIVE shape is pinned here (a text ban on the old spelling would fight the prose that explains why the
// old spelling was wrong, and a gate that argues with the documentation gets muted); reverting the
// comparison fails this assertion, which is the same protection with less collateral damage.
if (!/\$sinceMs\s*-gt\s*\$IdleMs/.test(fHelper)) fail('the helper no longer compares elapsed time against the idle budget (the case-insensitive collision of $idleMs with the $IdleMs parameter is why this line exists)');

// ---- 3b. the digest must not come from a cmdlet -------------------------------------------------
// `Get-FileHash` is the obvious way to hash a file and the WRONG one here: cmdlet resolution depends on
// module autoload, which was observed to differ between a directly spawned powershell arm and an
// npm-spawned one on the SAME machine and file. A `script=` field that silently empties out in half the
// launch environments reads as "the bytes match", so both sides hash through the assembly the file already
// depends on. Measured once, then made a rule. The pattern looks for a CALL (cmdlet plus a parameter),
// because both files name Get-FileHash in the prose that explains why it is not used, and banning the word
// would make the gate fight the documentation.
const hashCall = /Get-FileHash\s+-\w/;
for (const [label, src] of [['elevation.ps1', fClient], ['elevation-helper.ps1', fHelper]]) {
  if (hashCall.test(src)) fail(`${label} hashes via a Get-FileHash call; use Get-WpmSha256Hex (cmdlet resolution is not stable across spawn paths)`);
}
if (!fClient.includes('SHA256]::Create()')) fail('the worker side no longer hashes through SHA256 directly');
if (!fHelper.includes('script=')) fail('the helper no longer records which bytes it started from');
if (!fClient.includes('helperSha256')) fail('Get-WpmElevStatus no longer reports the helper digest the owner consented to');

// ---- 3c. the accept must be posted before anything slow ------------------------------------------
// Measured 2026-12-04: the High-IL helper died within a second of `outcome=online`, the audit showed only
// `stop offline`, and the crash record named `BeginWaitForConnection` with Win32 233 ("The pipe is being
// closed."). A client that attaches between CreateNamedPipe and the first wait leaves the instance
// CONNECTED, which is a state ConnectNamedPipe cannot wait in, so the post either succeeds instantly or
// throws -- and an uncaught throw here terminates a process the owner paid a UAC prompt for. The fix has a
// SHAPE, not just a try/catch: the first post has to sit above the integrity read, the self-hash and the
// start-up audit line, because that ordering is what shrinks the window. Pinning the shape is the point of
// this arm; a gate that only checks "there is a catch somewhere" would pass the old file.
const bootPost = /\$pending\s*=\s*Start-WpmAccept\s+-Server\s+\$server/;
const startAudit = /Write-WpmAudit[^\n]*-Action\s+'start'/;
const acceptPostedFirst = (src) => {
  const a = src.search(bootPost);
  const b = src.search(startAudit);
  return a >= 0 && b >= 0 && a < b;
};
const FIX_POST_FIRST = "$pending = Start-WpmAccept -Server $server\nWrite-WpmAudit -Action 'start' -Outcome 'online'\n";
const FIX_POST_LAST = "Write-WpmAudit -Action 'start' -Outcome 'online'\n$pending = Start-WpmAccept -Server $server\n";
if (!acceptPostedFirst(fHelper)) fail('the helper no longer posts its first accept through Start-WpmAccept ABOVE the start-up audit line; the slow work in between is the window a client attaches through');
const postCalls = (fHelper.match(/\.BeginWaitForConnection\(/g) || []).length;
if (postCalls !== 1) fail(`the helper posts the accept in ${postCalls} places; exactly one, inside Start-WpmAccept, so no call site is unguarded`);
if (!fHelper.includes('GetNamedPipeClientProcessId')) fail('the helper no longer identifies the process on the other end of the pipe');
if (!fHelper.includes('begin_failed_')) fail('a failed accept post no longer reaches the audit log with a count');
if (!fHelper.includes('crashed_')) fail('the helper no longer records an unexpected exit reason; a privileged process that dies silently is undebuggable');
// THE READINESS BRANCH IS STATIC-TESTED, NOT TIMING-TESTED. Whether a client manages to attach before the
// post is a microsecond race, and an assertion that the race occurred would be flaky in the direction that
// matters least (the fix makes it rare). What must not rot is the branch that handles it, so its shape is
// pinned here: one function, both calls inside it, and the outcome that proves it ran.
const acceptFn = (fHelper.match(/function Start-WpmAccept[\s\S]*?\nfunction /) || [''])[0];
if (!acceptFn) fail('Start-WpmAccept could not be isolated; the gate no longer sees the accept post');
else {
  if (!acceptFn.includes('.BeginWaitForConnection(')) fail('Start-WpmAccept no longer posts the wait it is named for');
  if (!acceptFn.includes('GetNamedPipeClientProcessId(')) fail('Start-WpmAccept no longer decides readiness through GetNamedPipeClientProcessId');
}
// The state query was tried first and CANNOT answer for a server-side handle (measured: it failed while a
// client was attached, which turned every recoverable race into begin_failed). Prose may name it; a binding
// may not come back.
if (/public static extern bool GetNamedPipeHandleState/.test(fHelper)) fail('the helper declares GetNamedPipeHandleState again; on a server handle it always answers "unreadable", which is why readiness uses the client-pid call');
if (!fHelper.includes('early_connect_')) fail('an early connect is no longer recorded; a race that is not observable cannot be told apart from a race that never happened');
// EVERY GIVE-UP PATH WRITES ITS OWN GOODBYE. Measured: the helper left `stop offline` with no exit reason
// twice in one afternoon while the two "counted, not fatal" catches were doing exactly what they were
// written to do -- the log only said the pipe stopped. A silent departure on any of these branches is the
// one debugging failure this file is not allowed to have, because the process that leaves is the one whose
// console nobody can open.
for (const leave of ['begin_gave_up', 'accept_gave_up', 'reopen_failed', 'parent_gone', 'idle_', 'crashed_']) {
  if (!fHelper.includes(`Outcome '${leave}`) && !fHelper.includes(`Outcome "${leave}`) && !fHelper.includes(`"${leave}`)) {
    fail(`the helper no longer audits a departure named ${leave}; every exit path has to say so`);
  }
}

// ---- 4. the settings surface reaches the right halves ---------------------------------------------
const fieldKeys = [...fConfig.matchAll(/\{\s*key:\s*'(\w+)'/g)].map((m) => m[1]);
if (fieldKeys.length < 10) fail(`only ${fieldKeys.length} config fields parsed -- the extractor is blind`);
if (!fieldKeys.includes('elevationHelper')) fail('elevationHelper is not a declared config field');
const envKeys = [...fMcp.matchAll(/\['(\w+)',\s*'(?:bool|int|str|list)'\]/g)].map((m) => m[1]);
// Settings the stdio wrapper deliberately does NOT map from its env:
//   elevationHelper -- needs the host-side consent flow, which that half has no seam for.
//   promptOverlay   -- 0.37.0: governs the `computer-use:wpm` system-prompt section; the stdio
//                      transport has no `systemPrompt` service, so it could not activate anything there.
const MCP_INTENTIONAL = ['elevationHelper', 'promptOverlay'];
const missingEnv = fieldKeys.filter((k) => !envKeys.includes(k) && !MCP_INTENTIONAL.includes(k));
if (missingEnv.length) fail(`config fields with no WPM_ env mapping in mcp-server.mjs: ${missingEnv.join(', ')}`);
for (const k of MCP_INTENTIONAL) {
  if (envKeys.includes(k)) fail(`${k} must NOT be settable over the MCP env (a host-half setting the stdio transport cannot activate)`);
}
// The gate that decides whether the engine may consult a helper at all must read the SETTING, not the call.
if (!/\.\.\.\(settings\.elevationHelper \? \{ helperAllowed: true \} : \{\}\)/.test(fIndex)) {
  fail('index.js no longer forwards helperAllowed solely from settings.elevationHelper');
}
// A worker that dies takes its identity with it; the host must not keep treating the helper as reachable.
if (!fClient.includes('$env:WPM_ELEV_GUID') || !fWorkerClient.includes('WPM_ELEV_GUID')) {
  fail('the elevation identity is not passed from lib/engine.js into the worker through the environment');
}
if (!fWorkerClient.includes('this.elevGuid = randomBytes')) {
  fail('lib/engine.js no longer regenerates the elevation identity per spawn');
}
if (!fWorkerClient.includes('get workerPid()')) {
  fail('lib/engine.js does not expose the worker pid, which is what the helper binds its lifetime to');
}
// The engine forwards nothing on its own: the helper is reached only through the table's channel.
if (!fEngine.includes("$decision.channel -eq 'elevated'")) {
  fail('engine.ps1 has no elevated-channel dispatch; decide.ps1 would be returning a channel nobody runs');
}
// ---- 4b. the window surface reaches the helper through the SAME gates (0.23.0) ----------------------
// The door actions route through decide.ps1's table; `window` does not, so its guard has to be visible in
// the code that runs it. Without this triple the feature would degrade to "a helper that happens to be
// listening gets used", which is the opposite of an owner's setting.
if (!fEngine.includes('Invoke-WpmElevated -Action window')) {
  fail('engine.ps1 does not forward window ops; the elevated route would refuse a target it could serve');
}
if (!fEngine.includes('$elevatedWindow -and $HelperAllowed')) {
  fail('engine.ps1 probes the helper for a window op without the owner\'s setting being on');
}
if (!fEngine.includes('$elevatedWindow -and -not $elevHelperOnline')) {
  fail('engine.ps1 no longer keeps the elevated_target refusal for a window with no helper online');
}
const fWorkerScript = readFileSync('src/engine/worker.ps1', 'utf8');
{
  const at = fWorkerScript.indexOf("'window' {");
  const block = at < 0 ? '' : fWorkerScript.slice(at, at + 900);
  if (!block.includes("-HelperAllowed:")) fail('worker.ps1 does not forward helperAllowed for the window action');
}
if (!/case 'window': \{[\s\S]*?\.\.\.\(settings\.elevationHelper \? \{ helperAllowed: true \} : \{\}\)/.test(fIndex)) {
  fail('index.js does not gate the window request on settings.elevationHelper');
}
if (!fIndex.includes("args.action === 'window'")) {
  fail('index.js does not include window in the one consent retry');
}
// The refusal text must still name the setting; the reason IS the product for a refusal.
if (!/elevationHelper/.test(readFileSync('src/engine/decide.ps1', 'utf8'))) {
  fail('decide.ps1 no longer names elevationHelper in the elevated_target next step');
}

// ---- 5. packaging --------------------------------------------------------------------------------
for (const p of ['lib/elevation.js', 'src/engine/elevation.ps1', 'src/engine/elevation-helper.ps1', 'src/engine/elevate.ps1']) {
  if (!fPack.includes(`'${p}'`)) fail(`${p} is missing from check-pack.mjs's required list`);
  readFileSync(p, 'utf8');   // throws if the path is wrong at all
}
if (!fIndex.includes("elevateScript(wpmEngineRoot)")) fail('index.js does not resolve the launcher through engineRoot()');
// The helper is a SCRIPT, which is why there is no Authenticode step in this release. That is a property of
// the package, not a permanent fact, and the only cheap way to keep it true is to fail when a binary rule
// disappears from the pack gate. Checked HERE rather than inside check-pack, because a gate cannot prove its
// own list was not edited -- the same reasoning that puts the packaged-path list in this file.
if (!/exe\|dll\|node\|so\|dylib/.test(fPack)) {
  fail('check-pack.mjs no longer bans native binaries; "nothing to sign" must stay a checked fact, not a habit');
}
if (!fMcp || !fWorkerClient.includes('export function engineRoot')) fail('engineRoot is no longer exported for the launcher path');

// ---- self-test: the parser above must be able to see a break --------------------------------------
{
  const good = "function X { @(\n 'v1',\n [string]($Req.action),\n ([long]($Req.x)).ToString()\n) -join '|' }";
  const dropped = "function X { @(\n 'v1',\n [string]($Req.action)\n) -join '|' }";
  const nested = "function X { @(\n 'v1',\n ([long](Get-Field $Req 'x' '0')).ToString($inv),\n ([bool](Get-Field $Req 'r' $false)).ToString()\n) -join '|' }";
  if ((canonicalElements(good, 'X') || []).length !== 3) fail('self-test: canonicalElements mis-counted a 3-field builder');
  if ((canonicalElements(dropped, 'X') || []).length !== 2) fail('self-test: canonicalElements mis-counted a 2-field builder');
  if ((canonicalElements(nested, 'X') || []).length !== 3) fail('self-test: nested calls were counted as extra fields');
  if (lastLiteral((canonicalElements(good, 'X') || [])[0]) !== 'v1') fail('self-test: lastLiteral could not read the sentinel');
  // And the drift this gate exists to catch must actually be caught: drop the LAST field from the helper's
  // real builder and the element count must go down by exactly one. It has to be the last one -- deleting a
  // middle arm takes its leading comma AND its trailing comma, which merges two surviving elements and
  // reports -2 for a -1 mutation. The fixture is written against the COMMA AND THE LINE together: replacing
  // only the expression leaves an empty trailing element, which a depth-tracked parser still counts, and a
  // mutation fixture that does not change the count is a self-test that proves nothing.
  const tailArm = /,\s*\n\s*\(\[long\]\(Get-Field \$Req 'height'[^\n]*\n/;
  if (!tailArm.test(fHelper)) fail('self-test: the tail-drift fixture did not apply (the helper builder changed shape)');
  const mutated = fHelper.replace(tailArm, '\n');
  const h2 = canonicalElements(mutated, 'Get-WpmCanonical');
  if (!h2) fail('self-test: the mutated builder could not be parsed at all');
  else if (hItems && h2.length !== hItems.length - 1) {
    fail(`self-test: dropping one field changed the count from ${hItems.length} to ${h2.length}, not to ${hItems.length - 1}`);
  }
  // The ordering predicate above must be able to see the ordering it is for: same file, post moved below
  // the audit line, is the exact regression, so a predicate that scores both fixtures the same is decoration.
  if (!acceptPostedFirst(FIX_POST_FIRST)) fail('self-test: acceptPostedFirst rejected the fixture that posts first');
  if (acceptPostedFirst(FIX_POST_LAST)) fail('self-test: acceptPostedFirst accepted a helper that posts after the audit line');
}

if (problems.length) {
  console.error(`FAIL check-elevation: ${problems.length} problem(s)`);
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log(`OK check-elevation: canonical parity (${cItems.length} fields), ${SHARED.length + 2} shared message values (7 named constants + 2 unnamed mouse messages), ${SHARED_INT.length} shared window constants, ${opEnum ? opEnum.length : 0} advertised window ops implemented, message-only helper, ${fieldKeys.length} config fields vs ${envKeys.length} env mappings, 4 packaged paths, self-test green`);
