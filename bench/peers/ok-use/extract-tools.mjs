#!/usr/bin/env node
// Extract the static @tool() surface from the frozen ok-use snapshot.
//
// The reference file is a verbatim copy of ok_use/server.py, so this parser only has to
// understand the shape that file actually has: a `@tool()` decorator line, followed by
// `    def name(<params>) -> <ret>:` with the signature possibly wrapped over several lines,
// then a docstring whose first non-empty line is the summary.
//
// Output: tools.static.json (name / params / docstring first line / source_line).
// Run: node bench/peers/ok-use/extract-tools.mjs [--check]
//   --check  fail when the generated file differs from the one on disk (CI guard).

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const REF = join(here, 'okserver.py.ref');
const OUT = join(here, 'tools.static.json');

/** Split on commas that are not inside (), [], {} or quotes. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = '';
  for (const ch of text) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Parse one `name: type = default` parameter. */
function parseParam(raw) {
  let rest = raw;
  let def = null;
  // Split on the first top-level `=` that is not part of `==`.
  let depth = 0;
  let quote = null;
  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    if (ch === '=' && depth === 0 && rest[i + 1] !== '=' && rest[i - 1] !== '=') {
      def = rest.slice(i + 1).trim();
      rest = rest.slice(0, i).trim();
      break;
    }
  }
  const colon = rest.indexOf(':');
  const name = (colon === -1 ? rest : rest.slice(0, colon)).trim();
  const type = colon === -1 ? null : rest.slice(colon + 1).trim();
  return { name, type, required: def === null, default: def };
}

function extract(source) {
  const lines = source.split(/\r?\n/);
  const tools = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim() !== '@tool()') continue;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === '') j += 1;
    const defLine = lines[j] || '';
    const m = /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(defLine);
    if (!m) throw new Error(`@tool() at line ${i + 1} is not followed by a def: ${defLine}`);
    const name = m[1];
    // Collect the signature until the closing paren at depth 0.
    let sig = defLine.slice(defLine.indexOf('(') + 1);
    let depth = 1;
    let k = j;
    while (depth > 0) {
      if (k > j) sig += '\n' + lines[k];
      for (const ch of lines[k].slice(k === j ? defLine.indexOf('(') + 1 : 0)) {
        if (ch === '(') depth += 1;
        if (ch === ')') depth -= 1;
      }
      k += 1;
      if (k > j + 20) throw new Error(`unterminated signature for ${name}`);
    }
    const close = sig.lastIndexOf(')');
    const paramsText = sig.slice(0, close);
    const ret = /\s*->\s*([^:]+):/.exec(sig.slice(close));
    const params = splitTopLevel(paramsText).map(parseParam);
    // Docstring: first non-empty line inside the triple-quoted body after the def.
    let doc = '';
    for (let d = k; d < Math.min(k + 8, lines.length); d += 1) {
      const t = lines[d].trim();
      if (!t) continue;
      if (t.startsWith('"""') || t.startsWith("'''")) {
        const body = t.slice(3).replace(/("""|''')$/, '').trim();
        if (body) { doc = body; break; }
        for (let e = d + 1; e < lines.length; e += 1) {
          const s = lines[e].trim();
          if (!s) continue;
          if (s.startsWith('"""') || s.startsWith("'''")) break;
          doc = s;
          break;
        }
        break;
      }
      break;
    }
    tools.push({
      name,
      params,
      doc: doc.split('\n')[0].trim(),
      returns: ret ? ret[1].trim() : null,
      source_line: j + 1,
    });
  }
  return tools;
}

export function buildStatic(sourcePath = REF) {
  const source = readFileSync(sourcePath, 'utf8');
  const tools = extract(source);
  return {
    source: 'github.com/ok-oldking/ok-use@1d83c487bc600b59e5f5c2d2dd5328f8bddc6f0d ok_use/server.py',
    captured: '2026-12-13',
    count: tools.length,
    tools,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  const next = buildStatic();
  const text = JSON.stringify(next, null, 2) + '\n';
  if (check) {
    let current = '';
    try { current = readFileSync(OUT, 'utf8'); } catch { /* missing counts as drift */ }
    if (current !== text) {
      console.error('tools.static.json is stale; run: node bench/peers/ok-use/extract-tools.mjs');
      process.exit(1);
    }
    console.log(`ok: ${next.count} tools match the frozen snapshot`);
  } else {
    writeFileSync(OUT, text);
    console.log(`wrote ${next.count} tools to ${OUT}`);
  }
}
