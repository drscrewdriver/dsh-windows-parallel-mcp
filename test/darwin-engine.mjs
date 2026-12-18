// darwin-engine.mjs — the macOS preview engine, exercised on a Windows host.
//
// WHAT IS REAL HERE AND WHAT IS NOT. The action table, the gates (takeover tier, Accessibility,
// target window, obstruction, image->screen conversion), the protocol and the host-side platform
// dispatch are the shipped code, driven end to end. What is injected is the runner: the macOS
// binaries (osascript, screencapture, pbcopy/pbpaste, open) are replaced by a fake that returns
// canned CGWindowList/NSScreen answers and writes a real PNG header for screencapture. So this
// proves the logic and the refusals; it does NOT prove that the JXA snippets behave as intended on
// a real macOS desktop — that remains a manual check, stated in the README.
import { mkdtempSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createActions, splitArgs, appNameOf } from '../src/engine/darwin/actions.mjs';
import { createLineHandler } from '../src/engine/darwin/worker.mjs';
import { createRunner } from '../src/engine/darwin/runner.mjs';
import { resolveKey, modifierFlags } from '../src/engine/darwin/keys.mjs';
import { ShotRegistry, pngSize } from '../src/engine/darwin/shot.mjs';
import { DARWIN_SUPPORTED, isDarwinSupported } from '../src/engine/darwin/capabilities.mjs';
import { WorkerClient, darwinWorkerScript, workerScript } from '../lib/engine.js';

