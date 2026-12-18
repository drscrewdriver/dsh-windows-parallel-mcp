#!/usr/bin/env node
// worker.mjs — the darwin sidecar's line protocol: one JSON request in, one JSON response out.
//
// Same envelope as worker.ps1 on Windows ({id, ok:true, result} / {id, ok:false, error, code}),
// so lib/engine.js drives both platforms through one WorkerClient: same FIFO, same deadlines,
// same bounded restarts, same refusal vocabulary. What differs is only what sits underneath —
// macOS built-ins instead of PowerShell + UIA — and the capabilities module names that difference.
//
// stdout is the protocol and nothing else. Diagnostics go to stderr, which WorkerClient keeps as
// its stderr tail and never parses as an answer.
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createActions } from './actions.mjs';

/**
 * Turns one request line into one response line (or null for a blank line). Exported so the
 * protocol can be exercised without spawning a process.
 * @param {{handle: (req: any, action: string) => Promise<any>}} actions
 */
export function createLineHandler(actions) {
  return async function handleLine(line) {
    if (typeof line !== 'string' || line.trim() === '') return null;
    let req;
    try {
      req = JSON.parse(line);
    } catch (err) {
      return JSON.stringify({ id: '', ok: false, error: `request is not valid JSON: ${err.message}`, code: '' });
    }
    const id = req && req.id !== undefined && req.id !== null ? String(req.id) : '';
    const action = req && req.action !== undefined && req.action !== null ? String(req.action) : '';
    try {
      const payload = await actions.handle(req || {}, action);
      return JSON.stringify({ id, ...payload });
    } catch (err) {
      return JSON.stringify({ id, ok: false, error: String((err && err.message) || err), code: '' });
    }
  };
}

export async function main() {
  const actions = createActions();
  const handleLine = createLineHandler(actions);
  process.stderr.write(`wpm-darwin-worker ready platform=${process.platform} node=${process.version}\n`);
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    const out = await handleLine(line);
    if (out !== null) process.stdout.write(`${out}\n`);
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    process.stderr.write(`${String((err && err.stack) || err)}\n`);
    process.exit(1);
  });
}
