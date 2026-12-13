// scripts/verify-bench.mjs -- run the self-benchmark as an ADVISORY tail of `npm run verify`.
//
// WHY ADVISORY AND NOT A GATE. The benchmark measures the product against itself over a real MCP stdio
// session: it starts a worker, runs tasks, and times them. Its results depend on the machine (a busy
// desktop, a cold PowerShell, an antivirus scan). Making that a gate would mean a red build for a slow
// laptop, which is how a benchmark gets deleted instead of read. So this script runs it, prints what it
// found, and NEVER changes the exit code of `verify` -- but it is impossible to miss: a failure prints an
// ADVISORY banner with the reason.
//
// WHY IT STILL EXISTS AT ALL. The plan's promise was "a deliberately broken task script shows a visible
// hint in verify". A benchmark nobody runs is a document; this makes every `npm run verify` glance at it.
//
// Usage:
//   node scripts/verify-bench.mjs            run the self bench, advisory
//   node scripts/verify-bench.mjs --self-test  prove the advisory path (breaks a COPY, expects the banner)
import { spawnSync } from 'node:child_process';
import { metricsOf } from '../bench/metrics.mjs';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const RUN = join(REPO, 'bench', 'run.mjs');

/** The colour-free banner, so the line is greppable in CI logs and in a terminal. */
const ADVISORY = 'ADVISORY (bench, not blocking):';

function runTask(taskPath, outPath) {
  return spawnSync(process.execPath, [RUN, '--peer', 'self', '--task', taskPath, '--runs', '1', '--warm', '--out', outPath], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 120000,
  });
}

function main(argv) {
  if (!existsSync(RUN)) {
    console.log(`${ADVISORY} bench/run.mjs is missing, so the self benchmark was not run`);
    return 0;
  }
  const selfTest = argv.includes('--self-test');
  const dir = mkdtempSync(join(tmpdir(), 'wpm-bench-advisory-'));
  const tmpTask = join(dir, 'broken-task.json');
  // A task whose expectation can never be met: the benchmark must REPORT the miss, not crash.
  writeFileSync(tmpTask, JSON.stringify({
    id: 'advisory-selftest',
    expect: 'this expectation cannot be satisfied',
    calls: [{ tool: 'wpm', args: { action: 'status' } }],
  }, null, 2));

  const target = selfTest ? tmpTask : join(REPO, 'bench', 'tasks', 'ro-status.json');
  const out = join(dir, 'samples.json');
  const r = runTask(target, out);
  const combined = `${r.stdout || ''}${r.stderr || ''}`;
  const ok = r.status === 0;

  /** The benchmark's OWN verdict on the samples it just wrote -- never a second scoring rule. */
  let scored = null;
  try {
    const samples = JSON.parse(readFileSync(out, 'utf8'));
    const contract = JSON.parse(readFileSync(join(REPO, 'src', 'schema', 'tools.json'), 'utf8'));
    scored = metricsOf(samples, { contractCodes: (contract.refusals ?? []).map((x) => x.code) });
  } catch {
    scored = null;
  }
  const misses = scored ? [
    scored.sequence.rate === 1 ? '' : `sequenceSuccess=${scored.sequence.rate ?? 'n/a'} (${scored.sequence.cleanRuns}/${scored.sequence.runs} runs clean)`,
    scored.silentDegradations.length > 0 ? `silentDegradations=${scored.silentDegradations.length}` : '',
  ].filter(Boolean) : [];

  if (selfTest) {
    // The SELF-TEST's assertion is about the ADVISORY path: a broken task must produce a VISIBLE hint
    // and a zero exit. If this ever becomes a hard failure, verify would go red for a benchmark.
    const hints = misses.length > 0
      ? misses
      : combined.split('\n').filter((l) => /FAIL|failed|mismatch|expect/i.test(l)).map((l) => l.trim()).slice(0, 3);
    console.log(`${ADVISORY} --self-test ran a deliberately broken task:`);
    console.log(hints.length > 0 ? hints.map((l) => `  ${l.trim()}`).join('\n') : '  (no hint produced -- the advisory cannot see a broken task)');
    console.log(`ADVISORY path works: exit stays 0 (bench exit was ${String(r.status)})`);
    // A self-test that cannot SEE the breakage is a dead advisory: fail loudly, but only in self-test.
    process.exitCode = hints.length > 0 ? 0 : 1;
    return process.exitCode;
  }

  if (!ok || misses.length > 0) {
    console.log(`${ADVISORY} the self benchmark needs a look (exit ${String(r.status)}${misses.length ? `, ${misses.join(', ')}` : ''}). This does NOT fail verify.`);
    const lines = combined.trim().split('\n').slice(-6);
    for (const line of lines) console.log(`  ${line.trim()}`);
    return 0;
  }
  let summary = '';
  try {
    const samples = JSON.parse(readFileSync(out, 'utf8'));
    const runs = Array.isArray(samples) ? samples.length : Array.isArray(samples?.runs) ? samples.runs.length : 0;
    summary = `${runs} run(s) recorded`;
  } catch {
    summary = 'samples written';
  }
  console.log(`bench:self ok (${summary}); see bench/out/ for the numbers`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
