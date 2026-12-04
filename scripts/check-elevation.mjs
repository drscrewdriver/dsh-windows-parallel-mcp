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
const CLIENT_FIELDS = ['v1', 'action', 'hwnd', 'child', 'x', 'y', 'text', 'replace', 'caret'];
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
  for (const field of ['action', 'hwnd', 'child', 'text', 'replace', 'caret']) {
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

// ---- 4. the settings surface reaches the right halves ---------------------------------------------
const fieldKeys = [...fConfig.matchAll(/\{\s*key:\s*'(\w+)'/g)].map((m) => m[1]);
if (fieldKeys.length < 10) fail(`only ${fieldKeys.length} config fields parsed -- the extractor is blind`);
if (!fieldKeys.includes('elevationHelper')) fail('elevationHelper is not a declared config field');
const envKeys = [...fMcp.matchAll(/\['(\w+)',\s*'(?:bool|int|str|list)'\]/g)].map((m) => m[1]);
const MCP_INTENTIONAL = ['elevationHelper'];
const missingEnv = fieldKeys.filter((k) => !envKeys.includes(k) && !MCP_INTENTIONAL.includes(k));
if (missingEnv.length) fail(`config fields with no WPM_ env mapping in mcp-server.mjs: ${missingEnv.join(', ')}`);
for (const k of MCP_INTENTIONAL) {
  if (envKeys.includes(k)) fail(`${k} must NOT be settable over the MCP env (no consent flow in that half)`);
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
  // And the drift this gate exists to catch must actually be caught: drop the last field from the helper's
  // real builder and the element count must go down by exactly one. The fixture is written against the
  // COMMA AND THE LINE together -- replacing only the expression leaves an empty trailing element, which a
  // depth-tracked parser still counts, and a mutation fixture that does not change the count is a self-test
  // that proves nothing.
  const caretArm = /,\s*\n\s*\[string\]\(Get-Field \$Req 'caret'[^\n]*\n/;
  if (!caretArm.test(fHelper)) fail('self-test: the caret-drift fixture did not apply (the helper builder changed shape)');
  const mutated = fHelper.replace(caretArm, '\n');
  const h2 = canonicalElements(mutated, 'Get-WpmCanonical');
  if (!h2) fail('self-test: the mutated builder could not be parsed at all');
  else if (hItems && h2.length !== hItems.length - 1) {
    fail(`self-test: dropping one field changed the count from ${hItems.length} to ${h2.length}, not to ${hItems.length - 1}`);
  }
}

if (problems.length) {
  console.error(`FAIL check-elevation: ${problems.length} problem(s)`);
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log(`OK check-elevation: canonical parity (${cItems.length} fields), ${SHARED.length + 2} shared message values (7 named constants + 2 unnamed mouse messages), message-only helper, ${fieldKeys.length} config fields vs ${envKeys.length} env mappings, 4 packaged paths, self-test green`);
