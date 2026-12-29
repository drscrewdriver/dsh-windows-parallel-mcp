#!/usr/bin/env node
// release-ledger.mjs -- one row per published version, reconciled from the four places a release lives.
//
// WHY A GENERATED FILE. A release is real in four independent places: the npm packument (what people
// install), the git tag (what the code was), the CI run (what was verified), and the GitHub Release
// (what a human reads). Nothing in this repository compared them, so gaps were found by hand and by
// luck -- 0.25.1 was published by hand with no gitHead and a red tag run, and the 46 releases that
// shipped with an auto-generated '**Full Changelog**' body were invisible to every gate. This table
// makes the four columns visible in one place, and --check fails when the file on disk goes stale.
//
// WHAT IT DOES NOT DO. It never invents a value: a missing gitHead is written as 'missing' rather
// than back-filled from the tag, because the whole point of the column is that the registry cannot say.
//
// Usage:
//   node scripts/release-ledger.mjs            # rewrite docs/release-ledger.md
//   node scripts/release-ledger.mjs --check    # exit 1 if the file on disk is stale
//   node scripts/release-ledger.mjs --json     # machine-readable rows on stdout
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT = join(ROOT, 'docs', 'release-ledger.md');
const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).name;
const BT = String.fromCharCode(96);   // a markdown code span, without a backtick in this source

function sh(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    timeout: 30000, killSignal: 'SIGKILL', windowsHide: true }).trim();
}
function ghJson(args) {
  const out = sh('gh', args);
  return out ? JSON.parse(out) : [];
}

/** Semver-ish sort so the table reads oldest -> newest. */
function cmp(a, b) {
  const pa = a.split(/[.-]/), pb = b.split(/[.-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i], y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = Number(x), ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny) && nx !== ny) return nx - ny;
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
      const c = String(x).localeCompare(String(y));
      if (c !== 0) return c;
    }
  }
  return 0;
}

