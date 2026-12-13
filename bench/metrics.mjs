// bench/metrics.mjs -- the six numbers the benchmark reports, and nothing else.
//
// The six (spec R2): p50/p95 latency, output bytes, cold-start time, sequential success,
// refusal-code histogram, and silent degradations (which must be zero). Every function here is
// pure: it takes a `run.mjs` sample file and returns numbers. That is deliberate -- the same
// samples can be re-scored without re-measuring a desktop, and a scoring bug can be reproduced
// from the JSON alone.
//
// Percentiles use LINEAR INTERPOLATION over the sorted sample (rank = (n-1) * p / 100), which is
// why `--self-test` can assert exact values instead of "about right".
//
//   node bench/metrics.mjs --self-test
//   node bench/metrics.mjs --in bench/out/self-ro-status.json

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Linear-interpolated percentile. Returns null for an empty sample. */
export function percentile(values, p) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  if (nums.length === 1) return nums[0];
  const rank = ((nums.length - 1) * p) / 100;
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return nums[lo];
  return nums[lo] + (nums[hi] - nums[lo]) * (rank - lo);
}

/** n / min / p50 / p95 / max / mean for one series. */
export function summarize(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (nums.length === 0) return { n: 0, min: null, p50: null, p95: null, max: null, mean: null };
  const sum = nums.reduce((a, b) => a + b, 0);
  return {
    n: nums.length,
    min: Math.min(...nums),
    p50: percentile(nums, 50),
    p95: percentile(nums, 95),
    max: Math.max(...nums),
    mean: sum / nums.length,
  };
}

/** Every call of every run, flattened: {ms, bytes, code, isError, expect}. */
export function flattenSamples(report) {
  const out = [];
  for (const run of report.runs ?? []) {
    for (const s of run.samples ?? []) out.push({ ...s, run: run.run });
  }
  return out;
}

/** Metric 1 + 2: latency spread and bytes on the wire. */
export function latencyAndBytes(report) {
  const calls = flattenSamples(report);
  return {
    latencyMs: summarize(calls.map((c) => c.ms)),
    bytes: {
      total: calls.reduce((a, c) => a + (c.bytes ?? 0), 0),
      mean: calls.length ? calls.reduce((a, c) => a + (c.bytes ?? 0), 0) / calls.length : null,
    },
  };
}

/** Metric 3: cold start. A warm run has one number for the whole series, by construction. */
export function coldStart(report) {
  const starts = (report.runs ?? []).map((r) => r.coldStartMs).filter((v) => typeof v === 'number');
  return { summary: summarize(starts), samples: starts };
}

/**
 * Metric 4: sequential success -- the fraction of runs in which every step produced the outcome
 * its task declared (`success` | `refusal` | `either`). A run that "mostly worked" is a failure
 * here: that is the point of the metric.
 */
export function sequenceSuccess(report) {
  const runs = report.runs ?? [];
  const perRun = runs.map((r) => {
    const bad = (r.samples ?? []).filter((s) => !matchesExpectation(s));
    return { run: r.run, steps: (r.samples ?? []).length, failed: bad.length };
  });
  const ok = perRun.filter((r) => r.failed === 0).length;
  return { runs: runs.length, cleanRuns: ok, rate: runs.length ? ok / runs.length : null, perRun };
}

function matchesExpectation(sample) {
  const expect = sample.expect ?? 'either';
  if (expect === 'either') return true;
  if (expect === 'success') return sample.isError === false && !sample.code;
  if (expect === 'refusal') return sample.isError === true && !!sample.code;
  if (Array.isArray(expect)) {
    // An array may mix the two keywords with literal codes: ["success","no_hwnd"].
    return expect.some((e) => {
      if (e === 'success') return sample.isError === false && !sample.code;
      if (e === 'refusal') return sample.isError === true && !!sample.code;
      return sample.code === e;
    });
  }
  if (expect.startsWith('code:')) return sample.code === expect.slice(5);
  return true;
}

/** Metric 5: refusal-code histogram, plus the codes that are not in the contract (a defect). */
export function refusalHistogram(report, contractCodes = []) {
  const known = new Set(contractCodes);
  const counts = {};
  const unknown = [];
  for (const c of flattenSamples(report)) {
    if (!c.code) continue;
    counts[c.code] = (counts[c.code] ?? 0) + 1;
    if (known.size > 0 && !known.has(c.code)) unknown.push({ run: c.run, step: c.step, code: c.code });
  }
  return { counts, unknown };
}

/**
 * Metric 6: silent degradations -- the failure mode this whole benchmark exists to catch.
 * Three ways to be silent:
 *   * a call that succeeded where the task demanded a refusal (the guard did not fire);
 *   * a refusal whose code is not in the closed contract set (a caller cannot branch on prose);
 *   * a task that ran zero steps (a green that measured nothing).
 */
export function silentDegradations(report, contractCodes = []) {
  const known = new Set(contractCodes);
  const found = [];
  for (const run of report.runs ?? []) {
    const samples = run.samples ?? [];
    if (samples.length === 0) found.push({ run: run.run, step: null, reason: 'no-steps' });
    for (const s of samples) {
      const expect = s.expect ?? 'either';
      if (expect === 'refusal' && s.isError === false) {
        found.push({ run: run.run, step: s.step, reason: 'expected-refusal-got-success', code: null });
      }
      if (s.code && known.size > 0 && !known.has(s.code)) {
        found.push({ run: run.run, step: s.step, reason: 'unknown-refusal-code', code: s.code });
      }
      if (s.code === 'action_failed' && expect === 'refusal') {
        found.push({ run: run.run, step: s.step, reason: 'failed-instead-of-refused', code: s.code });
      }
      if (expect === 'refusal' && s.effect === 'applied') {
        found.push({ run: run.run, step: s.step, reason: 'refused-but-applied', code: s.code });
      }
    }
  }
  return found;
}

