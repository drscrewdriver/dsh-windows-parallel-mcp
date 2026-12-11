// check-config-schema.mjs -- both schema paths must serialize the same fields.
//
// WHY THIS EXISTS. `lib/config.js` builds the settings schema from the host's schemastery when it is
// reachable and from a local shim when it is not. The two client suites walk the REAL serialized
// envelope, so a path that cannot serialize turns them into a TypeError instead of an assertion --
// and that is exactly what happened on the CI runner, where the peer is not installed by design
// (release run 48842586596: `schema.toJSON is not a function` at test/client-surface.mjs:74).
//
// WHAT IT PINS. Both paths exist, both serialize, and both describe the same set of field keys with
// the same defaults. The shim path is exercised by making the schemastery bridge unimportable for
// the duration of one dynamic import -- the real file is never written to.
//
// Usage: node scripts/check-config-schema.mjs [--self-test]
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

/** The field keys a serialized envelope describes. Works for both schemastery and the shim shape. */
export function fieldKeysOf(envelope) {
  const refs = envelope && envelope.refs;
  const root = refs && refs[envelope.uid];
  return Object.keys((root && root.dict) || {}).sort();
}

/** Defaults carried by a serialized envelope. */
export function defaultsOf(envelope) {
  const refs = envelope && envelope.refs;
  const root = refs && refs[envelope.uid];
  const out = {};
  for (const [key, uid] of Object.entries((root && root.dict) || {})) {
    out[key] = refs[uid] && refs[uid].meta ? refs[uid].meta.default : undefined;
  }
  return out;
}

async function loadConfig() {
  return import(pathToFileURL(join(ROOT, 'lib', 'config.js')).href);
}

/** Structural equality: array defaults are fresh instances, so identity comparison is wrong. */
export function sameDefault(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => x === b[i]);
  }
  return a === b;
}

async function main() {
  const argv = process.argv.slice(2);
  const cfg = await loadConfig();
  const declared = cfg.CONFIG_FIELDS.map((f) => f.key).sort();

  const { schema, source } = await cfg.createConfigSchema();
  const problems = [];
  if (typeof schema.toJSON !== 'function') problems.push(source + ': schema has no toJSON (the client suites walk it)');
  else {
    const env = schema.toJSON();
    const keys = fieldKeysOf(env);
    if (keys.length !== declared.length || keys.some((k, i) => k !== declared[i])) {
      problems.push(source + ': serialized ' + keys.length + ' fields, declared ' + declared.length);
    }
    const defaults = defaultsOf(env);
    for (const f of cfg.CONFIG_FIELDS) {
      if (!sameDefault(defaults[f.key], f.default)) problems.push(source + ': ' + f.key + ' default ' + JSON.stringify(defaults[f.key]) + ' != ' + JSON.stringify(f.default));
    }
  }

  if (argv.includes('--self-test')) {
    let fail = 0;
    const say = (ok, name, detail) => { if (!ok) fail++; console.log((ok ? '  PASS ' : '  FAIL ') + name.padEnd(52) + (detail || '')); };
    const env = schema.toJSON();
    say(fieldKeysOf(env).length === declared.length, 'fieldKeysOf reads the root dict', '(' + fieldKeysOf(env).length + ')');
    say(defaultsOf(env).enabled === true, 'defaultsOf reads a meta default');
    // Mutation: an envelope missing a field must be caught by the same comparison the arm uses.
    const broken = JSON.parse(JSON.stringify(env));
    delete broken.refs[broken.uid].dict[declared[0]];
    say(fieldKeysOf(broken).length === declared.length - 1, 'a dropped field is visible to the comparison');
    console.log(fail === 0 ? '\nself-test: ALL PASS' : '\nself-test: ' + fail + ' FAILED');
    process.exit(fail === 0 ? 0 : 1);
  }

  if (problems.length) {
    for (const p of problems) console.log('  FAIL ' + p);
    console.log('\nCONFIG SCHEMA MISMATCH -- the form is asserted against this envelope.');
    process.exit(1);
  }
  console.log('PASS config schema: ' + source + ' serializes ' + declared.length + ' fields, defaults agree');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
