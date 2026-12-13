#!/usr/bin/env node
// Crop our own 19-tool surface out of src/schema/tools.json for the cross-matrix.
//
// Why a generator rather than a hand-written file: the matrix is only trustworthy while it
// reflects the contract the server actually ships. `--check` recomputes and exits non-zero when
// src/schema/tools.json moved on, so a stale crop is a red build instead of a quiet lie.
//
// Output shape is deliberately flat:
//   { name, actions: [string], policy_level_max: 1..4, refusal_codes: [string] }
//
// `policy_level_max` is the LOUDEST declared level the tool can reach: the tool's own `level`
// and every per-op entry in `levelFor`, because `policy` compares against `worstLevel`-style
// ceiling numbers (see lib/policy.js).

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, '..', '..');
const SCHEMA = join(REPO, 'src', 'schema', 'tools.json');
const OUT = join(here, 'tools.json');

export function buildSelf() {
  const schema = JSON.parse(readFileSync(SCHEMA, 'utf8'));
  const tools = schema.tools.map((tool) => {
    const perOp = tool.levelFor && typeof tool.levelFor === 'object'
      ? Object.keys(tool.levelFor).sort()
      : null;
    const levels = [tool.level, ...(perOp ? Object.values(tool.levelFor) : [])]
      .filter((n) => Number.isInteger(n));
    return {
      name: tool.name,
      actions: perOp ?? [tool.action],
      policy_level_max: Math.max(...levels),
      refusal_codes: [...(tool.refusals || [])].sort(),
    };
  });
  return {
    source: 'src/schema/tools.json',
    schemaVersion: schema.schemaVersion,
    count: tools.length,
    tools,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const next = buildSelf();
  const text = JSON.stringify(next, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    let current = '';
    try { current = readFileSync(OUT, 'utf8'); } catch { /* missing counts as drift */ }
    if (current !== text) {
      console.error('bench/self/tools.json is stale; run: node bench/self/extract-tools.mjs');
      process.exit(1);
    }
    console.log(`ok: ${next.count} tools match src/schema/tools.json`);
  } else {
    writeFileSync(OUT, text);
    console.log(`wrote ${next.count} tools to ${OUT}`);
  }
}
