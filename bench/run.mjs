#!/usr/bin/env node
// bench/run.mjs -- the one entry point for the Windows computer-use benchmark.
//
// Two jobs, and nothing else:
//   1. `--list`  ask a peer what it exposes, and check that answer against the frozen contract.
//   2. `--task`  run one task script against a peer and write the raw samples to JSON.
//
// Deliberately NOT in this file: statistics (bench/metrics.mjs), rendering (bench/report.mjs),
// judgement about whether a result is "good" (bench/compare or a human reading the report). Keeping
// the CLI thin is what lets the same sample file be re-scored without re-measuring.
//
// Usage:
//   node bench/run.mjs --peer self --list
//   node bench/run.mjs --peer self --task ro-status --runs 3 --warm --out bench/out/self-ro-status.json
//   node bench/run.mjs --peer ok-use --list          # skipped by decision; explains itself on both streams
//
// Flags: --peer <id> --list --task <id|path> --runs <n> --cold --warm --out <path> --llm

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpPeer, surfaceOf } from './driver.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const PEERS = join(HERE, 'peers');
const TASKS = join(HERE, 'tasks');

const USAGE = `bench/run.mjs --peer <id> [--list | --task <id|path>] [options]

  --peer <id>     peer descriptor in bench/peers/<id>.json (default: self)
  --list          handshake, list the surface, compare it with the frozen contract
  --task <id|path> run one task (bench/tasks/<id>.json, or a path to a task file)
  --runs <n>      repetitions (default 3)
  --cold          fresh server per run (default)
  --warm          one server for every run
  --out <path>    write samples as JSON (default: stdout only)
  --llm           mark the run for the optional judge (recorded, never silently applied)
`;

function parseArgs(argv) {
  const args = { peer: 'self', runs: 3, mode: 'cold', out: null, list: false, task: null, llm: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--peer') args.peer = argv[++i];
    else if (a === '--task') args.task = argv[++i];
    else if (a === '--runs') args.runs = Number(argv[++i]);
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--llm') args.llm = true;
    else if (a === '--list') args.list = true;
    else if (a === '--cold') args.mode = 'cold';
    else if (a === '--warm') args.mode = 'warm';
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!Number.isInteger(args.runs) || args.runs < 1) throw new Error('--runs must be a positive integer');
  return args;
}

/** Load a peer descriptor and resolve its command placeholders against this checkout. */
export function loadPeer(id, { peersDir = PEERS, repo = REPO } = {}) {
  const file = join(peersDir, `${id}.json`);
  if (!existsSync(file)) throw new Error(`unknown peer "${id}" (no ${file})`);
  const peer = JSON.parse(readFileSync(file, 'utf8'));
  const t = peer.transport ?? {};
  const command = String(t.command ?? '').replace('{node}', process.execPath);
  const args = (t.args ?? []).map((v) => String(v));
  return {
    ...peer,
    spec: {
      name: peer.id,
      command,
      args,
      cwd: resolve(repo, t.cwd ?? '.'),
    },
    files: { descriptor: file },
  };
}

function loadTask(idOrPath) {
  const candidates = [resolve(TASKS, `${idOrPath}.json`), resolve(process.cwd(), idOrPath), resolve(HERE, idOrPath)];
  const file = candidates.find((p) => existsSync(p));
  if (!file) throw new Error(`unknown task "${idOrPath}" (looked for ${candidates.join(', ')})`);
  const task = JSON.parse(readFileSync(file, 'utf8'));
  if (!task.id) task.id = idOrPath;
  return { task, file };
}

/** The frozen contract for a peer: what its surface is expected to be. */
function expectedSurface(peer) {
  const source = peer.surface?.source;
  if (!source) return null;
  const file = resolve(REPO, source);
  if (!existsSync(file)) return null;
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  if (Array.isArray(doc.tools)) {
    return { kind: doc.tools[0]?.action ? 'actions' : 'tools', count: doc.count ?? doc.tools.length, file };
  }
  return null;
}

async function listPeer(peer) {
  const expected = expectedSurface(peer);
  if (!peer.enabled) {
    const why = peer.skipReason ?? 'disabled in the peer descriptor';
    console.log(`peer ${peer.id}: SKIPPED -- ${why}`);
    if (expected) console.log(`  frozen surface: ${expected.count} entries from ${expected.file}`);
    console.error(`peer ${peer.id} is disabled (${why}); nothing was spawned.`);
    return 0;
  }
  const client = await new McpPeer(peer.spec).start();
  try {
    const init = await client.handshake();
    const tools = await client.listTools();
    const surface = surfaceOf(tools);
    console.log(`peer ${peer.id}: ${tools.length} tool(s), surface=${surface.kind}`);
    console.log(`  server: ${init?.serverInfo?.name ?? '?'} ${init?.serverInfo?.version ?? ''}`.trimEnd());
    console.log(`  ready in ${client.readyMs.toFixed(0)}ms`);
    for (const name of surface.actions) console.log(`  - ${name}`);
    console.log(`  count=${surface.actions.length}`);
    if (expected && expected.count !== surface.actions.length) {
      console.error(`MISMATCH: wire says ${surface.actions.length}, ${expected.file} says ${expected.count}`);
      return 1;
    }
    if (expected) console.log(`  contract: ${expected.count} entries from ${expected.file} (match)`);
    return 0;
  } finally {
    await client.close();
  }
}

