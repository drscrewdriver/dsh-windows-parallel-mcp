// worker-smoke.mjs — drive the real PowerShell worker over the real protocol.
//
// WHY A PROCESS TEST AND NOT A MOCK. Three of the four things that can break the sidecar are
// invisible to a mock: whether the worker starts at all on this host, whether its JSON survives the
// trip unchanged (a stray Write-Output from Add-Type or an assembly load breaks the line protocol),
// whether a non-ASCII string survives GBK-configured stdio, and whether a malformed request still
// gets an answer instead of wedging the reader. Each has already cost a run somewhere in this
// ecosystem, and every one of them is one spawn away from being checked.
//
// It asserts BEHAVIOUR, never timing: the first call pays the PowerShell start, so a latency bound
// here would be measuring this machine's cold-start, not the product.
//
// Exit code 1 on any failed assertion.
import { writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkerClient, resolvePowerShell, workerScript, abortLatchPath } from '../lib/engine.js';

let pass = 0;
const failures = [];
function ok(name, condition, detail = '') {
  if (condition) { pass += 1; console.log(`  PASS  ${name}`); }
  else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` :: ${detail}` : ''}`); }
}

const script = workerScript();
console.log(`worker: ${script}`);
console.log(`powershell: ${resolvePowerShell()}`);

const client = new WorkerClient({ requestTimeoutMs: 60000 });
const startedAt = Date.now();

try {
  // ---- 1. the process comes up and answers ------------------------------------------------
  const ping = await client.request({ action: 'ping', text: '中文测试 ✓ 混合 ASCII' });
  ok('worker answers ping', ping.ok === true, JSON.stringify(ping).slice(0, 200));
  ok('ping carries a pid', typeof ping.result?.pid === 'number', String(ping.result?.pid));

  // ---- 2. non-ASCII survives the pipe in both directions -----------------------------------
  // The host's ANSI codepage is GBK; without explicit UTF-8 on both ends this comes back mojibake
  // and every window-title match silently fails. Comparing the exact string is the whole point.
  const sent = '中文测试 ✓ 混合 ASCII';
  ok('non-ASCII round-trips byte-identically', ping.result?.text === sent, `got=${JSON.stringify(ping.result?.text)}`);
  ok('length matches the .NET string length', ping.result?.len === sent.length, `len=${ping.result?.len} want=${sent.length}`);

  // ---- 3. a real query, not just an echo ---------------------------------------------------
  const st = await client.request({ action: 'status' });
  ok('status returns ok', st.ok === true, JSON.stringify(st).slice(0, 200));
  ok('status reports the pause flag', st.result?.paused === false, String(st.result?.paused));
  ok('status reports a stance', typeof st.result?.stance === 'string' && st.result.stance.length > 0, String(st.result?.stance));
  // foreground may legitimately be '0' (no window holds it), so the assertion is on presence, not value.
  ok('status carries a foreground field', 'foreground' in (st.result ?? {}), JSON.stringify(st.result ?? {}).slice(0, 160));

  const wins = await client.request({ action: 'windows' });
  ok('windows returns ok', wins.ok === true, JSON.stringify(wins).slice(0, 200));
  ok('windows returns an array', Array.isArray(wins.result?.windows), typeof wins.result?.windows);
  ok('windows count matches the array', wins.result?.count === wins.result?.windows?.length,
    `count=${wins.result?.count} len=${wins.result?.windows?.length}`);

  // ---- 4. a refusal is a normal answer, not a transport failure ----------------------------
  // Refusals come back as ok:true results carrying a code -- that separation is what lets the
  // tool layer distinguish "the engine said no" from "the engine is gone".
  const bad = await client.request({ action: 'click', hwnd: '1', x: 1, y: 1, settleMs: 0 });
  ok('dead hwnd is answered, not thrown', bad.ok === true, JSON.stringify(bad).slice(0, 200));
  ok('dead hwnd yields the no_hwnd code', bad.result?.refusal === 'no_hwnd', String(bad.result?.refusal));

  // ---- 5. unknown action is reported, and the worker stays alive ---------------------------
  const unknown = await client.request({ action: 'definitely-not-an-action' });
  ok('unknown action is refused by the worker', unknown.ok === false, JSON.stringify(unknown).slice(0, 160));
  const afterUnknown = await client.request({ action: 'ping' });
  ok('worker still answers after an unknown action', afterUnknown.ok === true);

  // ---- 6. the process is shared, not respawned per request --------------------------------
  ok('one worker served every request', afterUnknown.result?.pid === ping.result?.pid,
    `first=${ping.result?.pid} last=${afterUnknown.result?.pid}`);
  ok('no restart happened', client.restarts === 0, `restarts=${client.restarts}`);

  // ---- 7. the restart cap is enforced, not decorative (0.11.0 G3) --------------------------
  // A dedicated client driven against a deliberately-dying script (`exit 1` before answering):
  // the cap must arrive as the worker_wedged refusal naming the budget. Real deaths, real
  // spawns — the acceptance shape is "kill the worker past the cap, the next call refuses",
  // and a mock could pass while the real start() gate never fires.
  const dying = join(tmpdir(), `wpm-dying-${process.pid}.ps1`);
  writeFileSync(dying, 'exit 1\r\n', 'utf8');
  const capped = new WorkerClient({ script: dying, requestTimeoutMs: 8000 });
  try {
    let deaths = 0;
    for (let i = 0; i < 3; i++) {
      let rejected = null;
      try { await capped.request({ action: 'ping' }); }
      catch (err) { rejected = err; }
      ok(`dying worker call ${i + 1} rejects`, rejected !== null, 'resolved despite a script that exits');
      // the exit event may trail the rejection by an event-loop tick; the counter is what
      // matters, so wait for it rather than for a wall-clock guess
      const deadline = Date.now() + 5000;
      while (capped.restarts < i + 1 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      deaths = capped.restarts;
    }
    ok('every death was counted', deaths === 3, `restarts=${deaths}`);
    let wedged = null;
    try { await capped.request({ action: 'ping' }); }
    catch (err) { wedged = err; }
    ok('the call past the cap refuses with worker_wedged', wedged?.refusal === 'worker_wedged',
      String(wedged?.message ?? wedged).slice(0, 160));
    ok('the wedge message reports the exhausted budget', /3\/3/.test(String(wedged?.message)),
      String(wedged?.message).slice(0, 220));
  } finally {
    await capped.dispose();
    try { rmSync(dying, { force: true }); } catch { /* a temp file the OS will collect */ }
  }

  // ---- 8. a timeout kill arms the latch and leaves no orphan (0.11.0 G7) --------------------
  // A worker that never answers must be killed WITH the abort latch written first (a
  // half-stuck loop still polls it), and the latch must die with the process -- the
  // acceptance shape is "after one kill, no takeover-abort.* orphan is left behind".
  const hang = join(tmpdir(), `wpm-hang-${process.pid}.ps1`);
  writeFileSync(hang, 'Start-Sleep -Seconds 30\r\n', 'utf8');
  let killInfo = null;
  const killer = new WorkerClient({ script: hang, requestTimeoutMs: 700, onTimeoutKill: (info) => { killInfo = info; } });
  try {
    let timed = null;
    try { await killer.request({ action: 'screenshot' }); }
    catch (err) { timed = err; }
    ok('a silent worker hits its deadline', timed !== null && /did not answer/.test(String(timed?.message)),
      String(timed?.message ?? 'resolved').slice(0, 120));
    ok('the kill was announced to the host with pid and action',
      killInfo !== null && killInfo.pid > 0 && killInfo.action === 'screenshot', JSON.stringify(killInfo));
    const until = Date.now() + 8000;
    while (killer.restarts < 1 && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    ok('the killed worker was counted as a restart', killer.restarts === 1, `restarts=${killer.restarts}`);
    ok('the abort latch did not outlive the worker', !existsSync(abortLatchPath(killInfo?.pid ?? 0)),
      abortLatchPath(killInfo?.pid ?? 0));
  } finally {
    await killer.dispose();
    try { rmSync(hang, { force: true }); } catch { /* temp */ }
  }

  // ---- 9. the FIFO serialises and the queue is observable (0.12.0 G4) ----------------------
  // A slow request against the REAL worker, with a second sent while it is in flight: before
  // 0.12.0 both lines went into stdin back-to-back and each deadline ran from its own write --
  // the queued one could kill the worker out from under the running one (F5). The chain must
  // hold one request in flight, show the second in busyness(), and answer both from the SAME
  // worker without a restart.
  const slow = join(tmpdir(), `wpm-slow-${process.pid}.ps1`);
  // BOM first: this host's PowerShell 5.1 decodes BOM-less files as GBK, and the check covers
  // src/, not temp spares -- the same incident class the real worker's BOM guards.
  const slowSrc = `\ufeffwhile ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line.Trim() -eq '') { continue }
  $id = 'x'
  $m = [regex]::Match($line, '"id":"(\\d+)"')
  if ($m.Success) { $id = $m.Groups[1].Value }
  Start-Sleep -Milliseconds 1500
  $out = '{"id":"' + $id + '","ok":true,"result":{"pid":' + $PID + ',"slept":1500}}'
  [Console]::Out.WriteLine($out)
  [Console]::Out.Flush()
}
`;
  writeFileSync(slow, slowSrc, 'utf8');
  const fifo = new WorkerClient({ script: slow, requestTimeoutMs: 20000 });
  try {
    ok('an idle client reports itself idle', fifo.busyness().workerBusy === false && fifo.busyness().queueDepth === 0,
      JSON.stringify(fifo.busyness()));
    const p1 = fifo.request({ action: 'ping' });
    await new Promise((r) => setTimeout(r, 150)); // let #1 reach the write before #2 is queued
    const p2 = fifo.request({ action: 'ping' });
    const bus = fifo.busyness();
    ok('a concurrent request sees the worker busy', bus.workerBusy === true, JSON.stringify(bus));
    ok('a concurrent request is queued, not written', bus.queueDepth === 1, JSON.stringify(bus));
    const tSlow0 = Date.now();
    const [e1, e2] = await Promise.all([p1, p2]);
    const slowWall = Date.now() - tSlow0;
    ok('both queued requests were answered', e1.ok === true && e2.ok === true, `${e1.ok}/${e2.ok}`);
    ok('the slow answers proved serialisation (each slept)', e1.result?.slept === 1500 && e2.result?.slept === 1500);
    ok('one worker served the whole queue', e1.result?.pid === e2.result?.pid && e1.result?.pid > 0,
      `${e1.result?.pid} vs ${e2.result?.pid}`);
    ok('two queued sleeps cost real serial wall time', slowWall >= 2800, `wall=${slowWall}ms`);
    ok('the queue drained afterwards', fifo.busyness().workerBusy === false && fifo.busyness().queueDepth === 0,
      JSON.stringify(fifo.busyness()));
    ok('the last-action age clock is running', fifo.busyness().lastActionAgeMs >= 0 && fifo.lastActionAt > 0,
      JSON.stringify(fifo.busyness()));
    ok('no restart was needed to serialise', fifo.restarts === 0, `restarts=${fifo.restarts}`);
  } finally {
    await fifo.dispose();
    try { rmSync(slow, { force: true }); } catch { /* temp */ }
  }

  // ---- 10. a queue timeout refuses with engine_busy and saves the in-flight call (0.12.0 G4) --
  // The P0-e scenario, injected rather than desktop-simulated: a 2.5s worker, a 600ms queue
  // deadline. Pre-0.12.0 the queued request's own 20s timer would eventually have killed the
  // worker mid-first-call; now the QUEUED caller is refused, never written, and the IN-FLIGHT
  // call completes untouched -- "busy" and "broken" are different answers with different advice.
  const slow2 = join(tmpdir(), `wpm-slow2-${process.pid}.ps1`);
  // replaceAll: the literal 1500 appears in the sleep AND in the echoed result object, and the
  // assertion below reads the echo -- a first-occurrence-only replace would test 2500 timing
  // while claiming a 1500 answer.
  const slow2Src = slowSrc.replaceAll('1500', '2500');
  writeFileSync(slow2, slow2Src, 'utf8');
  const busyC = new WorkerClient({ script: slow2, requestTimeoutMs: 20000, queueTimeoutMs: 600 });
  try {
    const pA = busyC.request({ action: 'ping' });
    await new Promise((r) => setTimeout(r, 120));
    const pB = busyC.request({ action: 'ping' });
    let refusedB = null;
    try { await pB; } catch (err) { refusedB = err; }
    ok('the queued caller is refused with engine_busy', refusedB?.refusal === 'engine_busy',
      String(refusedB?.message ?? 'resolved').slice(0, 160));
    ok('the refusal text says the worker was NOT killed', /NOT killed/.test(String(refusedB?.message)),
      String(refusedB?.message).slice(0, 240));
    ok('the queue drained after the refusal', busyC.busyness().queueDepth === 0, JSON.stringify(busyC.busyness()));
    const eA = await pA;
    ok('the in-flight call completed while the other was refused', eA.ok === true && eA.result?.slept === 2500,
      JSON.stringify(eA).slice(0, 120));
    ok('no kill, no restart: busy is not broken', busyC.restarts === 0 && busyC.child !== null,
      `restarts=${busyC.restarts}`);
    // and the same client keeps working afterwards -- the refusal cost the queue, not the engine
    const pC = await busyC.request({ action: 'ping' });
    ok('the client still serves after an engine_busy refusal', pC.ok === true);
  } finally {
    await busyC.dispose();
    try { rmSync(slow2, { force: true }); } catch { /* temp */ }
  }
  // ---- 8b. integrated display-surface WIP: status reports the surface, and a forced absent
  //     display surface refuses screenshot with its own code instead of generic action_failed.
  //     The WPM_FORCE_* hooks exist in win.ps1 only so this branch is drivable on an ordinary
  //     (interactive) CI desktop without disconnecting an RDP session.
  const savedEnv = {
    surface: process.env.WPM_FORCE_NO_SURFACE,
    print: process.env.WPM_FORCE_SKIP_PRINTWINDOW,
  };
  process.env.WPM_FORCE_NO_SURFACE = '1';
  process.env.WPM_FORCE_SKIP_PRINTWINDOW = '1';
  const noSurface = new WorkerClient({ requestTimeoutMs: 60000 });
  try {
    const offSt = await noSurface.request({ action: 'status' });
    ok('forced screenless status still succeeds', offSt.ok === true && offSt.result?.ok !== false,
      JSON.stringify(offSt).slice(0, 200));
    ok('status carries the display-surface facts', offSt.result?.surface?.available === false
      && typeof offSt.result?.surface?.sessionState === 'string' && typeof offSt.result?.surface?.windowStation === 'string',
      JSON.stringify(offSt.result?.surface ?? null));
    const offShot = await noSurface.request({ action: 'screenshot', fullScreen: true });
    ok('a screenless full-screen screenshot refuses with no_display_surface',
      offShot.ok === true && offShot.result?.ok === false && offShot.result?.refusal === 'no_display_surface',
      JSON.stringify(offShot).slice(0, 260));
    ok('the refusal carries the session facts and a next step',
      Number.isInteger(offShot.result?.sessionId) && offShot.result?.sessionState === 'Simulated'
      && /no readable display surface|reconnect/i.test(String(offShot.result?.reason ?? '')),
      String(offShot.result?.reason ?? '').slice(0, 160));
  } finally {
    await noSurface.dispose();
    if (savedEnv.surface === undefined) delete process.env.WPM_FORCE_NO_SURFACE; else process.env.WPM_FORCE_NO_SURFACE = savedEnv.surface;
    if (savedEnv.print === undefined) delete process.env.WPM_FORCE_SKIP_PRINTWINDOW; else process.env.WPM_FORCE_SKIP_PRINTWINDOW = savedEnv.print;
  }
} catch (err) {
  failures.push('uncaught');
  console.error(`  FAIL  uncaught: ${err?.stack ?? err}`);
} finally {
  await client.dispose();
}

console.log(`\nworker-smoke: ${pass} passed, ${failures.length} failed (${Date.now() - startedAt}ms)`);
if (failures.length) {
  console.log(`failed: ${failures.join(', ')}`);
  process.exit(1);
}