let pass = 0;
const failures = [];
function ok(name, condition, detail = '') {
  if (condition) { pass += 1; console.log(`  PASS  ${name}`); }
  else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` :: ${detail}` : ''}`); }
}

/** A syntactically valid PNG header: signature, IHDR length/type, width, height. */
function fakePng(w, h) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}

const WINDOWS = [
  // front-to-back, as CGWindowListCopyWindowInfo returns them
  { id: 501, owner: 'Safari', name: 'Cover', pid: 77, x: 300, y: 0, width: 500, height: 500 },
  { id: 101, owner: 'Notes', name: 'Draft', pid: 42, x: 100, y: 100, width: 400, height: 300 },
  { id: 102, owner: 'Notes', name: 'Palette', pid: 42, x: 110, y: 110, width: 80, height: 40 },
];
const SCREENS = [
  { x: 0, y: 0, width: 1440, height: 900, scale: 2 },
  { x: -1280, y: 0, width: 1280, height: 800, scale: 1 },
];

function fake() {
  const calls = [];
  const state = {
    info: { accessibility: true, screenRecording: true, frontmost: { name: 'Notes', pid: 42, bundle: 'com.apple.Notes' } },
    windows: WINDOWS, screens: SCREENS, apps: [{ name: 'Safari', pid: 77, bundle: 'com.apple.Safari' }, { name: 'Notes', pid: 42, bundle: 'com.apple.Notes' }],
    clipboard: 'hello', opened: null, png: [800, 600],
  };
  const runner = {
    bin(file, args, opts = {}) {
      calls.push({ kind: 'bin', file, args, input: opts.input });
      if (file === '/usr/bin/pbpaste') return { ok: true, status: 0, stdout: state.clipboard, stderr: '' };
      if (file === '/usr/bin/pbcopy') { state.clipboard = opts.input; return { ok: true, status: 0, stdout: '', stderr: '' }; }
      if (file === '/usr/bin/open') { state.opened = args; return { ok: true, status: 0, stdout: '', stderr: '' }; }
      if (file === '/usr/sbin/screencapture') {
        writeFileSync(args[args.length - 1], fakePng(state.png[0], state.png[1]));
        return { ok: true, status: 0, stdout: '', stderr: '' };
      }
      return { ok: false, status: 127, stdout: '', stderr: `unexpected binary ${file}` };
    },
    jxa(name, argv = []) {
      calls.push({ kind: 'jxa', name, argv });
      if (name === 'info') return state.info;
      if (name === 'windows') return state.windows;
      if (name === 'screens') return state.screens;
      if (name === 'apps') return state.apps;
      if (name === 'pointer' || name === 'key' || name === 'type') return { ok: true };
      throw new Error(`unexpected jxa ${name}`);
    },
  };
  return { runner, calls, state };
}

const tmp = mkdtempSync(join(tmpdir(), 'wpm-darwin-test-'));
try {
  // ---- 1. pure helpers ---------------------------------------------------------------------
  const png = pngSize(fakePng(200, 100));
  ok('pngSize reads the IHDR dimensions', png && png.width === 200 && png.height === 100, JSON.stringify(png));
  ok('pngSize rejects non-PNG bytes', pngSize(Buffer.from('not a png at all, really')) === null);

  const reg = new ShotRegistry({ keep: 2 });
  reg.add({ shotId: 'a', scale: 2, screenRect: { left: 100, top: 100, right: 500, bottom: 400 } });
  reg.add({ shotId: 'b', scale: 1, screenRect: { left: 0, top: 0, right: 10, bottom: 10 } });
  reg.add({ shotId: 'c', scale: 1, screenRect: { left: 0, top: 0, right: 10, bottom: 10 } });
  ok('ShotRegistry keeps only the newest shotsKeep entries', reg.shots.size === 2 && !reg.get('a'));
  reg.add({ shotId: 'd', scale: 2, screenRect: { left: 100, top: 100, right: 500, bottom: 400 } });
  const conv = reg.toScreen('d', 40, 20);
  ok('toScreen maps image pixels through screenRect.left/top and scale', conv.ok && conv.x === 120 && conv.y === 110, JSON.stringify(conv));
  ok('toScreen refuses an unknown shotId with stale', reg.toScreen('nope', 1, 1).ok === false && reg.toScreen('nope', 1, 1).stale === true);
  ok('toScreen refuses an empty shotId', reg.toScreen('', 1, 1).ok === false);

  ok('splitArgs honours double quotes', JSON.stringify(splitArgs('--flag "a b" c')) === JSON.stringify(['--flag', 'a b', 'c']));
  ok('appNameOf strips directories and .app', appNameOf('/Applications/Safari.app') === 'Safari' && appNameOf('Notes') === 'Notes');

  ok('resolveKey maps Enter to keycode 36', resolveKey('Enter').keycode === 36);
  ok('resolveKey maps a-z, digits and F-keys', resolveKey('a').keycode === 0 && resolveKey('5').keycode === 23 && resolveKey('F5').keycode === 96);
  ok('resolveKey refuses a raw Windows VK number', resolveKey('0x0041') === null);
  ok('resolveKey refuses an unknown name', resolveKey('HyperKey') === null);
  const mods = modifierFlags(['Ctrl', 'Shift']);
  ok('modifierFlags ORs the CGEvent flag masks', mods.flags === (0x40000 | 0x20000) && mods.unknown.length === 0, JSON.stringify(mods));
  ok('modifierFlags reports unknown names instead of dropping them', modifierFlags(['Ctrl', 'Fn']).unknown[0] === 'Fn');

  ok('capabilities: supported list and predicate agree', isDarwinSupported('windows') && isDarwinSupported('click') && !isDarwinSupported('snapshot'));
  ok('capabilities: unsupported actions are not also listed as supported', !DARWIN_SUPPORTED.includes('snapshot') && !DARWIN_SUPPORTED.includes('handoff'));

  // ---- 2. reads ----------------------------------------------------------------------------
  {
    const { runner } = fake();
    const a = createActions({ runner, dataDir: join(tmp, 'd1') });

    const st = await a.handle({}, 'status');
    ok('status reports platform darwin and both TCC grants', st.ok === true && st.result.platform === 'darwin' && st.result.permissions.accessibility === true && st.result.permissions.screenRecording === true);
    ok('status reports the frontmost app as foreground', st.result.foreground === 'Notes' && st.result.foregroundPid === 42);
    ok('status stance names the preview and the grants', /darwin preview/.test(st.result.stance) && /accessibility=granted/.test(st.result.stance));

    const ws = await a.handle({}, 'windows');
    ok('windows maps CGWindowID to hwnd and keeps the owner as cls', ws.result.windows[1].hwnd === '101' && ws.result.windows[1].cls === 'Notes' && ws.result.windows[1].pid === 42);
    ok('windows formats rect as left,top,right,bottom', ws.result.windows[1].rect === '100,100,500,400', ws.result.windows[1].rect);
    ok('windows count matches the list', ws.result.count === 3);

    const mon = await a.handle({}, 'monitors');
    const m0 = mon.result.monitors[0];
    const m1 = mon.result.monitors[1];
    ok('monitors converts AppKit bottom-left origin to top-left', m0.bounds.top === 0 && m0.bounds.left === 0 && m0.bounds.right === 1440 && m0.bounds.bottom === 900, JSON.stringify(m0.bounds));
    ok('monitors places a secondary screen in the shared top-left space', m1.bounds.left === -1280 && m1.bounds.top === 100 && m1.bounds.bottom === 900, JSON.stringify(m1.bounds));
    ok('monitors marks the main screen primary and reports scale', m0.primary === true && m1.primary === false && m0.scale === 2);
    ok('monitors virtualScreen spans both screens', mon.result.virtualScreen.left === -1280 && mon.result.virtualScreen.right === 1440 && mon.result.virtualScreen.width === 2720);

    const rd = await a.handle({ op: 'read', format: 'text' }, 'clipboard');
    ok('clipboard read reports length, never content', rd.result.chars === 5 && rd.result.effect === 'readback-verified' && !('text' in rd.result) && !JSON.stringify(rd.result).includes('hello'));
    const wr = await a.handle({ op: 'write', format: 'text', text: 'héllo 中文' }, 'clipboard');
    ok('clipboard write reads back and grants readback-verified only on an exact match', wr.result.effect === 'readback-verified' && wr.result.chars === 8 && wr.result.readbackChars === 8, JSON.stringify(wr.result));
    const im = await a.handle({ op: 'read', format: 'image' }, 'clipboard');
    ok('clipboard format=image refuses platform_unsupported', im.result.refusal === 'platform_unsupported');

    const la = await a.handle({ target: 'Safari', waitMs: 0 }, 'launch');
    ok('launch runs open -a <target> and reports the running app pid', la.result.pid === 77 && la.result.processName === 'Safari' && la.result.hwnd === '501', JSON.stringify(la.result));
  }

  // ---- 3. screenshot + image coordinates ---------------------------------------------------
  {
    const { runner, calls, state } = fake();
    const a = createActions({ runner, dataDir: join(tmp, 'd2') });
    const shot = await a.handle({ hwnd: '101', shotsKeep: 5 }, 'screenshot');
    const r = shot.result;
    ok('screenshot of a window writes a PNG and reports its dimensions', r.ok === true && r.imageSize.width === 800 && r.imageSize.height === 600 && existsSync(r.file), JSON.stringify(r));
    ok('screenshot screenRect is the CGWindow bounds in points', r.screenRect.left === 100 && r.screenRect.top === 100 && r.screenRect.right === 500 && r.screenRect.bottom === 400);
    ok('screenshot scale = image px / screen points (Retina 2x)', r.scale === 2 && r.identity === false, String(r.scale));
    ok('screenshot names its backend and frame', r.captureBackend === 'screencapture' && r.frame === 'cgwindow');
    const sc = calls.filter((c) => c.kind === 'bin' && c.file === '/usr/sbin/screencapture').pop();
    ok('window capture calls screencapture -l <CGWindowID>', sc.args.includes('-l') && sc.args[sc.args.indexOf('-l') + 1] === '101', JSON.stringify(sc.args));

    const denied = await a.handle({ hwnd: '101', maxWidth: 800 }, 'screenshot');
    ok('screenshot refuses maxWidth in the preview instead of ignoring it', denied.result.refusal === 'platform_unsupported' && /maxWidth/.test(denied.result.reason));

    state.info = { ...state.info, screenRecording: false };
    const noPerm = await a.handle({ fullScreen: true }, 'screenshot');
    ok('screenshot without Screen Recording fails naming the permission', noPerm.result.refusal === 'action_failed' && /Screen Recording/.test(noPerm.result.reason));
    state.info = { ...state.info, screenRecording: true };

    // click in image space: (40,20) at scale 2 inside rect left=100 top=100 -> screen (120,110)
    const before = calls.length;
    const click = await a.handle({ hwnd: '101', x: 40, y: 20, space: 'image', shotId: r.shotId, takeover: true }, 'click');
    ok('click with space=image converts through the shot registry and acts', click.result.ok === true && click.result.screenPoint === '120,110' && click.result.coordSpace === 'image' && click.result.scale === 2, JSON.stringify(click.result));
    const pc = calls.slice(before).find((c) => c.kind === 'jxa' && c.name === 'pointer');
    const payload = JSON.parse(pc.argv[0]);
    ok('pointer payload carries the converted screen point', payload.op === 'click' && payload.x === 120 && payload.y === 110, JSON.stringify(payload));

    const stale = await a.handle({ hwnd: '101', x: 40, y: 20, space: 'image', shotId: 'shot-gone', takeover: true }, 'click');
    ok('click with a stale shotId refuses stale_screenshot', stale.result.refusal === 'stale_screenshot');
  }

  // ---- 4. actuation gates ------------------------------------------------------------------
  {
    const { runner, calls, state } = fake();
    const a = createActions({ runner, dataDir: join(tmp, 'd3') });

    const noTakeover = await a.handle({ hwnd: '101', x: 120, y: 120 }, 'click');
    ok('darwin click without takeover:true refuses takeover_unavailable', noTakeover.result.refusal === 'takeover_unavailable' && /takeover:true/.test(noTakeover.result.reason));
    ok('a refused click posts nothing', calls.filter((c) => c.name === 'pointer').length === 0);

    state.info = { ...state.info, accessibility: false };
    const noAx = await a.handle({ hwnd: '101', x: 120, y: 120, takeover: true }, 'click');
    ok('click without Accessibility refuses takeover_unavailable naming the permission', noAx.result.refusal === 'takeover_unavailable' && /Accessibility/.test(noAx.result.reason));
    ok('no pointer event was posted without Accessibility', calls.filter((c) => c.name === 'pointer').length === 0);
    state.info = { ...state.info, accessibility: true };

    const covered = await a.handle({ hwnd: '101', x: 350, y: 150, takeover: true }, 'click');
    ok('a point covered by another process refuses window_obscured', covered.result.refusal === 'window_obscured' && /Safari/.test(covered.result.reason), JSON.stringify(covered.result));
    const outside = await a.handle({ hwnd: '101', x: 10, y: 10, takeover: true }, 'click');
    ok('a point outside the named window refuses invalid_argument', outside.result.refusal === 'invalid_argument');
    const gone = await a.handle({ hwnd: '999', x: 120, y: 120, takeover: true }, 'click');
    ok('an unknown window refuses window_unavailable', gone.result.refusal === 'window_unavailable');

    const c1 = await a.handle({ hwnd: '101', x: 120, y: 120, takeover: true }, 'click');
    ok('a valid click succeeds with effect=reported-by-send and L1', c1.result.ok === true && c1.result.effect === 'reported-by-send' && c1.result.level === 1, JSON.stringify(c1.result));
    ok('a same-process sibling window at the point counts as ours', (await a.handle({ hwnd: '101', x: 130, y: 125, takeover: true }, 'click')).result.ok === true);

    const byLabel = await a.handle({ hwnd: '101', x: 120, y: 120, takeover: true, label: 3 }, 'click');
    ok('click by label refuses platform_unsupported (no AX tree)', byLabel.result.refusal === 'platform_unsupported');

    const hov = await a.handle({ hwnd: '101', x: 120, y: 120, takeover: true }, 'hover');
    const hv = JSON.parse(calls.filter((c) => c.name === 'pointer').pop().argv[0]);
    ok('hover posts a CGEvent move to the point', hov.result.ok === true && hv.op === 'move' && hv.x === 120 && hv.y === 120);
    const scr = await a.handle({ hwnd: '101', x: 120, y: 120, deltaY: -120, deltaX: 0, takeover: true }, 'scroll');
    const sv = JSON.parse(calls.filter((c) => c.name === 'pointer').pop().argv[0]);
    ok('scroll converts wheel notches x120 to CGEvent lines', scr.result.ok === true && sv.op === 'scroll' && sv.deltaY === -120 && /notchesY=-1/.test(scr.result.detail), scr.result.detail);
    const dr = await a.handle({ hwnd: '101', x: 120, y: 120, deltaX: 40, deltaY: 30, takeover: true }, 'drag');
    const dv = JSON.parse(calls.filter((c) => c.name === 'pointer').pop().argv[0]);
    ok('drag posts a segmented CGEvent drag and reports it', dr.result.ok === true && dv.op === 'drag' && dv.dx === 40 && dv.dy === 30 && dv.steps === 12);
    const drEnd = await a.handle({ hwnd: '101', x: 280, y: 120, deltaX: 40, deltaY: 0, takeover: true }, 'drag');
    ok('a drag whose END lands on another window is refused', drEnd.result.refusal === 'window_obscured', JSON.stringify(drEnd.result));
    const mo = await a.handle({ hwnd: '101', x: 120, y: 120, mouseButton: 'left', direction: 'down', takeover: true }, 'mouse');
    ok('mouse down posts a down event at the point', mo.result.ok === true && JSON.parse(calls.filter((c) => c.name === 'pointer').pop().argv[0]).op === 'down');

    const k = await a.handle({ hwnd: '101', key: 'Enter', modifiers: ['Ctrl'], direction: 'press', takeover: true }, 'key');
    const kp = JSON.parse(calls.filter((c) => c.name === 'key').pop().argv[0]);
    ok('key maps the name to a macOS keycode and modifiers to CGEvent flags', k.result.ok === true && kp.keycode === 36 && kp.flags === 0x40000 && kp.direction === 'press', JSON.stringify(kp));
    const kBad = await a.handle({ hwnd: '101', key: '0x0041', takeover: true }, 'key');
    ok('key refuses a raw Windows VK number with invalid_argument', kBad.result.refusal === 'invalid_argument');
    const kMod = await a.handle({ hwnd: '101', key: 'a', modifiers: ['Fn'], takeover: true }, 'key');
    ok('key refuses an unknown modifier rather than dropping it', kMod.result.refusal === 'invalid_argument' && /Fn/.test(kMod.result.reason));

    const ty = await a.handle({ hwnd: '101', text: 'hello 世界', takeover: true }, 'type');
    const tp = JSON.parse(calls.filter((c) => c.name === 'type').pop().argv[0]);
    ok('type goes through System Events keystroke with the literal text', ty.result.ok === true && tp.text === 'hello 世界' && ty.result.channel === 'system-events');
    const tyRep = await a.handle({ hwnd: '101', text: 'x', replace: true, takeover: true }, 'type');
    ok('type replace refuses platform_unsupported', tyRep.result.refusal === 'platform_unsupported');

    state.info = { ...state.info, frontmost: { name: 'Safari', pid: 77, bundle: 'com.apple.Safari' } };
    const kFg = await a.handle({ hwnd: '101', key: 'Enter', takeover: true }, 'key');
    ok('key refuses when the target window is not the frontmost application', kFg.result.refusal === 'window_unavailable' && /frontmost/.test(kFg.result.reason), JSON.stringify(kFg.result));

    const un = await a.handle({ hwnd: '101' }, 'snapshot');
    ok('an unsupported action refuses platform_unsupported from the action table too', un.ok === true && un.result.refusal === 'platform_unsupported' && /snapshot/.test(un.result.reason));
    const pong = await a.handle({ text: 'x' }, 'ping');
    ok('ping answers without touching macOS', pong.ok === true && pong.result.pong === true);
  }

  // ---- 5. the line protocol ----------------------------------------------------------------
  {
    const seen = [];
    const h = createLineHandler({ async handle(req, action) { seen.push(action); return { ok: true, result: { echo: req.v ?? null } }; } });
    ok('a blank line produces no response', (await h('   ')) === null);
    const bad = JSON.parse(await h('{not json'));
    ok('invalid JSON answers with id "" and ok:false', bad.id === '' && bad.ok === false && /not valid JSON/.test(bad.error));
    const good = JSON.parse(await h('{"id":"7","action":"windows","v":3}'));
    ok('a valid request is answered with its id and the payload spread', good.id === '7' && good.ok === true && good.result.echo === 3 && seen[0] === 'windows');
  }

  // ---- 6. the host-side platform dispatch --------------------------------------------------
  {
    const win = new WorkerClient({ platform: 'win32', script: 'unused.ps1' });
    const mac = new WorkerClient({ platform: 'darwin' });
    ok('win32 keeps worker.ps1', win.script === 'unused.ps1' && workerScript().endsWith('worker.ps1'));
    ok('darwin resolves the Node worker script', mac.script === darwinWorkerScript() && /src[\\/]engine[\\/]darwin[\\/]worker\.mjs$/.test(mac.script));

    const refused = await mac.request({ action: 'snapshot', hwnd: '101' });
    ok('WorkerClient refuses an unsupported darwin action before spawning', refused.ok === true && refused.result.refusal === 'platform_unsupported' && mac.started === false && !mac.alive, JSON.stringify(refused));
    const refused2 = await mac.request({ action: 'overlay', on: true });
    ok('Windows-only overlay is refused on darwin without a process', refused2.result.refusal === 'platform_unsupported' && mac.started === false);

    // The real worker process, over the real pipe. ping needs none of the macOS binaries.
    const live = new WorkerClient({ platform: 'darwin' });
    const ping = await live.request({ action: 'ping', text: 'héllo 中文' });
    ok('the real darwin worker answers ping over stdio', ping.ok === true && ping.result.pong === true && ping.result.text === 'héllo 中文' && ping.result.platform === 'darwin', JSON.stringify(ping));
    const elev = await live.request({ action: 'elevation' });
    ok('the real darwin worker answers elevation with no helper', elev.ok === true && elev.result.online === false);
    const snap = await live.request({ action: 'snapshot', hwnd: '101' });
    ok('the same client still refuses snapshot without a round trip', snap.result.refusal === 'platform_unsupported');
    await live.dispose();

    // A non-existent runner binary must surface as an engine error, not a hang.
    const real = createRunner({ spawn: () => ({ status: 127, stdout: '', stderr: 'no osascript here' }) });
    let threw = false;
    try { real.jxa('info'); } catch { threw = true; }
    ok('runner.jxa turns a failing osascript into a thrown Error', threw);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
