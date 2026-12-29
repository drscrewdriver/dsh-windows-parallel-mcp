// client-runtime.mjs — run the browser half for real: load client.js through a stub ModuleLoader,
// hand it a stub ctx with a working configForms face, and assert what it registers and renders.
//
// WHY THIS EXISTS ON TOP OF client-surface.mjs. That file asserts the SOURCE (exports, constants,
// branches). This one asserts the BEHAVIOUR: does apply() actually register both seats, does the
// configForms probe fill the handle, and does the card render real controls once a descriptor
// arrives instead of the old read-only pill. A source assertion cannot see a registration that
// throws at runtime, and 'the card renders a form' is exactly the claim two releases got wrong.
import { readFileSync } from 'node:fs';
import { createConfigSchema } from '../lib/config.js';

let pass = 0;
const failures = [];
function ok(name, condition, detail) {
  if (condition) { pass += 1; console.log('  PASS  ' + name); }
  else { failures.push(name); console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

// ---- a minimal React good enough for the hooks this component uses ---------------------------
const stateSlots = [];
let stateCursor = 0;
const effectQueue = [];
const React = {
  createElement(type, props, ...children) {
    return { type, props: Object.assign({}, props, children.length ? { children: children.length === 1 ? children[0] : children } : {}), children };
  },
  useState(init) {
    const i = stateCursor++;
    if (!(i in stateSlots)) stateSlots[i] = typeof init === 'function' ? init() : init;
    return [stateSlots[i], (v) => { stateSlots[i] = typeof v === 'function' ? v(stateSlots[i]) : v; }];
  },
  useEffect(fn) { effectQueue.push(fn); },
  useCallback(fn) { return fn; },
  useSyncExternalStore(subscribe, getSnapshot) { return getSnapshot(); },
};

// ---- the real serialized descriptor, so the form walks a genuine schema envelope -------------
const { schema } = await createConfigSchema();
const envelope = JSON.parse(JSON.stringify(schema.toJSON()));
const refs = envelope.refs;
const rootNode = refs[envelope.uid];
const defaultValue = {};
for (const [key, uid] of Object.entries(rootNode.dict)) defaultValue[key] = refs[uid].meta.default;

const NS = 'windows-parallel';
const writes = [];
let snapshot = {
  status: 'ready',
  error: null,
  view: {
    writable: true,
    namespaces: [{ ns: NS, autoGenerate: true, schema: envelope, value: defaultValue, revision: 7, applies: 'live', secrets: [] }],
  },
};
const listeners = new Set();
const configForms = {
  describe() {
    return {
      getSnapshot: () => snapshot,
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      ensure: async () => {},
      acceptView: () => {},
    };
  },
  get(ns) {
    return {
      getSnapshot: () => snapshot,
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      mutate(ops, rev) { writes.push({ ns, ops, rev }); return Promise.resolve(true); },
      set(field, value) { writes.push({ ns, ops: [{ op: 'set', path: [field], value }] }); return Promise.resolve(true); },
      unset(field) { return Promise.resolve(true); },
    };
  },
};

// ---- load the shipped client.js through a stub ModuleLoader ----------------------------------
let registered = null;
const sandboxGlobal = {
  __ModuleLoader__: { load(spec) { registered = spec; } },
  __StarPanel: undefined,
  document: undefined,
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: { language: 'zh' },
};
const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const factoryFn = new Function(
  'window', 'globalThis', 'document', 'localStorage', 'navigator', 'React', 'console',
  src + '\nreturn window.__ModuleLoader__ && window.__ModuleLoader__.__last || null;'
);
const moduleStub = { exports: {} };
// The bundle calls window.__ModuleLoader__.load({id, factory}); capture it, then run the factory.
const win = { __ModuleLoader__: { load(spec) { registered = spec; } } };
const req = (name) => {
  if (name === 'react') return React;
  throw new Error('unexpected require: ' + name);
};
new Function('window', 'globalThis', 'document', 'localStorage', 'navigator', 'console', src)(
  win, win, undefined, sandboxGlobal.localStorage, sandboxGlobal.navigator, console
);
ok('the bundle registered itself with the ModuleLoader', registered !== null);
ok('the module id equals the npm package name', registered && registered.id === 'dsh-windows-parallel-mcp',
  registered && registered.id);

const exportsObj = registered.factory(req);
ok('the factory exports an apply function', typeof exportsObj.apply === 'function');
ok('the top-level inject list does not name configForms (it is probed instead)',
  Array.isArray(exportsObj.inject) && !exportsObj.inject.includes('configForms'),
  JSON.stringify(exportsObj.inject));

// ---- apply() against a stub ctx -------------------------------------------------------------
const seatRegistrations = [];
let configFormsCallback = null;
const ctx = {
  slots: {
    inject(name, fn) { fn(); return () => {}; },
    register(options, component) { seatRegistrations.push({ options, component }); return () => {}; },
  },
  inject(names, fn) {
    if (names.includes('configForms')) configFormsCallback = fn;
    return () => {};
  },
  get(name) { return name === 'configForms' ? configForms : undefined; },
};
exportsObj.apply(ctx);

ok('apply registered exactly two seats', seatRegistrations.length === 2, String(seatRegistrations.length));
const sectionSeat = seatRegistrations.find(s => s.options.name === 'settings.section');
const bundleSeat = seatRegistrations.find(s => s.options.name === 'plugins.bundle.config');
ok('the settings.section seat is registered', sectionSeat !== undefined);
ok('the plugins.bundle.config seat is registered', bundleSeat !== undefined);
ok('both seats share one component', sectionSeat && bundleSeat && sectionSeat.component === bundleSeat.component);
ok('the bundle seat is keyed by the PACKAGE name', bundleSeat && bundleSeat.options.key === 'dsh-windows-parallel-mcp',
  bundleSeat && bundleSeat.options.key);

// ---- the configForms probe fills the handle ------------------------------------------------
ok('apply probed configForms through ctx.inject', configFormsCallback !== null);
configFormsCallback({ configForms });

// ---- render the card with a live descriptor -------------------------------------------------
const Card = sectionSeat.component;
stateCursor = 0; effectQueue.length = 0;
const tree = Card({});
for (const fn of effectQueue) { try { fn(); } catch { /* no document in this sandbox */ } }

// Render function components on the way down: Group/Field/Fallback are components, not elements.
// Without this the tree stops at the first component boundary and "no rows" reads as a product bug
// when it is the harness refusing to render.
function collect(node, out) {
  if (node === null || node === undefined || node === false || node === true) return out;
  if (Array.isArray(node)) { for (const n of node) collect(n, out); return out; }
  if (typeof node !== 'object') return out;
  if (typeof node.type === 'function') {
    const saved = stateCursor;
    const rendered = node.type(node.props || {});
    collect(rendered, out);
    stateCursor = saved;
    return out;
  }
  out.push(node);
  if (node.children !== undefined) collect(node.children, out);
  return out;
}
const nodes = collect(tree, []);
const inputs = nodes.filter(n => n.type === 'input');
// policy is an enum, so it renders as a <select> (it used to be a free text box, which meant the
// only way to reach L1 was to hand-type 'full'). Controls therefore = inputs + selects.
const selects = nodes.filter(n => n.type === 'select');
const controls = nodes.concat(selects);
ok('the card renders real input controls', inputs.length > 0, 'inputs=' + inputs.length);
ok('policy renders as a select, not a free text box', selects.length === 1,
  'selects=' + selects.length);
ok('the select offers exactly the four policy values, loudest first',
  (() => {
    const sel = selects[0];
    if (!sel) return false;
    const opts = collect(sel, []).filter(n => n.type === 'option' && n.props && n.props.value);
    return opts.length === 4 && opts.map(o => o.props.value).join(',') === 'full,balanced,quiet,readonly';
  })(),
  (() => {
    const sel = selects[0];
    return sel ? collect(sel, []).filter(n => n.type === 'option').map(o => o.props && o.props.value).join(',') : 'no select';
  })());
ok('the select shows the strongest rung first and names it L1',
  (() => {
    const sel = selects[0];
    if (!sel) return false;
    const opts = collect(sel, []).filter(n => n.type === 'option' && n.props && n.props.value);
    return opts.length > 0 && /L1/.test(String(opts[0].props.children));
  })());

// createElement puts positional children on BOTH props.children and node.children; read the same
// field the renderer wrote so the assertion compares like with like.
const renderedKeys = nodes
  .filter(n => n.props && n.props.className === 'wpm-row-k')
  .map(n => n.props.children);
ok('every schema field renders a labelled row', renderedKeys.length === 27, 'rows=' + renderedKeys.length);
ok('the rendered keys are exactly the schema keys',
  Object.keys(rootNode.dict).every(k => renderedKeys.includes(k)),
  'missing=' + Object.keys(rootNode.dict).filter(k => !renderedKeys.includes(k)).join(','));

// The pill alone was the old bug. A form must also be present.
const hasPill = nodes.some(n => n.props && n.props.className === 'wpm-card-status');
const hasFallback = nodes.some(n => n.props && n.props.className === 'wpm-fallback');
ok('the status pill is still shown', hasPill);
ok('the card did NOT fall back (the descriptor was found)', !hasFallback);

// ---- editability is a DOCUMENT property, not a per-field one ---------------------------------
// The card used to require `field.volatile`, i.e. it re-checked a flag the Host had already
// deleted: describe() runs volatileForm() (keeps only live fields) and plainSchema() (strips
// meta.volatile) before shipping a view. Every real payload therefore arrived with no volatile
// flag at all, every control evaluated to disabled, and the whole card was grey in the GUI.
// The rule asserted here: a field that reaches the card is editable whenever the document is.
const allControls = inputs.concat(selects);
const disabled = allControls.filter(n => n.props && n.props.disabled === true);
ok('every rendered control is enabled when the document is writable', disabled.length === 0,
  'disabled=' + disabled.length + ' of ' + allControls.length);
ok('a field with no volatility marker is not annotated "restart required"',
  nodes.filter(n => n.props && n.props.className === 'wpm-row').every(r =>
    !collect(r, []).some(n => n.props && typeof n.props.className === 'string' &&
      n.props.className.includes('wpm-nonvolatile'))));

// ---- what the Host actually puts on the wire -------------------------------------------------
// Derived from the Host's own code, not invented here:
//   packages/settings/settings/src/schema.ts:37  volatileForm() keeps only volatile fields
//   packages/settings/settings/src/schema.ts:22  plainSchema() deletes meta.volatile
//   packages/settings/settings/src/index.ts:327  ns = entry.options.id, applies: 'live'
//   packages/settings/settings/src/types.ts:52   SettingsDescribeValue.writable (document level)
function hostShape(fullEnvelope) {
  const clone = JSON.parse(JSON.stringify(fullEnvelope));
  const root = clone.refs[clone.uid];
  const kept = {};
  for (const [key, uid] of Object.entries(root.dict)) {
    if (clone.refs[uid] && clone.refs[uid].meta && clone.refs[uid].meta.volatile === true) kept[key] = uid;
  }
  root.dict = kept;
  for (const node of Object.values(clone.refs)) if (node && node.meta) delete node.meta.volatile;
  return { envelope: clone, value: Object.fromEntries(Object.keys(kept).map(k => [k, defaultValue[k]])) };
}
const hostLive = hostShape(envelope);
snapshot = {
  status: 'ready',
  error: null,
  // Note the shape: the mirror snapshot is {status, view, error} and `writable` lives INSIDE view
  // (SettingsDescribeValue). A card that read `snapshot.writable` would read undefined forever.
  view: {
    writable: true,
    hasDocument: true,
    namespaces: [{
      ns: NS, autoGenerate: true, schema: hostLive.envelope, value: hostLive.value,
      revision: 9, applies: 'live', secrets: [],
    }],
  },
};
stateCursor = 0; effectQueue.length = 0;
const hostTree = collect(Card({}), []);
const hostInputs = hostTree.filter(n => n.type === 'input');
const hostSelects = hostTree.filter(n => n.type === 'select');
const hostControls = hostInputs.concat(hostSelects);
ok('a Host-shaped payload (25 live fields, no volatile flags) renders 25 controls',
  hostControls.length === 25, 'controls=' + hostControls.length);
ok('all 25 Host-shaped controls are enabled — this is the GUI bug, asserted',
  hostControls.every(n => n.props && n.props.disabled !== true),
  'disabled=' + hostControls.filter(n => n.props && n.props.disabled === true).length);
ok('no Host-shaped row claims the change needs a restart',
  !JSON.stringify(hostTree).includes('wpm-nonvolatile'));
ok('policy still renders as an enabled select on the Host-shaped payload',
  hostSelects.length === 1 && hostSelects[0].props.disabled !== true);
ok('the policy select shows the resolved value (full = L1) from the Host view',
  hostSelects.length === 1 && hostSelects[0].props.value === 'full',
  hostSelects.length === 1 ? JSON.stringify(hostSelects[0].props.value) : 'no select');

// An explicit volatility:false is the ONE case that still means "restart required": it is the only
// way a field can say so once the Host has stripped the flag it uses for filtering.
{
  const explicit = JSON.parse(JSON.stringify(hostLive.envelope));
  const root = explicit.refs[explicit.uid];
  const firstKey = Object.keys(root.dict)[0];
  explicit.refs[root.dict[firstKey]] = Object.assign({}, explicit.refs[root.dict[firstKey]], {
    meta: Object.assign({}, explicit.refs[root.dict[firstKey]].meta, { volatile: false }),
  });
  const saved = snapshot;
  snapshot = { status: 'ready', error: null, view: { writable: true, namespaces: [{
    ns: NS, autoGenerate: true, schema: explicit, value: hostLive.value, revision: 9, applies: 'live', secrets: [],
  }] } };
  stateCursor = 0; effectQueue.length = 0;
  const markTree = collect(Card({}), []);
  const marked = markTree.filter(n => n.type === 'input' || n.type === 'select')
    .filter(n => n.props && n.props.disabled === true);
  ok('an explicit volatile:false keeps that one control disabled and annotated',
    marked.length === 1 && markTree.some(n => n.props &&
      typeof n.props.className === 'string' && n.props.className.includes('wpm-nonvolatile')),
    'disabled=' + marked.length);
  snapshot = saved;
}

// ---- applies: unknown is not forbidden --------------------------------------------------------
{
  const saved = snapshot;
  const noApplies = JSON.parse(JSON.stringify(saved.view.namespaces[0]));
  delete noApplies.applies;
  snapshot = { status: 'ready', error: null, view: { writable: true, namespaces: [noApplies] } };
  stateCursor = 0; effectQueue.length = 0;
  const t2 = collect(Card({}), []);
  const ctl = t2.filter(n => n.type === 'input' || n.type === 'select');
  ok('a view without `applies` stays editable instead of locking the whole card',
    ctl.length > 0 && ctl.every(n => n.props && n.props.disabled !== true), 'controls=' + ctl.length);
  const notLive = JSON.parse(JSON.stringify(saved.view.namespaces[0]));
  notLive.applies = 'restart';
  snapshot = { status: 'ready', error: null, view: { writable: true, namespaces: [notLive] } };
  stateCursor = 0; effectQueue.length = 0;
  const t3 = collect(Card({}), []);
  const ctl3 = t3.filter(n => n.type === 'input' || n.type === 'select');
  ok('an explicitly non-live apply mode DOES lock the controls',
    ctl3.length > 0 && ctl3.every(n => n.props && n.props.disabled === true), 'controls=' + ctl3.length);
  // The document-level writable flag is what a read-only profile sets.
  snapshot = { status: 'ready', error: null, view: { writable: false, namespaces: [saved.view.namespaces[0]] } };
  stateCursor = 0; effectQueue.length = 0;
  const t4 = collect(Card({}), []);
  const ctl4 = t4.filter(n => n.type === 'input' || n.type === 'select');
  ok('a read-only document still locks every control',
    ctl4.length > 0 && ctl4.every(n => n.props && n.props.disabled === true), 'controls=' + ctl4.length);
  snapshot = saved;
}

// The approval warning must appear only when the switch is off.
const warnings = () => collect(Card({}), []).filter(n => n.props && n.props.className === 'wpm-warn');
stateCursor = 0; effectQueue.length = 0;
const beforeWarn = warnings();
ok('no unapproved warning while requireSystemInputApproval is true', beforeWarn.length === 0,
  'warnings=' + beforeWarn.length);

// Flip the switch off in the descriptor and re-render.
snapshot.view.namespaces[0].value.requireSystemInputApproval = false;
stateCursor = 0; effectQueue.length = 0;
const afterWarn = warnings();
ok('closing requireSystemInputApproval raises the unapproved warning', afterWarn.length === 1,
  'warnings=' + afterWarn.length);
snapshot.view.namespaces[0].value.requireSystemInputApproval = true;

// ---- degradation: no configForms at all -----------------------------------------------------
const ctxBare = {
  slots: { inject(name, fn) { fn(); return () => {}; }, register(o, c) { seatRegistrations.push({ options: o, component: c }); return () => {}; } },
  inject() { return () => {}; },
  get() { return undefined; },
};
const exportsBare = registered.factory(req);
exportsBare.apply(ctxBare);
const bareCard = seatRegistrations[seatRegistrations.length - 1].component;
stateCursor = 0; effectQueue.length = 0;
const bareNodes = collect(bareCard({}), []);
ok('without configForms the card degrades instead of throwing', bareNodes.length > 0);
ok('the degradation path shows the reason', bareNodes.some(n => n.props && n.props.className === 'wpm-fallback'));
ok('the degradation path still shows the pill', bareNodes.some(n => n.props && n.props.className === 'wpm-card-status'));
ok('the degradation path renders no form controls', bareNodes.filter(n => n.type === 'input').length === 0);

// ---- degradation: configForms present but the namespace missing -----------------------------
const emptyForms = { describe: () => ({ getSnapshot: () => ({ status: 'ready', error: null, view: { writable: true, namespaces: [] } }), subscribe: () => () => {}, ensure: async () => {}, acceptView: () => {} }), get: () => ({ mutate: () => Promise.resolve(true) }) };
const exportsMissing = registered.factory(req);
let missingCb = null;
exportsMissing.apply({ slots: ctxBare.slots, inject(n, fn) { if (n.includes('configForms')) missingCb = fn; return () => {}; }, get() {} });
missingCb({ configForms: emptyForms });
const missingCard = seatRegistrations[seatRegistrations.length - 1].component;
stateCursor = 0; effectQueue.length = 0;
const missingNodes = collect(missingCard({}), []);
ok('an unregistered namespace degrades with a named reason',
  missingNodes.some(n => n.props && n.props.className === 'wpm-fallback'));
ok('the unregistered-namespace reason names the row id',
  JSON.stringify(missingNodes).includes(NS));

// ---- seat independence: one missing seat must not take the other down ------------------------
// Both seats used to share one outer try. When settings.section threw (a host version without that
// seat, or a rejected registration) the plugins.bundle.config registration never ran, so the card
// disappeared from BOTH the settings panel and the plugin detail page. Each seat now mounts through
// its own guard; reverting that coupling turns these two assertions red.
function seatsWhenMissing(missing) {
  const collected = [];
  const localCtx = {
    slots: {
      inject(name, fn) { if (name === missing) throw new Error(name + ' seat unavailable'); return fn(); },
      register(options, component) { collected.push({ options, component }); return () => {}; },
    },
    inject(names, fn) { if (names.includes('configForms')) fn({ configForms }); return () => {}; },
    get() { return configForms; },
  };
  registered.factory(req).apply(localCtx);
  return collected.map(s => s.options.name);
}
const withoutSection = seatsWhenMissing('settings.section');
ok('a missing settings.section seat still registers plugins.bundle.config',
  withoutSection.includes('plugins.bundle.config'), JSON.stringify(withoutSection));
const withoutBundle = seatsWhenMissing('plugins.bundle.config');
ok('a missing plugins.bundle.config seat still registers settings.section',
  withoutBundle.includes('settings.section'), JSON.stringify(withoutBundle));

// ---- D1: the card must find a language even when <html lang> is absent ------------------------
// The card read ONLY document.documentElement.lang. The Host GUI does not reliably set it, so
// CARD_LANG was pinned to 'en' and the whole 8-language table was unreachable — the "translation
// is missing" report was a detector problem, not a translation problem. Order asserted here:
// DOM lang -> navigator.languages/language -> 'en', with an empty tag skipped rather than fatal.
function loadBundle(env) {
  let captured = null;
  const win = { __ModuleLoader__: { load(spec) { captured = spec; } } };
  // An injected doc lets a test mutate <html lang> AFTER the module was evaluated —
  // the real Host writes it only after bundle load (LocaleRuntime.bootstrap).
  const doc = env.doc || (env.lang === undefined ? undefined : {
    documentElement: { lang: env.lang },
    head: { appendChild() {} },
    getElementById: () => null,
    createElement: () => ({ set textContent(v) {}, set id(v) {} }),
  });
  const nav = { language: env.language, languages: env.languages };
  new Function('window', 'globalThis', 'document', 'localStorage', 'navigator', 'console', src)(
    win, win, doc, sandboxGlobal.localStorage, nav, console);
  return captured.factory(req);
}

function renderPill(env) {
  const ex = loadBundle(env);
  if (env.afterEval) env.afterEval(env); // simulate the Host writing <html lang> after evaluation
  let seat = null;
  ex.apply({
    slots: {
      inject(name, fn) { fn(); return () => {}; },
      register(options, component) { seat = component; return () => {}; },
    },
    inject(names, fn) { if (names.includes('configForms')) fn({ configForms }); return () => {}; },
    get() { return configForms; },
  });
  stateCursor = 0; effectQueue.length = 0;
  const tree2 = collect(seat({}), []);
  const pill = tree2.find(n => n.props && n.props.className === 'wpm-card-status');
  if (!pill) return '';
  const kids = Array.isArray(pill.children) ? pill.children : [pill.children];
  return kids.filter(k => typeof k === 'string').join('');
}

ok('D1: no <html lang> + navigator zh-CN renders the card in Chinese',
  renderPill({ lang: '', languages: ['zh-CN'], language: 'zh-CN' }) === '已启用（宿主侧）',
  renderPill({ lang: '', languages: ['zh-CN'], language: 'zh-CN' }));
ok('D1: an explicit DOM lang wins over navigator',
  renderPill({ lang: 'en', languages: ['zh-CN'], language: 'zh-CN' }) === 'enabled (host-side)',
  renderPill({ lang: 'en', languages: ['zh-CN'], language: 'zh-CN' }));
ok('D1: no DOM, no navigator -> English and no throw',
  renderPill({ lang: undefined }) === 'enabled (host-side)', renderPill({ lang: undefined }));
ok('D1: an unrecognized language degrades to English instead of a blank card',
  renderPill({ lang: '', languages: ['xx-YY'], language: 'xx-YY' }) === 'enabled (host-side)');

// The Host writes <html lang> only AFTER the client module was evaluated. A module-level
// language snapshot freezes 'en' before that write, so the whole card stays English.
// This case must be RED before the fix and GREEN after; each call gets a fresh doc.
function lateLangEnv() {
  const doc = {
    documentElement: { lang: '' },
    head: { appendChild() {} },
    getElementById: () => null,
    createElement: () => ({ set textContent(v) {}, set id(v) {} }),
  };
  return {
    doc, lang: '', language: 'en', languages: ['en'],
    afterEval: () => { doc.documentElement.lang = 'zh-CN'; },
  };
}
ok('D1-late: <html lang> written after module eval still renders Chinese',
  renderPill(lateLangEnv()) === '已启用（宿主侧）',
  renderPill(lateLangEnv()));

console.log('');
console.log(pass + ' passed, ' + failures.length + ' failed');
if (failures.length > 0) { console.log('FAILED: ' + failures.join(' | ')); process.exit(1); }
