// guidance-overlay.mjs -- the 0.37.0 slice: the guidance moved from the tool description into a named
// system-prompt section, and that section has a coexistence policy with the host's own computer-use
// guidance.
//
// WHAT IS ASSERTED, and why each one can fail on its own:
//   * the section is REGISTERED under a name that is not the host's (a duplicate name throws in the
//     host's assembler, so the failure would hit the other plugin, not this one);
//   * the order comes from the host's own order table when the host offers it, and falls back without
//     throwing when the host renamed or removed it;
//   * `interpolate:false`, because the corpus is literal text -- an unsubstituted `{variable}` leaking
//     to the model is the failure this flag exists to prevent;
//   * the four overlay modes produce four different assemblies, and `cua`/`off` leave the section table
//     untouched (the regression evidence the checklist asks for is a diff of that table);
//   * a host without the seam is REPORTED as unsupported instead of silently claiming the overlay;
//   * the status line prints the same fields the structured result carries.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _internals, apply } from '../lib/index.js';
import { REFUSAL_CODES } from '../scripts/lib/refusal-codes.mjs';
import {
  composeSectionText,
  guidanceStatus,
  installGuidance,
  loadGuidanceParts,
  overlayMode,
  resetGuidanceStatus,
} from '../lib/guidance.js';

