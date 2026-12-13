// check-action-count.mjs -- the action count in prose must equal the action count in code.
//
// WHY THIS EXISTS. The prose faces (skill, package.json, plugin manifest, MCP manifest, README,
// refusal doc, the shipped skill comment) said "eleven" for four releases while ACTIONS had grown
// to seventeen. Nothing was broken at runtime, so no test failed: the tool still accepted all
// seventeen actions, the docs just stopped describing it. A prose number is a contract claim, and a
// claim nothing checks is a claim that drifts.
//
// WHAT IT CHECKS. Two arms, both derived from source rather than from a second copy of the number:
//   1. ACTION COUNT: every action-count number word in the seven faces equals ACTIONS.length.
//   2. REFUSAL LAYERS: the two layer counts in docs/refusals.md equal the decision/runtime groups in
//      src/schema/tools.json#refusals (retired rows are not a layer).
//
// HOW A NUMBER IS CLASSIFIED. A bare number word is ambiguous -- README also says "a closed set of
// seventeen" about refusal CODES, and that seventeen is correct and must not be rewritten. So each
// hit is classified by its anchor: an explicit refusal anchor (refusal codes / closed set of /
// refusals) marks it a refusal claim, an action anchor (actions / action / 动作) marks it an action
// claim, and a Chinese number word is an action claim unless it sits next to 拒码/拒绝码. Hits with
// neither anchor are reported as unclassified and do NOT fail the gate -- guessing there is how a
// gate starts rewriting sentences it does not understand.
//
// Usage: node scripts/check-action-count.mjs [--self-test] [--json]
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

/** number word -> value. Both scripts and prose use these; no digit forms are accepted as claims. */
const WORDS = {
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, 'twenty-one': 21,
  '十一': 11, '十二': 12, '十三': 13, '十四': 14, '十五': 15, '十六': 16,
  '十七': 17, '十八': 18, '十九': 19, '二十': 20, '二十一': 21,
};

/** The seven prose faces, in the order a reader meets them. */
export const FACES = [
  'skills/wpm-desktop/SKILL.md',
  'package.json',
  'dsh.plugin.json',
  'server.json',
  'README.md',
  'docs/refusals.md',
  'lib/skill/index.js',
];

const REFUSAL_ANCHOR = /refusal codes|closed set of|refusals?\b|拒码|拒绝码/i;
const ACTION_ANCHOR = /actions?\b|动作|个 action/i;

/** Every number-word occurrence in `text`, with enough context to classify it. */
export function findNumberClaims(text) {
  const out = [];
  // Longest-first: `twenty-one` must win over `twenty`, or every 21 reads as a 20.
  const re = /\b(eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty-one|twenty)\b|(十[一二三四五六七八九]|二十一|二十)个/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const word = (m[1] || m[2]).replace(/个$/, '').toLowerCase();
    const value = WORDS[word];
    if (value === undefined) continue;
    // RIGHT CONTEXT WINS. The number word is followed immediately by what it counts -- "eleven
    // actions", "seventeen refusal codes" -- and that is a stronger signal than the sentence around
    // it, which can mention both ("the eleven actions, the seventeen refusal codes").
    const right = text.slice(m.index, m.index + 48).replace(/\s+/g, ' ');
    // The window used for classification, kept on the hit so a failure can be explained.
    const context = text.slice(Math.max(0, m.index - 80), Math.min(text.length, m.index + m[0].length + 80)).replace(/\s+/g, ' ');
    let kind = 'unknown';
    if (/^\S+\s+(?:declared\s+)?actions?\b/i.test(right)) kind = 'action';
    else if (/^\S+\s+(?:refusal|refusals|refusal codes)\b/i.test(right)) kind = 'refusal';
    else {
      // Fall back to the sentence-ish window: 80 chars either side, newlines flattened.
      const start = Math.max(0, m.index - 80);
      const end = Math.min(text.length, m.index + m[0].length + 80);
      const context = text.slice(start, end).replace(/\s+/g, ' ');
      if (REFUSAL_ANCHOR.test(context)) kind = 'refusal';
      // A Chinese number word (`十一个`) is only ever used about actions or refusal codes here, so the
      // absence of an explicit anchor is not ambiguous the way it is for English ("twelve fields" in
      // README is an HMAC payload, not an action count).
      else if (ACTION_ANCHOR.test(context) || m[2] !== undefined) kind = 'action';
    }
    out.push({ word, value, index: m.index, kind, context });
  }
  return out;
}

/** Line number of a character offset, 1-based. */
function lineOf(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') n++;
  return n;
}

/** Arm 1: action-count claims across the seven faces. */
export function checkFaces(actionsLength, readFace = (f) => readFileSync(join(ROOT, f), 'utf8')) {
  const hits = [];
  const unclassified = [];
  for (const face of FACES) {
    let text;
    try { text = readFace(face); } catch { continue; }
    for (const claim of findNumberClaims(text)) {
      const at = face + ':' + lineOf(text, claim.index);
      if (claim.kind === 'unknown') { unclassified.push({ face, at, word: claim.word }); continue; }
      if (claim.kind === 'refusal') continue;
      if (claim.value !== actionsLength) hits.push({ face, at, word: claim.word, got: claim.value, want: actionsLength });
    }
  }
  return { hits, unclassified };
}

