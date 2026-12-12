## 0.30.0-rc.2 — 2026-12-13

### The task-level card exists, and its off state costs nothing

`src/engine/progress.ps1` is a second window beside the HUD, and it is deliberately a **separate file with
a separate lifecycle**. The HUD is a safety surface: it is up whenever an action runs because a takeover
costs the owner their pointer, and it must never be a setting. This card is the opposite -- an optional
convenience that says which step of a longer task is running -- so folding the two into one file would
mean one lifecycle, one switch, and one reason for a bug to be ambiguous. They share the *architecture*
(an STA runspace, WPF, and a `DispatcherTimer` that only reads and writes `[WpmCtl]` fields, because
overlay.ps1 measured a cross-thread `Dispatcher.Invoke` at 1818 ms and sometimes never returning), not
the code.

**Off means off, and the assertion is structural.** Nothing in the file runs unless a caller sends
`action:'progress', on:true`: no runspace, no thread, no window. `test/progress-test.ps1` opens with five
arms that read the state *before* anything is started (no window, no hwnd, no ticks, no affinity attempt),
and `scripts/check.mjs` adds a desktop-free arm that reads the `status` branch (it must carry no progress
field -- a field there would mean the card is always on) and the worker's dispatch (the card may only be
created inside the `progress` case, behind the request's own flag). A switch whose off state still starts
a thread is the failure both arms are written against.

**The corner label is earned by a readback.** The window applies `WDA_EXCLUDEFROMCAPTURE`, reads the
window back, and reveals `capture-excluded` only when the readback is `17`. `SetWindowDisplayAffinity`
can return true and leave the previous value, so its return value is not evidence -- this repository has
already shipped that bug once, and the whole 0.32.0 line exists because of it. `progress-test.ps1`
asserts the readback (`affinity == 17`) rather than the call, and asserts the negative branch too: a build
older than 19041 must report `-1` and must **not** claim exclusion.

The card is `360x240` (clamped to 240..1600, with the size actually used reported back), corner radius 8,
`#191D26` at alpha 238 with a `#75A1DA` alpha-140 border, white text at alpha 255 with a 0.75 px black
shadow, `WS_EX_TOPMOST|WS_EX_NOACTIVATE`, and it is placed in *physical* pixels after reading its real
rect -- WPF's `Left`/`Top` are device independent and did not agree with this desktop at 150%.

Red-green, recorded rather than claimed: deleting the affinity call turns exactly two arms red
(`affinity=-1`); removing `$pump.Start()` turns three red (`ticks=0`, `rendered=False`, and the
after-update tick count); removing every `ProgressHwnd` clear turns `stop: the hwnd is cleared` red with
the leaked handle printed. `test/progress-test.ps1` **27 passed, 0 failed, 0 skipped**;
`test/hud-test.ps1` **78 passed, 0 failed, 0 skipped** (the HUD is untouched by this change and still
reuses its window across a turn); `npm run check` **GATE GREEN**.

Nothing in the engine creates this window yet: `progressOverlay` is the setting, and it lands in rc.5
with the position presets and the linger. Until then the only caller is the test.