let pass = 0;
const failures = [];
function ok(name, condition, detail = '') {
  if (condition) { pass += 1; console.log(`  PASS  ${name}`); }
  else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` :: ${detail}` : ''}`); }
}

// Real host excerpt: strip the provenance header, keep the wording the host actually supplies.
const HOST_TEXT = readFileSync(new URL('./fixtures/cua-0.3.0-rc.3-guidance.txt', import.meta.url), 'utf8')
  .split(/\r?\n/).filter((line) => !line.startsWith('# ')).join('\n').trim();
const REAL_CUA_TEXT = HOST_TEXT;

/** A fake Cordis context: one scope, one section service, one waterfall. */
function fakeCtx({ withService = true, withOrder = true, withHook = true } = {}) {
  const sections = [];
  const handlers = [];
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    tools: { register() {} },
    on(name, handler) { if (name === 'system-prompt/assemble') handlers.push(handler); return () => {}; },
    inject(deps, cb) {
      if (!withService || !deps.includes('systemPrompt')) return () => {};
      cb({
        systemPrompt: {
          getSectionOrder(name) {
            if (!withOrder || name !== 'TOOL_COMPUTER_USE') throw new Error('unknown order name');
            return 3000;
          },
          section(entry) { sections.push({ ...entry }); return () => {}; },
        },
      });
      return () => {};
    },
  };
  if (!withHook) delete ctx.on;
  return { ctx, sections, handlers };
}

/** Assemble the way the host does: providers first, then the waterfall, then the next(). */
async function assemble(handlers, assembly) {
  if (handlers.length === 0) return assembly;
  return handlers[0](assembly, {}, async () => assembly);
}

function assemblyWith({ cua = false, host = true, hostText = HOST_TEXT, extraTools = [] } = {}) {
  const sections = [{ name: 'HARNESS_IDENTITY', text: 'identity', order: -1000 }];
  if (host) sections.push({ name: 'computer-use:dsh-cua', text: hostText, order: 3000 });
  const tools = [{ name: 'wpm' }];
  if (cua) tools.push({ name: 'cua.observe' }, { name: 'cua.getCapabilities' });
  for (const name of extraTools) tools.push({ name });
  return { sections, contexts: [], variables: {}, tools };
}

// ---- 1. registration -----------------------------------------------------------------------
resetGuidanceStatus();
let fake = fakeCtx();
installGuidance(fake.ctx, { mode: 'auto' });
ok('the section is registered exactly once', fake.sections.length === 1, JSON.stringify(fake.sections.map((s) => s.name)));
const section = fake.sections[0];
ok('the section name is this plugin\'s, not the host\'s', section.name === 'computer-use:wpm', section.name);
ok('the order comes from the host order table (+1)', section.order === 3001, String(section.order));
ok('interpolate is false, so the literal corpus is not variable-substituted', section.interpolate === false);
ok('the corpus is non-empty and is the composed self-sufficient form',
  section.text.length > 1000 && /No host computer-use tools/.test(section.text), String(section.text.length));
ok('the assemble seam was claimed', fake.handlers.length === 1 && guidanceStatus.assembleSeam === true);

// ---- 2. auto: merge when the host section is present, add when it is not ---------------------
let host = assemblyWith({ host: true, cua: false });
let merged = await assemble(fake.handlers, host);
const mergedNames = merged.sections.map((s) => s.name);
ok('auto removes the host section from the table', !mergedNames.includes('computer-use:dsh-cua'), mergedNames.join(','));
ok('auto leaves exactly one computer-use section', mergedNames.filter((n) => n.startsWith('computer-use:')).length === 1);
const mergedOwn = merged.sections.find((s) => s.name === 'computer-use:wpm');
ok('auto keeps the host text verbatim', mergedOwn.text.includes(HOST_TEXT));
ok('auto drops OUR ladder when the host text already carries one',
  !/Disturbance ladder, loudest first/.test(mergedOwn.text), mergedOwn.text.slice(0, 80));
ok('auto reports one merged section, none suppressed', guidanceStatus.merged === 1 && guidanceStatus.suppressed === 0,
  `${guidanceStatus.merged}/${guidanceStatus.suppressed}`);
ok('auto records cuaPresent=false when no host CUA tool is in the assembly', guidanceStatus.cuaPresent === 'false');

// Legacy namespace compatibility (cua.observe / cua.getCapabilities); section 2b is the real host shape.
host = assemblyWith({ host: false, cua: true });
merged = await assemble(fake.handlers, host);
const aloneOwn = merged.sections.find((s) => s.name === 'computer-use:wpm');
ok('auto without a host section adds ours', !!aloneOwn);
ok('legacy cua.* namespace still uses the conditional CUA tail',
  /cua\.getCapabilities\(\)/.test(aloneOwn.text) && /\bhandoff\b/i.test(aloneOwn.text) && !/No host computer-use tools/.test(aloneOwn.text), aloneOwn.text.slice(-160));
ok('legacy cua.* namespace still records cuaPresent=true', guidanceStatus.cuaPresent === 'true');

// ---- 2b. real 0.3.0-rc.3 coexistence: true tool name + fixture wording ----------------------
let real = await assemble(fake.handlers, assemblyWith({
  host: true, extraTools: ['cua_run_code'], hostText: REAL_CUA_TEXT,
}));
const realOwn = real.sections.find((s) => s.name === 'computer-use:wpm');
ok('real cua_run_code assembly records cuaPresent=true', guidanceStatus.cuaPresent === 'true', guidanceStatus.cuaPresent);
ok('real host wording suppresses our duplicate ladder', !/Disturbance ladder, loudest first/.test(realOwn.text), realOwn.text.slice(0, 100));
ok('real merged guidance never claims there is no host computer-use tool',
  !/No host computer-use tools are present/.test(realOwn.text), realOwn.text.slice(-160));
ok('the real host guidance appears exactly once in the merge',
  realOwn.text.split(REAL_CUA_TEXT).length - 1 === 1);

const permissionsOnly = await assemble(fake.handlers, assemblyWith({
  host: false, extraTools: ['cua_permissions_deadbeef'],
}));
const permissionsOwn = permissionsOnly.sections.find((s) => s.name === 'computer-use:wpm');
ok('cua_permissions_<hash> alone is not an operable CUA surface',
  guidanceStatus.cuaPresent === 'false' && /No host computer-use tools are present/.test(permissionsOwn.text),
  `${guidanceStatus.cuaPresent} :: ${permissionsOwn.text.slice(-100)}`);

const cuaTail = loadGuidanceParts().cua;
ok('CUA route probes capabilities and names handoff without an every-write monopoly',
  /cua\.getCapabilities\(\)/.test(cuaTail) && /\bhandoff\b/i.test(cuaTail) && !/\bevery write\b/i.test(cuaTail), cuaTail);

// ---- 3. wpm: suppress the host section, keep ours ------------------------------------------
resetGuidanceStatus();
fake = fakeCtx();
installGuidance(fake.ctx, { mode: 'wpm' });
merged = await assemble(fake.handlers, assemblyWith({ host: true, cua: true }));
const suppressedNames = merged.sections.map((s) => s.name);
ok('wpm removes the host section', !suppressedNames.includes('computer-use:dsh-cua'), suppressedNames.join(','));
const suppressedOwn = merged.sections.find((s) => s.name === 'computer-use:wpm');
ok('wpm keeps OUR ladder even when a host section existed', /Disturbance ladder, loudest first/.test(suppressedOwn.text));
ok('wpm does not carry the host text', !suppressedOwn.text.includes(HOST_TEXT));
ok('wpm reports the suppression count', guidanceStatus.suppressed === 1 && guidanceStatus.merged === 0);

// ---- 4. cua / off: nothing registered, nothing filtered ------------------------------------
for (const mode of ['cua', 'off']) {
  resetGuidanceStatus();
  const none = fakeCtx();
  const outcome = installGuidance(none.ctx, { mode });
  const assembly = assemblyWith({ host: true });
  const before = JSON.stringify(assembly);
  const after = await assemble(none.handlers, assembly);
  ok(`${mode} registers no section`, none.sections.length === 0);
  ok(`${mode} installs no hook`, none.handlers.length === 0);
  ok(`${mode} leaves the section table byte-identical`, JSON.stringify(after) === before);
  ok(`${mode} reports itself`, outcome.mode === mode && outcome.sectionApi === false);
}

// ---- 5. degradation: no order name, no service, no hook -----------------------------------
resetGuidanceStatus();
let degraded = fakeCtx({ withOrder: false });
installGuidance(degraded.ctx, { mode: 'auto' });
ok('a host without the order name still registers the section', degraded.sections.length === 1 && degraded.sections[0].order === 3001,
  JSON.stringify(degraded.sections.map((s) => s.order)));

resetGuidanceStatus();
degraded = fakeCtx({ withService: false });
let outcome = installGuidance(degraded.ctx, { mode: 'auto' });
ok('a host without systemPrompt registers nothing and does not throw',
  degraded.sections.length === 0 && outcome.sectionApi === false);
ok('that host is reported as unsupported, not as auto',
  _internals.guidanceBits({}).join(' ') === 'promptOverlay=unsupported cuaPresent=unknown',
  _internals.guidanceBits({}).join(' '));

resetGuidanceStatus();
degraded = fakeCtx({ withHook: false });
outcome = installGuidance(degraded.ctx, { mode: 'auto' });
ok('a host without the assemble hook still adds the section',
  degraded.sections.length === 1 && outcome.sectionApi === true && outcome.assembleSeam === false);

// ---- 6. the setting is normalised and the status line agrees with the fields ----------------
ok('an unknown promptOverlay falls back to auto', overlayMode('AUTO ') === 'auto' && overlayMode('nonsense') === 'auto');
ok('every documented mode survives normalisation',
  ['auto', 'wpm', 'cua', 'off'].every((mode) => overlayMode(mode) === mode));
resetGuidanceStatus();
const statusText = _internals.formatResult('status', {
  paused: false, foreground: '0x1', lastAction: 'status', overlayRunning: true, hudOn: false,
  hotkeyRegistered: false, dpiAware: true, workerRestarts: 0, workerMaxRestarts: 3, workerBusy: false,
  queueDepth: 0, lastActionAgeMs: 0, workerState: 'registered-and-alive', stance: 'test',
  elevationHelperSetting: false, promptOverlay: 'wpm', cuaPresent: 'true',
}).text;
ok('status prints promptOverlay from the field', /promptOverlay=wpm/.test(statusText), statusText.split('\n').slice(-3).join('|'));
ok('status prints cuaPresent from the field', /cuaPresent=true/.test(statusText));
ok('status prints the live mode when the field is absent',
  (resetGuidanceStatus(), installGuidance(fakeCtx().ctx, { mode: 'wpm' }),
    /promptOverlay=wpm/.test(_internals.formatResult('status', { paused: false, lastAction: 'status' }).text)));

// ---- 7. the two composed snapshots (task_5 evidence) ---------------------------------------
const parts = loadGuidanceParts();
const snapshotDir = new URL('./fixtures/', import.meta.url);
mkdirSync(fileURLToPath(snapshotDir), { recursive: true });
for (const state of ['cua', 'self']) {
  const text = composeSectionText(parts, { cuaPresent: state === 'cua' ? 'true' : 'false' });
  const file = new URL(`guidance-section.${state}.txt`, snapshotDir);
  writeFileSync(file, text + '\n');
  ok(`the ${state} snapshot is on disk and equals the composed text`,
    readFileSync(file, 'utf8') === text + '\n' && text.length > 1000);
}
ok('the two snapshots differ only in the conditional tail',
  composeSectionText(parts, { cuaPresent: 'true' }) !== composeSectionText(parts, { cuaPresent: 'false' })
  && composeSectionText(parts, { cuaPresent: 'true' }).startsWith(composeSectionText(parts, { cuaPresent: 'false' }).split('\n\n')[0]));

// ---- 8. action=reference is callable on the host and serves the complete shared inventory -------
let registeredTool = null;
apply({
  logger: { info() {}, warn() {}, error() {} },
  tools: { register(tool) { registeredTool = tool; } },
  on() {},
}, {});
const referenceResult = await registeredTool?.execute?.({ action: 'reference' });
ok('the registered host tool accepts the read-only reference helper',
  referenceResult?.ok === true && referenceResult?.action === 'reference', JSON.stringify(referenceResult)?.slice(0, 200));
const referenceBlock = String(referenceResult?.text ?? '').split('REFUSAL CODES:\n')[1]?.split('\nNOTES:')[0] ?? '';
const referenceSummaries = [...referenceBlock.matchAll(/^- ([a-z_]+): (.+)$/gm)];
const referenceCodes = referenceSummaries.map((match) => match[1]);
ok('action=reference returns exactly the shared 34-code refusal inventory',
  referenceCodes.length === REFUSAL_CODES.length && new Set(referenceCodes).size === REFUSAL_CODES.length
  && referenceCodes.every((code) => REFUSAL_CODES.includes(code))
  && REFUSAL_CODES.every((code) => referenceCodes.includes(code)),
  `observed=${referenceCodes.length} expected=${REFUSAL_CODES.length}`);
ok('every reference refusal code carries a non-empty summary',
  referenceSummaries.length === REFUSAL_CODES.length && referenceSummaries.every((match) => match[2].trim().length > 0));
const refusal = _internals.formatResult('click', { ok: false, refusal: 'no_hwnd', text: 'window handle required' });
ok('an error response still carries its refusal code verbatim',
  refusal?.ok === false && refusal?.refusal === 'no_hwnd' && String(refusal?.text ?? '').startsWith('no_hwnd:'), JSON.stringify(refusal)?.slice(0, 200));

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length) { console.log('FAILED: ' + failures.join(', ')); process.exit(1); }