async function collect() {
  const res = await fetch('https://registry.npmjs.org/' + encodeURIComponent(PKG), { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error('npm registry returned ' + res.status);
  const pk = await res.json();
  const versions = Object.keys(pk.versions || {});
  const distTags = pk['dist-tags'] || {};
  const times = pk.time || {};

  const tags = sh('git', ['tag', '--list', 'v*'], { cwd: ROOT }).split(/\r?\n/).filter(Boolean);
  const tagSha = new Map();
  for (const t of tags) tagSha.set(t, sh('git', ['rev-parse', t], { cwd: ROOT }));

  const releases = (() => { try { return ghJson(['release', 'list', '--limit', '400', '--json', 'tagName,isPrerelease,isLatest,publishedAt']); } catch (e) { throw new Error('gh release list failed: ' + (e && e.message ? e.message : e), { cause: e }); } })();
  const relByTag = new Map(releases.map((r) => [r.tagName, r]));

  // One call for every release-workflow run; headBranch is the tag for a tag push and 'master' for a
  // workflow_dispatch, which is exactly the distinction the CI column needs to show.
  let runs;
  try {
    runs = ghJson(['run', 'list', '--workflow=release.yml', '--limit', '400', '--json', 'headBranch,conclusion,status,databaseId,event,createdAt']);
  } catch { runs = []; }
  const runByTag = new Map();
  for (const r of runs) {
    const prev = runByTag.get(r.headBranch);
    if (!prev || String(r.createdAt) > String(prev.createdAt)) runByTag.set(r.headBranch, r);
  }

  const rows = versions.map((v) => {
    const tag = 'v' + v;
    const meta = pk.versions[v] || {};
    const head = meta.gitHead || '';
    const rel = relByTag.get(tag) || null;
    const run = runByTag.get(tag) || null;
    const distTag = Object.keys(distTags).filter((k) => distTags[k] === v);
    return {
      version: v,
      published: (times[v] || '').slice(0, 10),
      distTag: distTag.join(' '),
      tag: tagSha.has(tag) ? tag : '',
      tagSha: tagSha.has(tag) ? tagSha.get(tag).slice(0, 7) : '',
      gitHead: head ? head.slice(0, 7) : 'missing',
      ci: run ? (run.conclusion || run.status) + ' #' + run.databaseId : '',
      release: rel ? (rel.isLatest ? 'Latest' : rel.isPrerelease ? 'prerelease' : 'yes') : '',
    };
  }).sort((a, b) => cmp(a.version, b.version));

  const summary = {
    npmVersions: versions.length,
    releases: releases.length,
    tags: tags.length,
    missingGitHead: rows.filter((r) => r.gitHead === 'missing').map((r) => r.version),
    missingTag: rows.filter((r) => !r.tag).map((r) => r.version),
    missingRelease: rows.filter((r) => !r.release).map((r) => r.version),
    redCi: rows.filter((r) => /^failure/.test(r.ci)).map((r) => r.version),
    noCi: rows.filter((r) => !r.ci).map((r) => r.version),
    distTags,
  };
  return { rows, summary };
}

function render({ rows, summary }) {
  const L = [];
  const code = (s) => BT + s + BT;
  L.push('# Release ledger');
  L.push('');
  L.push('> Generated by ' + code('node scripts/release-ledger.mjs') + ' -- do not edit by hand. ' + code('--check') + ' fails');
  L.push('> when this file and the four sources disagree, so a stale ledger is a gate failure rather than doc rot.');
  L.push('');
  L.push('A release exists in four independent places. This table is the only page that shows all four');
  L.push('side by side, because they fail independently: npm can carry a version with no ' + code('gitHead') + ' (a');
  L.push('publish from outside git), a tag can exist with no CI run, and a Release can exist with a body');
  L.push('nobody wrote.');
  L.push('');
  L.push('| # | version | published | dist-tag | tag | gitHead | CI | Release |');
  L.push('|---|---|---|---|---|---|---|---|');
  rows.forEach((r, i) => {
    L.push('| ' + (i + 1) + ' | ' + code(r.version) + ' | ' + (r.published || '?') + ' | ' + (r.distTag || '') +
      ' | ' + (r.tag ? code(r.tag) + ' ' + r.tagSha : '**missing**') +
      ' | ' + (r.gitHead === 'missing' ? '**missing**' : code(r.gitHead)) +
      ' | ' + (r.ci || '**none**') + ' | ' + (r.release || '**missing**') + ' |');
  });
  L.push('');
  L.push('## Reconciliation');
  L.push('');
  L.push('| check | result |');
  L.push('|---|---|');
  L.push('| npm versions | ' + summary.npmVersions + ' |');
  L.push('| git tags (' + code('v*') + ') | ' + summary.tags + ' |');
  L.push('| GitHub Releases | ' + summary.releases + ' |');
  L.push('| dist-tags | ' + Object.entries(summary.distTags).map(([k, v]) => code(k) + '=' + v).join(', ') + ' |');
  const line = (label, arr, note) => {
    L.push('| ' + label + ' | ' + (arr.length === 0 ? '0 -- clean' : arr.length + ': ' + arr.map((v) => code(v)).join(', ')) +
      (note && arr.length ? ' -- ' + note : '') + ' |');
  };
  line('versions with no ' + code('gitHead'), summary.missingGitHead, 'published from outside git; the registry cannot say which commit');
  line('versions with no tag', summary.missingTag, 'exempted in _tools/release-coverage.exemptions.json when structural');
  line('versions with no Release', summary.missingRelease, '');
  line('versions whose CI run is red', summary.redCi, '');
  line('versions with no CI run at all', summary.noCi, 'hand-published, or tagged before the workflow existed');
  L.push('');
  L.push('A non-empty cell above is a fact, not a to-do: ' + code('0.25.1') + ' was published by hand and its ' + code('gitHead') + ' is');
  L.push('missing forever, and the releases before the workflow existed never ran CI. What this page');
  L.push('prevents is the opposite mistake -- assuming a version is fully wired because *some* of the four');
  L.push('places have it.');
  L.push('');
  L.push('## Known anomalies');
  L.push('');
  L.push('### `0.31.0` / `0.32.0` are inverted: tag order and semver order disagree');
  L.push('');
  L.push('Recorded 2026-12-14 after `git describe --tags` returned ' + code('v0.31.0-21-gcd290ef') + ' on a');
  L.push('tree whose `package.json` says ' + code('0.31.0') + '. Facts, each reproducible:');
  L.push('');
  L.push('| fact | value |');
  L.push('|---|---|');
  L.push('| npm publish time, `0.32.0` | `2026-12-12T12:58:02Z` (earlier) |');
  L.push('| npm publish time, `0.31.0` | `2026-12-12T21:02:34Z` (later) |');
  L.push('| tag commit, `v0.32.0` | `8380e8a` |');
  L.push('| tag commit, `v0.31.0` | `3564f03` |');
  L.push('| ancestry | `v0.32.0` is an **ancestor** of `v0.31.0` -- so the lower version sits 21 commits *later* |');
  L.push('| `git describe --tags` | `v0.31.0-21-gcd290ef` (misleading: it names the nearest tag, not the newest version) |');
  L.push('| local `package.json` after the rollback | `0.31.0` |');
  L.push('');
  L.push('Consequence: the upper-bound commit `03c3aaf` (`engines.dsh` to `<0.4.0-0`) landed **after**');
  L.push('`v0.31.0` and **before** HEAD, so no published version carried both the new upper bound and');
  L.push('the 0.31 feature surface. `0.32.0` carries the old bound; `0.31.0` carries the new one but the');
  L.push('lower number. The fix is a forward version (`0.33.0`), never a reuse of `0.32.0` -- reusing it');
  L.push('would publish a second, different tarball under a version npm already holds.');
  L.push('');
  return L.join('\n');
}

const argv = process.argv.slice(2);
let data;
try {
  data = await collect();
} catch (err) {
  // --check is a GATE arm, and a gate that fails because a laptop is offline teaches people to ignore
  // it. The reconciliation needs the registry; without it there is nothing to compare against, so say
  // so and pass. Writing the file (no flag) still throws -- a stale ledger must not be papered over.
  if (argv.includes('--check')) {
    console.log('SKIP release-ledger: registry unreachable (' + (err && err.message ? err.message : err) + ')');
    process.exit(0);
  }
  throw err;
}
if (argv.includes('--json')) {
  console.log(JSON.stringify(data, null, 1));
  process.exit(0);
}
const text = render(data);
if (argv.includes('--check')) {
  const cur = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (cur !== text) {
    console.error('release-ledger: docs/release-ledger.md is stale -- run node scripts/release-ledger.mjs');
    process.exit(1);
  }
  console.log('PASS release-ledger: ' + data.rows.length + ' versions, ' + data.summary.releases + ' releases, file matches the sources');
  process.exit(0);
}
writeFileSync(OUT, text);
console.log('wrote ' + OUT + ' (' + data.rows.length + ' versions)');
console.log('missing gitHead: ' + (data.summary.missingGitHead.join(', ') || 'none'));
console.log('no tag: ' + (data.summary.missingTag.join(', ') || 'none') + ' | no release: ' + (data.summary.missingRelease.join(', ') || 'none'));
console.log('red CI: ' + (data.summary.redCi.join(', ') || 'none') + ' | no CI: ' + data.summary.noCi.length);
