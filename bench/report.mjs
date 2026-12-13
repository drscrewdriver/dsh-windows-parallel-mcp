#!/usr/bin/env node
// bench/report.mjs -- turn sample files into the two formats the plan asks for: markdown for docs,
// JSON for CI thresholds.
//
// Two rules this file enforces, because both are easy to get wrong in prose:
//
//   1. An ok-use column is a CITATION, not a measurement. Its cells print as
//      "引用·非同条件 ..." so a reader cannot mistake a static matrix entry for a same-condition run.
//   2. A run whose spread exceeds 30% is marked `unstable` in the table. A green cell that hides a
//      wobbly number is worse than a red one.
//
//   node bench/report.mjs --samples bench/out/*.json --format md
//   node bench/report.mjs --samples bench/out/*.json --format json --out bench/out/report.json
//   node bench/report.mjs --samples bench/out/self-ro-status-cold.json --codes .tmp/codes.json

import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, basename } from 'node:path';
import { metricsOf } from './metrics.mjs';

const STABILITY_THRESHOLD = 0.3;

function expand(spec) {
  // `bench/out/*.json`, a directory, or a single file. No glob library: the shell expands `*`
  // on every platform this bench runs on, and a directory listing covers the other case.
  if (spec.includes('*')) throw new Error(`shell glob did not expand: ${spec}`);
  if (spec.endsWith('.json')) return [spec];
  return readdirSync(spec).filter((f) => f.endsWith('.json')).map((f) => `${spec}/${f}`);
}

function loadCodes(path) {
  if (!path) return [];
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  return Array.isArray(doc) ? doc : (doc.refusals ?? []).map((r) => r.code);
}

function readSamples(files, codes) {
  return files.map((file) => {
    const report = JSON.parse(readFileSync(file, 'utf8'));
    return { file: basename(file), report, metrics: metricsOf(report, { contractCodes: codes, stabilityThreshold: STABILITY_THRESHOLD }) };
  });
}

function mdTable(rows) {
  const head = '| peer | task | mode | runs | p50 ms | p95 ms | out bytes | cold p50 ms | seq ok | refusals | silent | stability |';
  const sep = '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
  const body = rows.map((r) => {
    const m = r.metrics;
    const seq = m.sequence.rate === null ? '—' : `${m.sequence.cleanRuns}/${m.sequence.runs}`;
    const refusals = Object.keys(m.refusals.counts).length ? Object.entries(m.refusals.counts).map(([k, v]) => `${k}×${v}`).join(', ') : '—';
    const stab = m.stability.stable === null ? '—' : (m.stability.stable ? `stable ${(m.stability.spread * 100).toFixed(0)}%` : `**unstable** ${(m.stability.spread * 100).toFixed(0)}%`);
    const num = (v) => (typeof v === 'number' ? v.toFixed(1) : '—');
    return `| ${m.peer} | ${m.task} | ${m.mode} | ${m.runs} | ${num(m.p50Ms)} | ${num(m.p95Ms)} | ${num(m.outputBytes.mean)} | ${num(m.coldStartMs.summary.p50)} | ${seq} | ${refusals} | ${m.silentDegradations.length} | ${stab} |`;
  });
  return [head, sep, ...body].join('\n');
}

function citationRow() {
  return '| ok-use (ok-oldking/ok-use) | 31 tools, static | — | — | 引用·非同条件 | 引用·非同条件 | 引用·非同条件 | 引用·非同条件 | 引用·非同条件 | 引用·非同条件 | — | — |\n'
    + '| ^ the citation row means: not installed, not run. Every cell comes from `docs/capability-matrix.md`; see `bench/peers/ok-use/SOURCE.json`. | | | | | | | | | | | |';
}

function renderMarkdown(rows, meta) {
  const unstable = rows.filter((r) => r.metrics.stability.stable === false);
  const silent = rows.reduce((a, r) => a + r.metrics.silentDegradations.length, 0);
  return [
    '# Windows computer-use benchmark',
    '',
    `Generated ${meta.at} from ${rows.length} sample file(s). Mode: ${[...new Set(rows.map((r) => r.metrics.mode))].join(', ')}.`,
    '',
    '> Only the `self` rows are measurements taken on this host. The `ok-use` row is a **citation**:',
    '> the product was deliberately not installed, so its numbers do not exist and are printed as',
    '> `引用·非同条件` rather than invented. Do not put the two in one column without that prefix.',
    '',
    mdTable(rows),
    '',
    citationRow(),
    '',
    '## Reading the columns',
    '',
    '- **p50 / p95 ms** — per call, wall time, measured from the JSON-RPC write to the matched reply.',
    '- **out bytes** — mean serialised reply size; a screenshot dominates by design.',
    '- **cold p50 ms** — process spawn + `initialize` handshake, from the `--cold` runs.',
    '- **seq ok** — runs in which *every* step produced the outcome its task declared. A run that',
    '  "mostly worked" counts as a failure.',
    '- **refusals** — refusal-code histogram; every code is checked against the closed set in',
    '  `src/schema/tools.json` (a code outside it is a defect, not a datapoint).',
    '- **silent** — silent degradations: a guard that did not fire, a refusal code outside the',
    '  contract, a refusal that reports `effectState: applied`, or a task that ran zero steps.',
    '  Must be 0.',
    '- **stability** — spread `(max-min)/p50` over the cold-start samples; above 30% the row is marked',
    '  `unstable` rather than quietly averaged.',
    '',
    '## Summary',
    '',
    `- rows: ${rows.length}`,
    `- silent degradations: ${silent}${silent === 0 ? ' (as required)' : ' — **investigate before quoting any number above**'}`,
    `- unstable rows: ${unstable.length}${unstable.length ? ` (${unstable.map((r) => `${r.metrics.peer}/${r.metrics.task}`).join(', ')})` : ''}`,
    '',
  ].join('\n');
}

function main(argv) {
  let samples = null;
  let format = 'md';
  let out = null;
  let codes = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--samples') samples = argv[++i];
    else if (a === '--format') format = argv[++i];
    else if (a === '--out') out = argv[++i];
    else if (a === '--codes') codes = loadCodes(argv[++i]);
    else if (a === '--help' || a === '-h') {
      console.log('usage: node bench/report.mjs --samples <file|dir> [--format md|json] [--out <path>] [--codes <contract-codes.json>]');
      return 0;
    } else throw new Error(`unknown argument: ${a}`);
  }
  if (!samples) throw new Error('--samples is required');
  const files = expand(samples);
  if (files.length === 0) throw new Error(`no sample files under ${samples}`);
  const rows = readSamples(files, codes);
  const meta = { at: new Date().toISOString() };

  const json = JSON.stringify({
    generatedAt: meta.at,
    threshold: { stability: STABILITY_THRESHOLD },
    rows: rows.map((r) => ({ file: r.file, ...r.metrics })),
    silentDegradations: rows.reduce((a, r) => a + r.metrics.silentDegradations.length, 0),
    unstable: rows.filter((r) => r.metrics.stability.stable === false).map((r) => `${r.metrics.peer}/${r.metrics.task}`),
  }, null, 2);

  const md = renderMarkdown(rows, meta);
  const text = format === 'json' ? json : md;
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text + '\n');
    console.log(`wrote ${out} (${format})`);
  } else {
    console.log(text);
  }
  const silent = rows.reduce((a, r) => a + r.metrics.silentDegradations.length, 0);
  return silent === 0 ? 0 : 1;
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (err) {
  console.error(`bench/report.mjs: ${err.message}`);
  process.exit(2);
}