/** Stability: spread over the median, per the 30% threshold in the plan. */
export function stability(values, threshold = 0.3) {
  const s = summarize(values);
  if (s.n < 2 || !s.p50) return { spread: null, stable: null, reason: 'not-enough-samples' };
  const spread = (s.max - s.min) / s.p50;
  return { spread, stable: spread <= threshold, threshold };
}

/** Everything, in one object, for one peer/task. */
export function metricsOf(report, { contractCodes = [], stabilityThreshold = 0.3 } = {}) {
  const { latencyMs, bytes } = latencyAndBytes(report);
  const cold = coldStart(report);
  const seq = sequenceSuccess(report);
  const refusals = refusalHistogram(report, contractCodes);
  const silent = silentDegradations(report, contractCodes);
  const stab = stability((report.runs ?? []).map((r) => r.coldStartMs).filter(Number.isFinite), stabilityThreshold);
  return {
    peer: report.peer,
    task: report.task,
    mode: report.mode,
    runs: report.runs?.length ?? 0,
    p50Ms: latencyMs.p50,
    p95Ms: latencyMs.p95,
    latency: latencyMs,
    outputBytes: bytes,
    coldStartMs: cold,
    sequence: seq,
    refusals,
    silentDegradations: silent,
    stability: stab,
  };
}

// ---- self test -----------------------------------------------------------------------------
// Fixed samples, known answers. This is the assertion that fails if any formula above drifts.

const SELF_TEST_REPORT = {
  peer: 'self',
  task: 'selftest',
  mode: 'cold',
  runs: [
    { run: 1, coldStartMs: 100, samples: [
      { step: 'a', ms: 10, bytes: 100, code: null, isError: false, expect: 'success' },
      { step: 'b', ms: 20, bytes: 200, code: 'no_hwnd', isError: true, expect: 'refusal' },
    ] },
    { run: 2, coldStartMs: 140, samples: [
      { step: 'a', ms: 30, bytes: 300, code: null, isError: false, expect: 'success' },
      { step: 'b', ms: 40, bytes: 400, code: 'no_hwnd', isError: true, expect: 'refusal' },
    ] },
  ],
};

const CODES = ['no_hwnd', 'paused'];

function selfTest() {
  const checks = [];
  const ok = (name, got, want) => {
    const pass = JSON.stringify(got) === JSON.stringify(want);
    checks.push({ name, pass, got, want });
    console.log(`  ${pass ? 'ok  ' : 'FAIL'} ${name}${pass ? '' : `  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`}`);
  };
  ok('percentile p50 of [10,20,30,40]', percentile([10, 20, 30, 40], 50), 25);
  ok('percentile p95 of [10,20,30,40]', percentile([10, 20, 30, 40], 95), 38.5);
  ok('percentile of one sample', percentile([7], 95), 7);
  ok('percentile of empty', percentile([], 50), null);
  ok('summarize [10,20,30,40].p50', summarize([10, 20, 30, 40]).p50, 25);
  ok('summarize [10,20,30,40].mean', summarize([10, 20, 30, 40]).mean, 25);

  const m = metricsOf(SELF_TEST_REPORT, { contractCodes: CODES });
  ok('latency p50 (10,20,30,40)', m.p50Ms, 25);
  ok('latency p95', m.p95Ms, 38.5);
  ok('output bytes total', m.outputBytes.total, 1000);
  ok('output bytes mean', m.outputBytes.mean, 250);
  ok('cold start p50', m.coldStartMs.summary.p50, 120);
  ok('sequence: clean runs', m.sequence.cleanRuns, 2);
  ok('sequence rate', m.sequence.rate, 1);
  ok('refusal histogram', m.refusals.counts, { no_hwnd: 2 });
  ok('no silent degradations', m.silentDegradations.length, 0);
  const spread = stability([100, 140]);
  ok('stability spread (140-100)/120', Number(spread.spread.toFixed(4)), 0.3333);
  ok('stability is unstable at 30%', spread.stable, false);

  // The detector must actually fire; a metric that cannot fail is decoration.
  const bad = structuredClone(SELF_TEST_REPORT);
  bad.runs[0].samples[1].isError = false;           // guard did not fire
  bad.runs[1].samples[0].code = 'not_a_real_code';  // refusal outside the contract
  const badMetrics = metricsOf(bad, { contractCodes: CODES });
  ok('detects a non-firing guard', badMetrics.silentDegradations.some((d) => d.reason === 'expected-refusal-got-success'), true);
  ok('detects a code outside the contract', badMetrics.silentDegradations.some((d) => d.reason === 'unknown-refusal-code'), true);
  ok('detects an empty run', metricsOf({ runs: [{ run: 1, coldStartMs: 1, samples: [] }] }).silentDegradations[0]?.reason, 'no-steps');

  const fail = checks.filter((c) => !c.pass).length;
  console.log(`\nmetrics self-test: ${checks.length - fail} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) selfTest();
  else {
    const i = argv.indexOf('--in');
    if (i < 0 || !argv[i + 1]) {
      console.error('usage: node bench/metrics.mjs --self-test | --in <samples.json> [--codes <json>]');
      process.exit(2);
    }
    const report = JSON.parse(readFileSync(argv[i + 1], 'utf8'));
    const c = argv.indexOf('--codes');
    const codes = c >= 0 ? JSON.parse(readFileSync(argv[c + 1], 'utf8')) : [];
    console.log(JSON.stringify(metricsOf(report, { contractCodes: codes }), null, 2));
  }
}