/** Arm 2: the refusal layer table must match the groups in the contract file. */
export function checkRefusalLayers(readFace = (f) => readFileSync(join(ROOT, f), 'utf8')) {
  const tools = JSON.parse(readFace('src/schema/tools.json'));
  const refusals = tools.refusals || [];
  const actual = { decision: 0, runtime: 0, retired: 0 };
  for (const r of refusals) actual[r.layer || 'runtime'] = (actual[r.layer || 'runtime'] || 0) + 1;

  const doc = readFace('docs/refusals.md');
  const problems = [];
  const declared = {};
  for (const line of doc.split(/\r?\n/)) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 5) continue;
    if (!/^(决定层|运行时失败层)$/.test(cells[1])) continue;
    const n = Number(cells[3]);
    if (!Number.isFinite(n)) continue;
    declared[cells[1] === '决定层' ? 'decision' : 'runtime'] = n;
  }
  for (const layer of ['decision', 'runtime']) {
    if (declared[layer] === undefined) { problems.push({ layer, declared: null, actual: actual[layer], why: 'layer row missing' }); continue; }
    if (declared[layer] !== actual[layer]) problems.push({ layer, declared: declared[layer], actual: actual[layer] });
  }
  return { problems, actual, declared };
}

async function main() {
  const argv = process.argv.slice(2);
  const { ACTIONS } = await import('../lib/host-tools.js');
  const n = ACTIONS.length;

  if (argv.includes('--self-test')) {
    let fail = 0;
    const say = (ok, name, detail) => {
      if (!ok) fail++;
      console.log((ok ? '  PASS ' : '  FAIL ') + name.padEnd(46) + (detail || ''));
    };
    // Classification: the anchors must separate the two claims that share a number word.
    const a = findNumberClaims('One tool, eleven actions: windows, click');
    say(a.length === 1 && a[0].kind === 'action', 'classifies "eleven actions" as an action claim');
    const r = findNumberClaims('every refusal carries a code from a closed set of seventeen');
    say(r.length === 1 && r[0].kind === 'refusal', 'classifies "a closed set of seventeen" as a refusal claim');
    const zh = findNumberClaims('宿主已注册一个工具 wpm（十一个 action）');
    say(zh.length === 1 && zh[0].kind === 'action', 'classifies a Chinese number word as an action claim');
    const zhR = findNumberClaims('拒码共十七个，按层分组');
    say(zhR.length === 1 && zhR[0].kind === 'refusal', 'classifies a Chinese number word near 拒码 as a refusal claim');
    const amb = findNumberClaims('and then there were eleven of them');
    say(amb.length === 1 && amb[0].kind === 'unknown', 'leaves an unanchored number word unclassified');

    // Mutation: a face that claims the wrong count MUST be reported. The fixture is in memory --
    // the real files are never written to.
    // One face only: the fixture must not be handed to all seven, or the count is seven times the
    // expected hits. Faces other than the first throw, which the reader treats as "not present".
    const only = (body) => (face) => { if (face !== FACES[0]) throw new Error('absent'); return body; };
    const bad = checkFaces(n, only('One tool, eleven actions: windows, click'));
    say(bad.hits.length === 1 && bad.hits[0].got === 11 && bad.hits[0].want === n,
      'a face claiming the wrong count is reported', '(got 11, want ' + n + ')');
    const good = checkFaces(n, only('One tool, ' + n + ' actions'));
    say(good.hits.length === 0, 'a face claiming the right count is silent');
    const refusalOnly = checkFaces(n, only('a closed set of seventeen'));
    say(refusalOnly.hits.length === 0, 'a refusal claim is not counted as action drift');
    say(fail === 0, 'self-test red as expected (the mutation above was caught)');
    console.log(fail === 0 ? '\nself-test: ALL PASS' : '\nself-test: ' + fail + ' FAILED');
    process.exit(fail === 0 ? 0 : 1);
  }

  console.log('ACTIONS.length = ' + n + '  (' + ACTIONS.join(', ') + ')');
  const { hits, unclassified } = checkFaces(n);
  const layers = checkRefusalLayers();
  const asJson = argv.includes('--json');

  if (asJson) {
    console.log(JSON.stringify({ actions: n, hits, unclassified, layers }, null, 1));
  } else {
    for (const h of hits) console.log('  FAIL ' + h.at.padEnd(34) + ' says ' + h.word + ' (' + h.got + '), code has ' + h.want);
    for (const p of layers.problems) console.log('  FAIL docs/refusals.md'.padEnd(40) + p.layer + ': declared ' + p.declared + ', contract has ' + p.actual);
    if (unclassified.length) console.log('  note ' + unclassified.length + ' unanchored number word(s) left alone: ' + unclassified.map((u) => u.at + '=' + u.word).join(', '));
  }

  const bad = hits.length + layers.problems.length;
  if (bad > 0) {
    console.log('\nACTION COUNT DRIFT -- ' + hits.length + ' prose claim(s), ' + layers.problems.length + ' layer row(s).');
    console.log('Fix the prose to match the code, or the code to match the prose. Do not lower this gate.');
    process.exit(1);
  }
  console.log('PASS action count: ' + FACES.length + ' faces all say ' + n + ', refusal layers match the contract (' + layers.actual.decision + '/' + layers.actual.runtime + ' + ' + layers.actual.retired + ' retired)');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
