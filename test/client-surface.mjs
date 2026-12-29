// client-surface.mjs — the browser half's settings form, asserted against the real serialized schema.
//
// WHY THIS EXISTS. The card shipped for two releases as a read-only pill while the host had a
// working form seam the whole time. Two independent faults produced that, and each is asserted here
// so a revert turns red instead of quietly returning to 'no form':
//
//   1. package.json declared dsh.client but exported no './client'. The host's client-modules scan
//      THROWS on that (clientExportOf -> 'declares dsh.client but exports no ./client bundle'), so
//      the browser half never loaded at all — not even the static card.
//   2. The namespace the form reads is the Loader ROW ID, not the package name. The host's
//      SettingsForms.describe() sets ns: entry.options.id, and this bundle's row is
//      'id: windows-parallel' while the package is 'dsh-windows-parallel-mcp'. Reading the package
//      name returns nothing forever.
//
// Everything else is the form contract: all 27 fields reachable, the three groups covering them
// exactly once, and every rendered control having a branch.
import { readFileSync } from 'node:fs';
import { createConfigSchema, CONFIG_DEFAULTS } from '../lib/config.js';

let pass = 0;
const failures = [];
function ok(name, condition, detail) {
  if (condition) { pass += 1; console.log('  PASS  ' + name); }
  else { failures.push(name); console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const pkg = JSON.parse(read('../package.json'));
const clientSrc = read('../client.js');
const patchSrc = read('../cordis.patch.yml');

// ---- fault 1: the host refuses a client row with no './client' export -----------------------
ok('package.json exports a "./client" bundle',
  pkg.exports !== undefined && pkg.exports['./client'] !== undefined,
  'exports keys=' + Object.keys(pkg.exports || {}).join(','));
ok('the "./client" export points at a file that exists',
  (() => {
    const v = pkg.exports && pkg.exports['./client'];
    const rel = typeof v === 'string' ? v : (v && v.default);
    if (typeof rel !== 'string') return false;
    try { readFileSync(new URL('../' + rel.replace(/^\.\//, ''), import.meta.url)); return true; }
    catch { return false; }
  })(),
  JSON.stringify(pkg.exports && pkg.exports['./client']));
ok('dsh.client still declares platform web (the row is still a client row)',
  pkg.dsh && pkg.dsh.client && pkg.dsh.client.platform === 'web');

// ---- fault 2: the namespace is the Loader row id, not the package name ----------------------
const rowIdMatch = patchSrc.match(/- id: ([A-Za-z0-9_-]+)\s*\n\s*name: ["']?dsh-windows-parallel-mcp["']?\s*$/m);
const rowId = rowIdMatch && rowIdMatch[1];
ok('cordis.patch.yml mounts the tool row under a row id distinct from the package name',
  typeof rowId === 'string' && rowId !== pkg.name,
  'rowId=' + rowId + ' package=' + pkg.name);

const nsMatch = clientSrc.match(/var SETTINGS_NS = '([^']+)'/);
ok('client.js declares a SETTINGS_NS constant', nsMatch !== null);
ok('SETTINGS_NS equals the Loader row id, not the package name',
  nsMatch !== null && nsMatch[1] === rowId,
  'SETTINGS_NS=' + (nsMatch && nsMatch[1]) + ' rowId=' + rowId);

// ---- the form contract ---------------------------------------------------------------------
const groups = {};
const groupDefs = [
  ['GROUP_BASIC', /var GROUP_BASIC = \[([\s\S]*?)\];/],
  ['GROUP_POWER', /var GROUP_POWER = \[([\s\S]*?)\];/],
  ['GROUP_APPROVAL', /var GROUP_APPROVAL = \[([\s\S]*?)\];/],
];
for (const [name, re] of groupDefs) {
  const m = clientSrc.match(re);
  groups[name] = m === null ? [] : [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
}

const { schema } = await createConfigSchema();
const envelope = schema.toJSON();
const refs = envelope.refs || {};
const rootNode = refs[envelope.uid];
const fieldKeys = Object.keys((rootNode && rootNode.dict) || {});
ok('the shipped schema serializes 27 fields', fieldKeys.length === 27, String(fieldKeys.length));

const all = [...groups.GROUP_BASIC, ...groups.GROUP_POWER, ...groups.GROUP_APPROVAL];
ok('the three groups together cover every schema field',
  all.length === fieldKeys.length && fieldKeys.every(k => all.includes(k)),
  'groups=' + all.length + ' schema=' + fieldKeys.length + ' missing=' + fieldKeys.filter(k => !all.includes(k)).join(','));
ok('no field appears in two groups', new Set(all).size === all.length,
  'dupes=' + all.filter((k, i) => all.indexOf(k) !== i).join(','));
ok('常规 group holds 14 fields', groups.GROUP_BASIC.length === 14, String(groups.GROUP_BASIC.length));
ok('放权 group holds 11 fields', groups.GROUP_POWER.length === 11, String(groups.GROUP_POWER.length));
ok('审批 group holds 2 fields', groups.GROUP_APPROVAL.length === 2, String(groups.GROUP_APPROVAL.length));

// The dangerous switches must be in the folded group, never in the always-visible one.
for (const dangerous of ['policy', 'takeoverAllowed', 'keyInjectAllowed', 'mouseInjectAllowed', 'elevationHelper']) {
  ok(dangerous + ' is folded into the 放权 group (not always visible)',
    groups.GROUP_POWER.includes(dangerous) && !groups.GROUP_BASIC.includes(dangerous));
}
ok('requireSystemInputApproval sits in the 审批 group',
  groups.GROUP_APPROVAL.includes('requireSystemInputApproval'));

// ---- every field type the schema can produce has a render branch ----------------------------
const types = new Set(Object.values((rootNode && rootNode.dict) || {}).map(uid => refs[uid] && refs[uid].type));
ok('the schema only uses types the form branches on',
  [...types].every(t => ['boolean', 'number', 'string', 'array'].includes(t)),
  [...types].join(','));
for (const t of ['boolean', 'number', 'string', 'array']) {
  ok('the form branches on type ' + t, clientSrc.includes("field.type === '" + t + "'"));
}

// ---- number bounds reach the control --------------------------------------------------------
ok('the number control passes min and max through to the input',
  /min: field\.min/.test(clientSrc) && /max: field\.max/.test(clientSrc));
ok('takeoverMaxMs bounds are 500..60000 as the schema declares',
  (() => { const n = refs[rootNode.dict.takeoverMaxMs]; return n.meta.min === 500 && n.meta.max === 60000; })());
ok('snapshotMaxElements bounds are 1..5000 as the schema declares',
  (() => { const n = refs[rootNode.dict.snapshotMaxElements]; return n.meta.min === 1 && n.meta.max === 5000; })());

// ---- safety: no 'turn everything on' shortcut ----------------------------------------------
ok('the card has no one-click L1 unlock control',
  !/一键全开|enableAll|unlockAll|turnAllOn|allOn/.test(clientSrc));
ok('closing requireSystemInputApproval raises the unapproved warning',
  clientSrc.includes('unapproved=true') && /requireSystemInputApproval === false/.test(clientSrc));

// ---- degradation path ----------------------------------------------------------------------
ok('the card degrades with a reason instead of rendering an empty form',
  clientSrc.includes('wpm-fallback') && clientSrc.includes('configForms 未注入'));
ok('the degradation path offers a copyable yml snippet',
  clientSrc.includes('FALLBACK_YML') && clientSrc.includes('policy: full'));
ok('the degradation path keeps the original status pill',
  clientSrc.includes('enabled (host-side)'));

// ---- defaults are untouched by the form work -----------------------------------------------
// The ceiling now defaults to the loudest rung (L1). What must NOT change is the gates: they are
// still all off, so "eligible for L1" is not "runs unattended at L1".
ok('policy defaults to full, i.e. L1 system input is the ceiling', CONFIG_DEFAULTS.policy === 'full',
  String(CONFIG_DEFAULTS.policy));
ok('the L1 gates stay shut even with the ceiling raised',
  CONFIG_DEFAULTS.takeoverAllowed === false && CONFIG_DEFAULTS.keyInjectAllowed === false &&
  CONFIG_DEFAULTS.mouseInjectAllowed === false && CONFIG_DEFAULTS.requireSystemInputApproval === true);
ok('policy renders as a select, not a free text box (L1 must be reachable without typing)',
  clientSrc.includes("field.key === 'policy'") && clientSrc.includes('POLICY_OPTIONS'));
ok('requireSystemInputApproval still defaults to true', CONFIG_DEFAULTS.requireSystemInputApproval === true);
for (const gate of ['takeoverAllowed', 'keyInjectAllowed', 'mouseInjectAllowed', 'elevationHelper', 'appLaunchAllowed']) {
  ok(gate + ' still defaults to false', CONFIG_DEFAULTS[gate] === false);
}

// ---- registration must be top-level, not inside an inject callback -------------------------
const applyAt = clientSrc.indexOf('exports.apply');
const applyBody = clientSrc.slice(applyAt);
// Both seats are mounted from apply()'s top level (never from inside a configForms callback) and
// through the same guarded helper, so neither seat can disappear because the other one failed.
const sectionAt = applyBody.indexOf("mountSeat('settings.section'");
const bundleAt = applyBody.indexOf("mountSeat('plugins.bundle.config'");
ok('settings.section registration happens in apply()', sectionAt !== -1);
ok('plugins.bundle.config registration happens in apply()', bundleAt !== -1);
ok('both seats register the same component', (clientSrc.match(/, SettingsCard\)/g) || []).length === 1);
ok('configForms is probed, not declared in the top-level inject list',
  /exports\.inject = \['slots'\]/.test(clientSrc));

// ---- D3 readability: the card owns a surface, controls own a fill --------------------------
// The card had no background and the inputs were `background:transparent`, so long consequence
// paragraphs sat directly on the host page and read as one undifferentiated block.
const css = clientSrc.slice(clientSrc.indexOf('var CARD_STYLE'), clientSrc.indexOf('function injectStyle'));
ok('the card paints a backing surface', /\.wpm-card\{[^}]*background:var\(--dsw-alias-bg-l1/.test(css));
ok('the card has a border separating it from the page', /\.wpm-card\{[^}]*border:1px solid/.test(css));
ok('input controls paint a solid background', /\.wpm-in\{[^}]*background:var\(--dsw-alias-bg-l2/.test(css));
ok('no input control is transparent any more', !/\.wpm-in\{[^}]*background:transparent/.test(css));
ok('field descriptions are bounded instead of running the page length', /\.wpm-row-d\{[^}]*max-height:/.test(css));

// ---- D2/D4 editability: document-level, and unknown is not forbidden -----------------------
// The old gate (`props.writable && field.volatile`) re-checked a flag the Host had already
// deleted, which disabled all 21 live fields in the real GUI.
ok('no control is gated on a per-field volatile flag any more',
  !/props\.writable && field\.volatile/.test(clientSrc));
ok('the document writable flag is read from the describe view, not the snapshot top level',
  /snap\.view\.writable !== false/.test(clientSrc));
ok('an unknown applies mode is treated as live rather than as a refusal',
  /appliesTag === undefined/.test(clientSrc));

// ---- language is a render-time fact, never a module-level snapshot --------------------------
// The Host writes <html lang> only AFTER this bundle's factory was evaluated. A top-level
// `var CARD_LANG = cardLang()` freezes 'en' before that write, so the whole card stays English
// on a Chinese Host. Reverting the fix must turn BOTH of these groups red.
ok('factory has no module-level language snapshot',
  !/\bvar\s+CARD_LANG\s*=\s*cardLang\(\)/.test(clientSrc));

const fnBody = (name) => {
  const m = clientSrc.match(new RegExp('function\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\}'));
  return m ? m[1] : null;
};
for (const name of ['T', 'consequenceOf', 'descOf', 'policyLabel']) {
  const body = fnBody(name);
  ok(name + '() evaluates cardLang() at call time, not a frozen snapshot',
    body !== null && /cardLang\(\)/.test(body) && !/\bCARD_LANG\b/.test(body),
    body === null ? 'function not found' : body.trim().slice(0, 140));
}

console.log('');
console.log(pass + ' passed, ' + failures.length + ' failed');
if (failures.length > 0) { console.log('FAILED: ' + failures.join(' | ')); process.exit(1); }
