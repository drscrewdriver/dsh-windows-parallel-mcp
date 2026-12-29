// actions.mjs — the darwin preview's action table. One JSON request in, one result payload out,
// the same envelope shape worker.ps1 produces on Windows.
//
// WHAT THIS IS. A partial second engine for macOS, written in Node (the host already runs Node)
// and backed only by macOS built-ins: CGWindowListCopyWindowInfo for windows, screencapture for
// pixels, pbcopy/pbpaste for text, open for launching, CGEventPost for pointer and key events, and
// System Events keystroke for literal text. Nothing is installed, nothing is compiled.
//
// WHAT IT IS NOT. There is no Accessibility-tree reader here, so snapshot/preview/get/wait/focus
// and the window verb refuse with platform_unsupported rather than pretending. And there is no
// quiet door on macOS: a foreign app's controls cannot be clicked through window messages, so
// every actuation is real-cursor CGEvent input. That is the takeover tier by construction, which
// is why each of those actions refuses with takeover_unavailable unless the caller asked for
// takeover:true — the Windows gate order (policy full, takeoverAllowed, one-time approval) then
// applies unchanged before the request ever reaches this file.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { darwinUnsupportedReason, isDarwinSupported } from './capabilities.mjs';
import { modifierFlags, resolveKey } from './keys.mjs';
import { createRunner } from './runner.mjs';
import { ShotRegistry, pngSize } from './shot.mjs';

const PLATFORM = 'darwin';

/** Synchronous sleep for the launch poll; the worker is a serial line loop and nothing else runs. */
function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { const end = Date.now() + ms; while (Date.now() < end) { /* spin */ } }
}

/** Split a Windows-style command-line string on whitespace, honouring double quotes. */
export function splitArgs(s) {
  const out = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m;
  while ((m = re.exec(String(s ?? ''))) !== null) out.push(m[1] !== undefined ? m[1] : m[2]);
  return out;
}

