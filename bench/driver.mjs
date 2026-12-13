// bench/driver.mjs -- a tiny MCP stdio client, shared by every peer in the comparison.
//
// Extracted from test/mcp-stdio.mjs, but NOT copied: the test asserts one server's honesty, while
// this file is the measuring instrument. The differences that matter:
//
//   * it is reusable for any peer (our `wpm` server, ok-use's Python server, or a recorded replay),
//     so the transport lives here and only the peer descriptor changes;
//   * it keeps the numbers the benchmark needs -- wall time per call, bytes on the wire, cold-start
//     time to `initialize`, stderr size -- instead of a pass/fail verdict;
//   * it never guesses what a result means. The caller decides; this file only reports what arrived.
//
// Protocol discipline is the same one the wire test enforces: one JSON-RPC message per stdout line,
// replies matched by id (never by order), notifications never awaited, a non-JSON line counted as
// transport corruption rather than swallowed.

import { spawn } from 'node:child_process';

const DEFAULT_TIMEOUT_MS = 30000;

/** One connected peer. Create it, `start()`, use it, `close()`. */
export class McpPeer {
  /**
   * @param {{ name: string, command: string, args?: string[], cwd?: string,
   *           env?: Record<string,string>, timeoutMs?: number }} spec
   */
  constructor(spec) {
    this.spec = spec;
    this.name = spec.name;
    this.child = null;
    this.pending = new Map();
    this.unkeyed = [];
    this.nonJsonLines = 0;
    this.stderrBytes = 0;
    this.stderrTail = '';
    this.stdoutBytes = 0;
    this.seq = 0;
    this.buffer = '';
    this.exited = null;
    this.exitCode = null;
    this.startedAt = 0;
    this.readyMs = null;
  }

  async start() {
    this.startedAt = performance.now();
    this.child = spawn(this.spec.command, this.spec.args ?? [], {
      cwd: this.spec.cwd,
      env: { ...process.env, ...(this.spec.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.exited = new Promise((resolve) => {
      this.child.once('exit', (code) => { this.exitCode = code; resolve(code); });
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => this._onStdout(chunk));
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk) => {
      this.stderrBytes += Buffer.byteLength(chunk);
      this.stderrTail = (this.stderrTail + chunk).slice(-4000);
    });
    this.child.on('error', (err) => {
      for (const [, slot] of this.pending) slot.reject(err);
      this.pending.clear();
    });
    return this;
  }

  _onStdout(chunk) {
    this.stdoutBytes += Buffer.byteLength(chunk);
    this.buffer += chunk;
    let i;
    while ((i = this.buffer.indexOf('\n')) >= 0) {
      const raw = this.buffer.slice(0, i).trim();
      this.buffer = this.buffer.slice(i + 1);
      if (!raw) continue;
      let msg;
      try { msg = JSON.parse(raw); } catch { this.nonJsonLines += 1; continue; }
      const slot = this.pending.get(msg.id);
      if (slot) {
        this.pending.delete(msg.id);
        slot.resolve(msg);
      } else {
        this.unkeyed.push(msg);
      }
    }
  }

  /** Send one request and resolve with the whole reply message. */
  request(method, params, { timeoutMs = this.spec.timeoutMs ?? DEFAULT_TIMEOUT_MS } = {}) {
    const id = `${this.name}-r${++this.seq}`;
    const line = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Object.assign(new Error(`no reply to ${method} within ${timeoutMs}ms`), { code: 'timeout' }));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (msg) => { clearTimeout(timer); resolve(msg); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      this.child.stdin.write(line);
    });
  }

  notify(method, params = {}) {
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }

  /** initialize + notifications/initialized. Returns the initialize result and records readyMs. */
  async handshake() {
    const res = await this.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'dsh-cu-bench', version: '0' },
    });
    this.notify('notifications/initialized');
    this.readyMs = performance.now() - this.startedAt;
    return res.result ?? res;
  }

  async listTools() {
    const res = await this.request('tools/list', {});
    return res.result?.tools ?? [];
  }

  /** Call a tool and record the timing plus the raw result. Never interprets `isError`. */
  async callTool(name, args, opts = {}) {
    const t0 = performance.now();
    const res = await this.request('tools/call', { name, arguments: args }, opts);
    const ms = performance.now() - t0;
    const result = res.result ?? null;
    const text = (result?.content ?? [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n');
    return {
      ms,
      result,
      error: res.error ?? null,
      isError: result?.isError === true,
      text,
      code: firstRefusalCode(text, result?.structuredContent),
      effect: effectOf(result?.structuredContent),
      bytes: Buffer.byteLength(JSON.stringify(res)),
      images: (result?.content ?? []).filter((b) => b.type === 'image').length,
    };
  }

  async close() {
    if (!this.child) return this.exitCode;
    if (this.child.exitCode === null) this.child.stdin.end();
    const code = await Promise.race([
      this.exited,
      new Promise((resolve) => setTimeout(() => resolve('timeout'), 5000)),
    ]);
    if (code === 'timeout') {
      this.child.kill();
      await this.exited;
    }
    return this.exitCode;
  }
}

/**
 * The refusal code is the first token when a call fails: `policy_denied: ...`.
 * A successful call has none. Never invent one -- return null when the shape does not match.
 */
export function firstRefusalCode(text, structured) {
  if (structured && typeof structured === 'object') {
    if (typeof structured.error === 'string') return structured.error;
    if (structured.error && typeof structured.error.code === 'string') return structured.error.code;
    if (typeof structured.code === 'string' && structured.ok === false) return structured.code;
  }
  const m = /^([a-z][a-z0-9_]*)\s*:/.exec(String(text ?? ''));
  return m ? m[1] : null;
}

/**
 * The engine's own verdict on whether the application changed: `effectState` on the structured
 * result. A refusal must never report `applied`; that is the difference between "we said no" and
 * "we said no after doing it".
 */
export function effectOf(structured) {
  if (!structured || typeof structured !== 'object') return null;
  const v = structured.effectState ?? structured.effect ?? null;
  return typeof v === 'string' ? v : null;
}

/** Does the peer present a single generic tool with an action enum, or one tool per action? */
export function surfaceOf(tools) {
  if (tools.length === 1 && Array.isArray(tools[0]?.inputSchema?.properties?.action?.enum)) {
    const enumActions = tools[0].inputSchema.properties.action.enum;
    return { kind: 'actions', tool: tools[0].name, actions: enumActions };
  }
  return { kind: 'tools', tool: null, actions: tools.map((t) => t.name) };
}
