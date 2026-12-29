// runner.mjs — the only place the darwin engine starts a process.
//
// Two verbs: `bin` runs one of the macOS built-ins and returns its raw outcome; `jxa` runs one of
// the .jxa scripts with `osascript -l JavaScript` and parses the JSON it prints. Everything above
// this file is pure and testable with an injected runner — which is how the darwin engine is
// exercised on a Windows host, where none of these binaries exist.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const JXA_DIR = join(HERE, 'jxa');
export const OSASCRIPT = '/usr/bin/osascript';

/**
 * @param {{spawn?: typeof spawnSync, env?: Record<string, string|undefined>}} [options]
 */
export function createRunner(options = {}) {
  const spawn = options.spawn ?? spawnSync;
  const env = options.env ?? process.env;

  /**
   * @param {string} file @param {string[]} args
   * @param {{input?: string, timeoutMs?: number}} [opts]
   * @returns {{ok: boolean, status: number|null, stdout: string, stderr: string}}
   */
  function bin(file, args, opts = {}) {
    const r = spawn(file, args, {
      encoding: 'utf8', timeout: opts.timeoutMs ?? 15000, maxBuffer: 32 * 1024 * 1024,
      input: opts.input, env,
    });
    if (r.error) return { ok: false, status: null, stdout: '', stderr: String(r.error.message || r.error) };
    return { ok: r.status === 0, status: r.status ?? null, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  }

  /**
   * @param {string} name script base name under jxa/ (without the .jxa suffix)
   * @param {string[]} [argv] strings passed to run(argv)
   * @returns {any} the parsed JSON the script returned
   */
  function jxa(name, argv = []) {
    const file = join(JXA_DIR, `${name}.jxa`);
    const r = bin(OSASCRIPT, ['-l', 'JavaScript', file, ...argv.map((a) => String(a))]);
    if (!r.ok) {
      const why = (r.stderr || '').trim() || `exit ${r.status}`;
      throw new Error(`osascript(${name}) failed: ${why}`);
    }
    const text = r.stdout.trim();
    if (!text) throw new Error(`osascript(${name}) returned nothing`);
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`osascript(${name}) returned non-JSON: ${text.slice(0, 120)}`);
    }
  }

  return { bin, jxa };
}