/** Substitute `$name` placeholders (whole-token) in a step's arguments. */
function resolveArgs(args, vars) {
  if (typeof args === 'string') return vars[args] ?? args;
  if (Array.isArray(args)) return args.map((v) => resolveArgs(v, vars));
  if (args && typeof args === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(args)) out[k] = resolveArgs(v, vars);
    return out;
  }
  return args;
}

/**
 * A task may need a live target handle (snapshot/get/click all take `hwnd`). `needsForeground`
 * asks the peer for its own status first and binds `$foregroundHwnd` -- the handle is read from the
 * server rather than guessed, so a task never touches a window it did not name.
 */
async function collectVars(client, peer, task) {
  const vars = {};
  if (!task.needsForeground) return vars;
  const tool = peer.surface?.tool;
  const st = await client.callTool(tool, { action: 'status' });
  const hwnd = /(?:^|\n)foreground=(\d+)/.exec(st.text)?.[1];
  if (!hwnd) throw new Error('needsForeground: status did not report a foreground hwnd');
  vars.$foregroundHwnd = hwnd;
  return vars;
}

/** Execute the steps of one task against one live client. */
async function runSteps(client, peer, task, vars = {}) {
  const samples = [];
  for (const step of task.steps ?? []) {
    const tool = step.tool === '$default' || step.tool == null ? peer.surface?.tool : step.tool;
    const args = resolveArgs(step.args ?? {}, vars);
    const called = await client.callTool(tool, args, { timeoutMs: task.timeoutMs });
    samples.push({
      step: step.name ?? null,
      tool,
      args,
      ms: called.ms,
      isError: called.isError,
      code: called.code,
      effect: called.effect,
      bytes: called.bytes,
      images: called.images,
      text: called.text.slice(0, 400),
      expect: step.expect ?? task.expect ?? 'either',
    });
  }
  return samples;
}

async function runTask(peer, task, opts) {
  const runs = [];
  if (!peer.enabled) {
    const why = peer.skipReason ?? 'disabled in the peer descriptor';
    console.log(`peer ${peer.id}: SKIPPED -- ${why}`);
    console.error(`peer ${peer.id} is disabled (${why}); the task was not run.`);
    return { peer: peer.id, task: task.id, mode: opts.mode, skipped: true, reason: why, runs: [] };
  }
  let shared = null;
  try {
    for (let i = 0; i < opts.runs; i += 1) {
      let client;
      let coldStartMs = null;
      if (opts.mode === 'warm') {
        if (!shared) {
          shared = await new McpPeer(peer.spec).start();
          await shared.handshake();
          coldStartMs = shared.readyMs;
        }
        client = shared;
      } else {
        client = await new McpPeer(peer.spec).start();
        await client.handshake();
        coldStartMs = client.readyMs;
      }
      const samples = await runSteps(client, peer, task, await collectVars(client, peer, task));
      runs.push({
        run: i + 1,
        coldStartMs,
        samples,
        stderrBytes: client.stderrBytes,
        nonJsonLines: client.nonJsonLines,
      });
      if (opts.mode !== 'warm') await client.close();
    }
  } finally {
    if (shared) await shared.close();
  }
  return {
    peer: peer.id,
    task: task.id,
    mode: opts.mode,
    llm: opts.llm,
    runsRequested: opts.runs,
    recordedAt: new Date().toISOString(),
    runs,
  };
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`${err.message}\n\n${USAGE}`);
    process.exit(2);
  }
  if (args.help) { console.log(USAGE); process.exit(0); }
  try {
    const peer = loadPeer(args.peer);
    if (args.task && args.list) throw new Error('--list and --task are mutually exclusive');
    if (args.task) {
      const { task, file } = loadTask(args.task);
      const report = await runTask(peer, task, args);
      if (args.out) {
        mkdirSync(dirname(resolve(args.out)), { recursive: true });
        writeFileSync(resolve(args.out), JSON.stringify({ ...report, taskFile: file }, null, 2) + '\n');
        console.log(`wrote ${args.out}`);
      } else {
        console.log(JSON.stringify(report, null, 2));
      }
      process.exit(report.skipped ? 0 : 0);
    }
    process.exit(await listPeer(peer));
  } catch (err) {
    console.error(`bench/run.mjs: ${err.message}`);
    process.exit(2);
  }
}