/** The app name `open -a <name>` would match: the last path segment without its .app suffix. */
export function appNameOf(target) {
  const base = String(target ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
  return base.replace(/\.app$/i, '');
}

/**
 * @param {{runner?: {bin: Function, jxa: Function}, env?: Record<string, string|undefined>,
 *          now?: () => number, pid?: number, dataDir?: string}} [options]
 */
export function createActions(options = {}) {
  const runner = options.runner ?? createRunner();
  const env = options.env ?? process.env;
  const now = options.now ?? (() => Date.now());
  const pid = options.pid ?? process.pid;
  const shots = new ShotRegistry();
  const dataDir = options.dataDir ?? join(env.LOCALAPPDATA || env.TMPDIR || tmpdir(), 'wpm');
  const shotsDir = join(dataDir, 'shots');
  let shotSeq = 0;

  /** A refusal the engine decided BEFORE acting: the result shape format() reads. */
  const refuse = (code, reason, extra = {}) => ({ ok: true, result: { ok: false, refusal: code, reason, ...extra } });
  /** An engine-level failure: the envelope's ok=false, reported as action_failed by the host. */
  const fail = (reason) => ({ ok: true, result: { ok: false, refusal: 'action_failed', reason } });
  const startedAt = () => now();
  const elapsed = (t0) => Math.max(0, now() - t0);
  const tail = (r) => String((r && r.stderr) || '').trim();

  // ---- shared gates -------------------------------------------------------------------------

  /** Every actuation here is real CGEvent input: it IS the takeover tier. */
  function takeoverGate(req) {
    if (req.takeover === true) return '';
    return 'darwin actuation is real-cursor CGEvent input, so it is the takeover tier by construction. Pass takeover:true with policy:"full" and takeoverAllowed:true (and the one-time approval); nothing was sent';
  }

  /** Reads the TCC state through info.jxa. Returns '' when Accessibility is granted. */
  function accessibilityGate() {
    let info;
    try { info = runner.jxa('info'); } catch (err) { return `could not read the macOS permission state: ${err.message}`; }
    if (info && info.accessibility === true) return '';
    return 'macOS Accessibility permission is not granted (AXIsProcessTrusted=false). Enable it in System Settings > Privacy & Security > Accessibility for the terminal or host running wpm; nothing was sent';
  }

  function windowsNow() {
    const list = runner.jxa('windows');
    return Array.isArray(list) ? list : [];
  }

  /** Topmost layer-0 window whose bounds contain the point, or null. */
  function topmostAt(list, x, y) {
    for (const w of list) {
      if (x >= w.x && x < w.x + w.width && y >= w.y && y < w.y + w.height) return w;
    }
    return null;
  }

  /**
   * The target-window checks every pointer action makes before a single event is posted:
   * the window must be on screen, the point must be inside it, and the topmost window at the
   * point must be the target or another window of the same process. Returns '' when all pass.
   */
  function targetGate(req, x, y) {
    const hwnd = String(req.hwnd ?? '');
    const list = windowsNow();
    const target = list.find((w) => String(w.id) === hwnd);
    if (!target) return { code: 'window_unavailable', reason: `window '${hwnd}' is not among the on-screen windows this engine can see (CGWindowID)` };
    if (x < target.x || x >= target.x + target.width || y < target.y || y >= target.y + target.height) {
      return { code: 'invalid_argument', reason: `point (${x},${y}) is outside window ${hwnd} (${target.owner || 'unknown'}), whose bounds are ${target.x},${target.y} ${target.width}x${target.height}; nothing was sent` };
    }
    const top = topmostAt(list, x, y);
    if (top && top.id !== target.id && top.pid !== target.pid) {
      return { code: 'window_obscured', reason: `point (${x},${y}) is covered by window ${top.id} (${top.owner || 'unknown'}); the event would land there, not on ${hwnd}. Bring the target forward first (open -a ${target.owner || 'App'} activates it); nothing was sent` };
    }
    return { target };
  }

  /** Resolves click coordinates, converting image pixels through the shot registry. */
  function pointOf(req) {
    let x = Math.round(Number(req.x));
    let y = Math.round(Number(req.y));
    const converted = { image: false };
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { error: refuse('invalid_argument', `x and y must be finite numbers, got ${JSON.stringify(req.x)} and ${JSON.stringify(req.y)}`) };
    if (req.space === 'image') {
      const conv = shots.toScreen(String(req.shotId ?? ''), x, y);
      if (!conv.ok) return { error: refuse('stale_screenshot', conv.reason) };
      converted.image = true;
      converted.imagePoint = `${x},${y}`;
      converted.scale = conv.shot.scale;
      converted.shotId = conv.shot.shotId;
      x = conv.x; y = conv.y;
    }
    return { x, y, converted };
  }

  function success(fields) {
    return { ok: true, result: { ok: true, ...fields } };
  }

  // ---- reads --------------------------------------------------------------------------------

  function ping(req) {
    const text = String(req.text ?? '');
    return { ok: true, result: { pong: true, pid, text, len: text.length, platform: PLATFORM } };
  }

  function abort() {
    return { ok: true, result: { aborted: false, platform: PLATFORM, detail: 'darwin preview: no long-running action to abort' } };
  }

  function elevation() {
    return { ok: true, result: { online: false, helperPid: 0, helperSha256: '', platform: PLATFORM, detail: 'the Windows elevated helper does not exist on macOS' } };
  }

  function status() {
    const info = runner.jxa('info');
    const fg = info && info.frontmost ? info.frontmost : null;
    const ax = !!(info && info.accessibility === true);
    const sr = !!(info && info.screenRecording === true);
    return {
      ok: true,
      result: {
        ok: true, platform: PLATFORM, paused: false,
        foreground: fg ? fg.name : '', foregroundPid: fg ? fg.pid : 0,
        foregroundApp: fg ? fg.name : '', foregroundBundle: fg ? fg.bundle : '',
        focusControl: '', lastInputAgeMs: null, lastAction: 'status',
        overlayRunning: false, hudOn: false, hotkeyRegistered: false, dpiAware: true,
        permissions: { accessibility: ax, screenRecording: sr },
        stance: `darwin preview: CGEvent actuation is takeover-tier only; accessibility=${ax ? 'granted' : 'denied'} screenRecording=${sr ? 'granted' : 'denied'}`,
      },
    };
  }

  function windows() {
    const list = windowsNow();
    const out = list.map((w) => ({
      hwnd: String(w.id), title: w.name || w.owner || '', cls: w.owner || '', pid: w.pid,
      rect: `${w.x},${w.y},${w.x + w.width},${w.y + w.height}`,
      owner: w.owner, name: w.name, x: w.x, y: w.y, width: w.width, height: w.height,
    }));
    return { ok: true, result: { ok: true, platform: PLATFORM, windows: out, count: out.length } };
  }

  function monitors() {
    const raw = runner.jxa('screens');
    const screens = Array.isArray(raw) ? raw : [];
    const main = screens.find((s) => s.x === 0 && s.y === 0) || screens[0] || { width: 0, height: 0 };
    const H = Number(main.height) || 0;
    const list = screens.map((s, i) => {
      const top = Math.round(H - (s.y + s.height));
      const scale = Number(s.scale) || 1;
      return {
        index: i, primary: s.x === 0 && s.y === 0,
        bounds: { left: Math.round(s.x), top, right: Math.round(s.x + s.width), bottom: top + Math.round(s.height), width: Math.round(s.width), height: Math.round(s.height) },
        dpi: Math.round(72 * scale), scale,
        physical: { width: Math.round(s.width * scale), height: Math.round(s.height * scale) },
      };
    });
    const left = Math.min(0, ...list.map((m) => m.bounds.left));
    const top = Math.min(0, ...list.map((m) => m.bounds.top));
    const right = Math.max(0, ...list.map((m) => m.bounds.right));
    const bottom = Math.max(0, ...list.map((m) => m.bounds.bottom));
    return {
      ok: true,
      result: {
        ok: true, platform: PLATFORM, monitors: list, count: list.length, dpiAware: true,
        virtualScreen: { left, top, right, bottom, width: right - left, height: bottom - top },
        note: 'bounds are in screen POINTS (top-left origin, the same space CGWindowList and click use); physical pixels = points x scale',
      },
    };
  }

  // ---- desktop verbs ------------------------------------------------------------------------

  function clipboard(req) {
    const op = req.op === 'write' ? 'write' : 'read';
    const format = req.format === 'image' ? 'image' : 'text';
    const t0 = startedAt();
    if (format === 'image') {
      const out = { ok: false, reason: 'clipboard format=image is not implemented in the darwin preview (text only); nothing was read or written' };
      out.refusal = 'platform_unsupported';
      return { ok: true, result: out };
    }
    if (op === 'read') {
      const r = runner.bin('/usr/bin/pbpaste', []);
      if (!r.ok) return fail(`pbpaste failed: ${tail(r) || `exit ${r.status}`}`);
      const max = Math.max(1, Math.min(65536, Number(req.maxChars) || 65536));
      const chars = r.stdout.length;
      const truncated = chars > max;
      return success({
        op: 'read', clipFormat: 'text', chars, truncated, effect: 'readback-verified',
        detail: `clipboard=read format=text chars=${chars}${truncated ? ` truncated=${max}` : ''}`,
        latencyMs: elapsed(t0),
      });
    }
    const text = String(req.text ?? '');
    if (text.length === 0) return fail('clipboard write needs text; an empty write is indistinguishable from an already-empty clipboard');
    const w = runner.bin('/usr/bin/pbcopy', [], { input: text });
    if (!w.ok) return fail(`pbcopy failed: ${tail(w) || `exit ${w.status}`}`);
    const rb = runner.bin('/usr/bin/pbpaste', []);
    const readbackChars = rb.ok ? rb.stdout.length : -1;
    const matches = rb.ok && rb.stdout === text;
    return success({
      op: 'write', clipFormat: 'text', chars: text.length, readbackChars,
      effect: matches ? 'readback-verified' : 'unverified',
      detail: `clipboard=write format=text chars=${text.length} readbackChars=${readbackChars}${matches ? '' : ' readbackMismatch=true'}`,
      latencyMs: elapsed(t0),
    });
  }

  function launch(req) {
    const target = String(req.target ?? '').trim();
    if (!target) return fail('launch needs a target');
    const waitMs = Math.max(0, Math.min(30000, Number(req.waitMs) || 0));
    const t0 = startedAt();
    const argv = typeof req.args === 'string' && req.args.trim() ? splitArgs(req.args) : [];
    const isPath = target.includes('/') || /\.app$/i.test(target);
    const openArgs = isPath ? [target] : ['-a', target];
    if (argv.length) openArgs.push('--args', ...argv);
    const r = runner.bin('/usr/bin/open', openArgs);
    if (!r.ok) return fail(`open failed: ${tail(r) || `exit ${r.status}`}`);
    const want = appNameOf(target);
    let app = null;
    const deadline = now() + waitMs;
    for (;;) {
      try {
        const apps = runner.jxa('apps');
        app = (Array.isArray(apps) ? apps : []).find((a) => a && a.name && a.name.toLowerCase() === want.toLowerCase()) || null;
      } catch { app = null; }
      if (app || now() >= deadline) break;
      sleepSync(150);
    }
    let hwnd = '';
    if (app && app.pid) {
      try {
        const win = windowsNow().find((w) => w.pid === app.pid);
        if (win) hwnd = String(win.id);
      } catch { /* no window observed yet is reported, not invented */ }
    }
    return success({
      pid: app ? app.pid : 0, processName: app ? app.name : want, hwnd,
      detail: app ? (hwnd ? 'launched; window observed' : 'launched; window-not-yet') : 'open accepted the request but no running app matched the target within waitMs',
      effect: 'reported-by-send', waitedMs: elapsed(t0), latencyMs: elapsed(t0),
    });
  }

  function pruneShots(keep) {
    try {
      const files = readdirSync(shotsDir).filter((f) => f.endsWith('.png'))
        .map((f) => ({ f, m: statSync(join(shotsDir, f)).mtimeMs })).sort((a, b) => b.m - a.m);
      for (let i = keep; i < files.length; i += 1) { try { rmSync(join(shotsDir, files[i].f), { force: true }); } catch { /* best effort */ } }
      const live = new Set(files.slice(0, keep).map((x) => x.f.replace(/\.png$/, '')));
      for (const id of [...shots.shots.keys()]) if (!live.has(id)) shots.shots.delete(id);
    } catch { /* retention is best effort; the registry still bounds itself */ }
  }

  function screenshot(req) {
    const t0 = startedAt();
    if (Number(req.maxWidth) > 0 || Number(req.maxEdge) > 0 || req.markRegion === true) {
      const out = { ok: false, reason: 'screenshot maxWidth/maxEdge/markRegion (resampling and the region outline) are not implemented in the darwin preview; omit them or resize afterwards; nothing was captured' };
      out.refusal = 'platform_unsupported';
      return { ok: true, result: out };
    }
    let info;
    try { info = runner.jxa('info'); } catch (err) { return fail(`could not read the macOS permission state: ${err.message}`); }
    if (!info || info.screenRecording !== true) {
      return fail('Screen Recording permission is not granted (CGPreflightScreenCaptureAccess=false). Enable it in System Settings > Privacy & Security > Screen Recording for the terminal or host running wpm; nothing was captured');
    }
    const region = Array.isArray(req.region) && req.region.length === 4 ? req.region.map(Number) : null;
    let rect; let capArgs;
    if (req.fullScreen === true) {
      const scr = runner.jxa('screens');
      const main = (Array.isArray(scr) ? scr : []).find((s) => s.x === 0 && s.y === 0) || (Array.isArray(scr) ? scr[0] : null);
      if (!main) return fail('no screen was reported by NSScreen');
      rect = { left: 0, top: 0, right: Math.round(main.width), bottom: Math.round(main.height) };
      capArgs = ['-x', '-t', 'png'];
    } else if (region && region.every(Number.isFinite)) {
      const [rx, ry, rw, rh] = region.map((n) => Math.round(n));
      rect = { left: rx, top: ry, right: rx + rw, bottom: ry + rh };
      capArgs = ['-x', '-t', 'png', '-R', `${rx},${ry},${rw},${rh}`];
    } else {
      const hwnd = String(req.hwnd ?? '');
      const win = windowsNow().find((w) => String(w.id) === hwnd);
      if (!win) return refuse('window_unavailable', `hwnd '${hwnd}' is not among the on-screen windows this engine can see (CGWindowID)`);
      rect = { left: win.x, top: win.y, right: win.x + win.width, bottom: win.y + win.height };
      capArgs = ['-x', '-o', '-t', 'png', '-l', String(win.id)];
    }
    mkdirSync(shotsDir, { recursive: true });
    shotSeq += 1;
    const shotId = `shot-${now()}-${shotSeq}`;
    const file = join(shotsDir, `${shotId}.png`);
    const r = runner.bin('/usr/sbin/screencapture', [...capArgs, file], { timeoutMs: 20000 });
    if (!r.ok || !existsSync(file)) return fail(`screencapture failed: ${tail(r) || 'no file written'}`);
    const buf = readFileSync(file);
    const size = pngSize(buf);
    if (!size) return fail('screencapture wrote a file that is not a readable PNG');
    const rectW = rect.right - rect.left;
    const scale = rectW > 0 ? Math.round((size.width / rectW) * 1e6) / 1e6 : 1;
    const keep = Math.max(1, Math.min(200, Number(req.shotsKeep) || 10));
    const createdAtUtcMs = now();
    shots.add({ shotId, file, scale, identity: scale === 1, screenRect: rect, imageSize: size, frame: 'cgwindow', captureBackend: 'screencapture', createdAtUtcMs });
    pruneShots(keep);
    return success({
      shotId, file, screenRect: rect, imageSize: size, scale, identity: scale === 1,
      frame: 'cgwindow', captureBackend: 'screencapture', dpiAware: true, bytes: buf.length,
      shotsKeep: keep, latencyMs: elapsed(t0), capturedAtUtcMs: createdAtUtcMs,
      ...(region ? { regionApplied: { x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top } } : {}),
    });
  }

  // ---- actuation: every one of these is takeover-tier --------------------------------------

  function pointer(req, op) {
    const denied = takeoverGate(req);
    if (denied) return refuse('takeover_unavailable', denied);
    const t0 = startedAt();
    const p = pointOf(req);
    if (p.error) return p.error;
    if (req.label !== undefined || (typeof req.elementName === 'string' && req.elementName !== '')) {
      const out = { ok: false, reason: "click by label/elementName needs the macOS Accessibility tree, which the darwin preview does not read yet; pass x,y in screen or image space instead; nothing was sent" };
      out.refusal = 'platform_unsupported';
      return { ok: true, result: out };
    }
    const gate = targetGate(req, p.x, p.y);
    if (gate.reason) return refuse(gate.code || 'window_unavailable', gate.reason);
    if (op === 'drag') {
      const ex = p.x + Math.round(Number(req.deltaX) || 0);
      const ey = p.y + Math.round(Number(req.deltaY) || 0);
      const endGate = targetGate(req, ex, ey);
      if (endGate.reason) return refuse(endGate.code === 'invalid_argument' ? 'invalid_argument' : 'window_obscured', `the drag END is not on the target: ${endGate.reason}`);
    }
    const ax = accessibilityGate();
    if (ax) return refuse('takeover_unavailable', ax);
    const button = ['left', 'right', 'middle'].includes(String(req.mouseButton)) ? String(req.mouseButton) : 'left';
    let payload; let detail;
    if (op === 'click') { payload = { op: 'click', x: p.x, y: p.y, button }; detail = `CGEvent ${button} click at screen (${p.x},${p.y})${p.converted.image ? ` from image (${p.converted.imagePoint}) scale=${p.converted.scale}` : ''}`; }
    else if (op === 'hover') { payload = { op: 'move', x: p.x, y: p.y, button: 'left' }; detail = `CGEvent pointer move to screen (${p.x},${p.y})`; }
    else if (op === 'scroll') { payload = { op: 'scroll', x: p.x, y: p.y, button: 'left', deltaY: Math.round(Number(req.deltaY) || 0), deltaX: Math.round(Number(req.deltaX) || 0) }; detail = `CGEvent scroll at screen (${p.x},${p.y}) notchesY=${Math.round((Number(req.deltaY) || 0) / 120)} notchesX=${Math.round((Number(req.deltaX) || 0) / 120)}`; }
    else if (op === 'drag') { payload = { op: 'drag', x: p.x, y: p.y, button, dx: Math.round(Number(req.deltaX) || 0), dy: Math.round(Number(req.deltaY) || 0), steps: 12 }; detail = `CGEvent ${button} drag from screen (${p.x},${p.y}) by (${payload.dx},${payload.dy}) in ${payload.steps} segments`; }
    else { payload = { op: req.direction === 'up' ? 'up' : 'down', x: p.x, y: p.y, button }; detail = `CGEvent ${button} mouse ${payload.op} at screen (${p.x},${p.y})`; }
    let res;
    try { res = runner.jxa('pointer', [JSON.stringify(payload)]); } catch (err) { return fail(String(err.message || err)); }
    if (res && res.steps) detail += ` (steps=${res.steps})`;
    return success({
      channel: 'cgevent', level: 1, door: 'cgevent', effect: 'reported-by-send', focusTaken: 'true', detail,
      latencyMs: elapsed(t0), screenPoint: `${p.x},${p.y}`,
      ...(p.converted.image ? { coordSpace: 'image', shotId: p.converted.shotId, imagePoint: p.converted.imagePoint, scale: p.converted.scale } : {}),
    });
  }

  /** Keyboard input goes to the frontmost application: verify that is the named window's process. */
  function frontmostGate(req) {
    const hwnd = String(req.hwnd ?? '');
    const list = windowsNow();
    const target = list.find((w) => String(w.id) === hwnd);
    if (!target) return { reason: `window '${hwnd}' is not among the on-screen windows this engine can see (CGWindowID)` };
    let info;
    try { info = runner.jxa('info'); } catch (err) { return { reason: `could not read the frontmost application: ${err.message}` }; }
    const fg = info && info.frontmost ? info.frontmost : null;
    if (!fg || Number(fg.pid) !== Number(target.pid)) {
      return { reason: `window ${hwnd} belongs to pid ${target.pid} (${target.owner || 'unknown'}), but the frontmost application is ${fg ? `${fg.name} (pid ${fg.pid})` : 'unknown'}; CGEvent keyboard input goes to the frontmost application. Bring the target forward first (open -a ${target.owner || 'App'} activates it); nothing was sent` };
    }
    return { target };
  }

  function key(req) {
    const denied = takeoverGate(req);
    if (denied) return refuse('takeover_unavailable', denied);
    const k = resolveKey(req.key);
    if (!k) return refuse('invalid_argument', `key '${req.key}' is not a key name the darwin preview can map to a macOS virtual key code (raw Windows VK numbers are not translated); nothing was sent`);
    const { flags, unknown } = modifierFlags(req.modifiers);
    if (unknown.length) return refuse('invalid_argument', `unknown modifier(s): ${unknown.join(', ')}; known: Ctrl, Alt, Shift, Win (Win = Command on macOS); nothing was sent`);
    const direction = req.direction === 'down' || req.direction === 'up' ? req.direction : 'press';
    const t0 = startedAt();
    const gate = frontmostGate(req);
    if (gate.reason) return refuse('window_unavailable', gate.reason);
    const ax = accessibilityGate();
    if (ax) return refuse('takeover_unavailable', ax);
    try { runner.jxa('key', [JSON.stringify({ keycode: k.keycode, flags, direction })]); } catch (err) { return fail(String(err.message || err)); }
    return success({
      channel: 'cgevent', level: 1, door: 'cgevent', effect: 'reported-by-send', focusTaken: 'true',
      detail: `key=${k.name} keycode=${k.keycode} flags=${flags} direction=${direction}`, latencyMs: elapsed(t0),
    });
  }

  function type(req) {
    const denied = takeoverGate(req);
    if (denied) return refuse('takeover_unavailable', denied);
    const text = typeof req.text === 'string' ? req.text : '';
    if (text.length === 0) return refuse('invalid_argument', 'type needs a non-empty text; nothing was sent');
    if (req.replace === true || (req.caretPosition && req.caretPosition !== 'idle')) {
      const out = { ok: false, reason: 'type replace/caretPosition is not implemented in the darwin preview (it types at the caret); nothing was sent' };
      out.refusal = 'platform_unsupported';
      return { ok: true, result: out };
    }
    const t0 = startedAt();
    const gate = frontmostGate(req);
    if (gate.reason) return refuse('window_unavailable', gate.reason);
    const ax = accessibilityGate();
    if (ax) return refuse('takeover_unavailable', ax);
    try { runner.jxa('type', [JSON.stringify({ text })]); } catch (err) {
      return fail(`System Events keystroke failed (it needs Accessibility AND Automation permission for System Events): ${String(err.message || err)}`);
    }
    return success({
      channel: 'system-events', level: 1, door: 'system-events', effect: 'reported-by-send', focusTaken: 'true',
      detail: `System Events keystroke chars=${text.length} (not read back: a synthetic keystroke is a dispatch, not an application-level confirmation)`,
      latencyMs: elapsed(t0),
    });
  }

  // ---- dispatch -----------------------------------------------------------------------------

  const table = {
    ping, abort, elevation, status, windows, monitors, clipboard, launch, screenshot, key, type,
    click: (req) => pointer(req, 'click'),
    hover: (req) => pointer(req, 'hover'),
    scroll: (req) => pointer(req, 'scroll'),
    drag: (req) => pointer(req, 'drag'),
    mouse: (req) => pointer(req, 'mouse'),
  };

  /**
   * @param {any} req @param {string} action
   * @returns {Promise<{ok: boolean, result?: any, error?: string, code?: string}>}
   */
  async function handle(req, action) {
    const a = String(action ?? '');
    if (!isDarwinSupported(a) || !table[a]) {
      const out = { ok: false, reason: darwinUnsupportedReason(a) };
      out.refusal = 'platform_unsupported';
      return { ok: true, result: out };
    }
    try {
      return table[a](req);
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err), code: '' };
    }
  }

  return { handle, table, shots };
}
