# Capability matrix: ok-use vs. wpm (Windows computer-use)

> **What this is.** A static, source-anchored comparison of two MCP servers that drive a Windows
> desktop: [ok-use](https://github.com/ok-oldking/ok-use) (31 Python `@tool()` functions) and
> `dsh-windows-parallel-mcp` (one `wpm` tool with 19 actions).
>
> **What this is not.** A benchmark. Nothing here was measured by running ok-use: it is not installed
> (its `setup` rewrites three agent configurations and leaves a resident service), so every ok-use
> cell is a **citation, not a same-condition measurement**. Performance numbers live in
> `bench/` and say so themselves.
>
> Snapshot: ok-use `1d83c487` (`bench/peers/ok-use/okserver.py.ref`), wpm `src/schema/tools.json`.
> Captured 2026-12-13. Chinese edition: [capability-matrix.zh.md](capability-matrix.zh.md).

## Classes

| Judgement | Meaning |
| --- | --- |
| **Parity** | The task can be completed today, with the same effect, through the other product's surface. Wording, delivery shape or permission model may still differ — the difference is named in the last column. |
| **Coverage gap** | The task cannot be completed through the other product's surface, or only in a degraded form that changes the outcome. Every gap names the register entry (`G-xx`) that tracks it, or is marked 不补 (out of scope, with a reason). |
| **Our advantage** | The other product is weaker on this row. There are **no row-level entries**: ok-use's 31 tools are a one-way agent→machine surface, and our extra strengths (two policy axes, a closed refusal-code set, door/effect read-back, an audit trail) are cross-cutting, not per-action. They are listed in [Cross-cutting advantages](#cross-cutting-advantages) instead of being smeared into rows. |

## Surface legend

| # | wpm action | Anchor (`src/engine/worker.ps1`) | # | wpm action | Anchor |
| --- | --- | --- | --- | --- | --- |
| W1 | `windows` | :69 | W11 | `launch` | :423 |
| W2 | `click` | :152 | W12 | `clipboard` | :439 |
| W3 | `type` | :178 | W13 | `window` | :448 |
| W4 | `focus` | :341 | W14 | `key` | :216 |
| W5 | `status` | :73 | W15 | `scroll` | :204 |
| W6 | `snapshot` | :367 | W16 | `hover` | :328 |
| W7 | `screenshot` | :380 | W17 | `drag` | :238 |
| W8 | `preview` | :409 | W18 | `mouse` | :260 |
| W9 | `get` | :400 | W19 | `sequence` | :280 |
| W10 | `wait` | :388 | | | |

`●` = the action covers the task. `○` = degraded coverage: the task is reachable but the effect is
not identical. Blank = unrelated (left empty on purpose, per the plan).

## The matrix

ok-use tools are listed in declaration order; `L` is the `@tool()` line in
`bench/peers/ok-use/okserver.py.ref`.

| # | ok-use tool | L | W1 | W2 | W3 | W4 | W5 | W6 | W7 | W8 | W9 | W10 | W11 | W12 | W13 | W14 | W15 | W16 | W17 | W18 | W19 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `screenshot` | 125 |   |   |   |   |   |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |
| 2 | `zoom` | 137 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 3 | `list_windows` | 144 | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 4 | `list_controls` | 151 |   |   |   |   |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 5 | `inspect_window` | 162 |   |   |   |   |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 6 | `find_elements` | 175 |   |   |   |   |   | ● |   |   | ○ |   |   |   |   |   |   |   |   |   |   |
| 7 | `element_action` | 190 |   | ○ | ○ | ○ |   |   |   |   |   |   |   |   |   |   | ○ |   |   |   |   |
| 8 | `element_text` | 202 |   |   |   |   |   |   |   |   | ● |   |   |   |   |   |   |   |   |   |   |
| 9 | `list_monitors` | 209 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 10 | `cursor_position` | 215 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 11 | `get_status` | 220 |   |   |   |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 12 | `click` | 232 |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 13 | `double_click` | 241 |   | ○ |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ○ |
| 14 | `mouse_move` | 246 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |   |   |   |
| 15 | `mouse_down` | 251 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |   |
| 16 | `mouse_up` | 257 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |   |
| 17 | `drag` | 263 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |   |   |
| 18 | `scroll` | 276 |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |   |   |   |   |
| 19 | `type_text` | 284 |   |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 20 | `key` | 295 |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |   |   |   |   |   |
| 21 | `set_text` | 304 |   |   | ● |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 22 | `window_action` | 314 |   |   |   |   |   |   |   |   |   |   |   |   | ○ |   |   |   |   |   |   |
| 23 | `clipboard_read` | 322 |   |   |   |   |   |   |   |   |   |   |   | ● |   |   |   |   |   |   |   |
| 24 | `clipboard_write` | 337 |   |   |   |   |   |   |   |   |   |   |   | ● |   |   |   |   |   |   |   |
| 25 | `run_command` | 350 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 26 | `launch` | 357 |   |   |   |   |   |   |   |   |   |   | ● |   |   |   |   |   |   |   |   |
| 27 | `list_processes` | 365 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 28 | `kill_process` | 370 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 29 | `playwright_env` | 386 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
| 30 | `wait` | 395 |   |   |   |   |   |   |   |   |   | ● |   |   |   |   |   |   |   |   |   |
| 31 | `batch` | 401 |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | ● |

Totals: **20 parity / 11 coverage gaps** (4 of them out of scope) / 0 row-level advantages.

## Row judgements

| # | ok-use tool | Judgement | Anchor (wpm) | Why |
| --- | --- | --- | --- | --- |
| 1 | `screenshot(window, monitor, max_size, format, method)` | Parity | `src/engine/worker.ps1:380`, schema `wpm_screenshot` | Both capture a window or the whole desktop. Delivery differs by design: ok-use returns the image inline, wpm writes a PNG to disk and returns the coordinate mapping (`screenRect`/`scale`/`dpiAware`) as data, because a caller that cannot map pixels to screen coordinates will click blind. ok-use's `monitor` index has no wpm equivalent (wpm: one window or `fullScreen`); wpm's `maxWidth` is a downscale, not a crop — see `zoom`. |
| 2 | `zoom(region, window, ...)` | **Coverage gap** | — | **G-08.** Nothing in wpm crops a region out of a screenshot; `wpm_screenshot` only has `markRegion` (an overlay drawing, not a crop) and `maxWidth`. This is the cheapest way to give a vision model detail without a second capture, and it is the fallback for targets with no accessibility tree. Planned in `docs/gap-register.md` P0. |
| 3 | `list_windows(query, include_hidden)` | Parity | `:69` (`Get-WpmWindowList`) | Same enumeration (hwnd, title, class, pid, rect). wpm deliberately lists only visible, titled, non-minimized windows — a list padded with invisible helper windows makes target selection guesswork — so there is no `include_hidden` switch. The filter is the documented stance, not an omission: the `windows` description states it and an empty list is reported as an empty list. |
| 4 | `list_controls(window, max_items)` | Parity | `:367` (`snapshot`) | wpm's numbered element table is the same read, one line per element with a continuous label, control type, name, automation id, rect and the patterns it exposes. The `maxElements` cap is the analogue of `max_items`. |
| 5 | `inspect_window(window)` | Parity | `:367` + `lib/engine.js` refusal mapping | ok-use answers "what kind of app is this"; wpm answers the same question through the snapshot it can produce plus its closed refusal set — `uia_tree_empty` (UI Automation disabled at launch), `unreachable` (tree alive, nothing at the named point). The information is derived rather than a dedicated verb; the refusal code is what makes it actionable. |
| 6 | `find_elements(window, name, role, automation_id, ..., include_offscreen)` | **Coverage gap** | `:367` (`find` filter) | **G-10 (half).** wpm's `find` is a filter applied *inside a walk that requires `hwnd`*, so it cannot search across windows, and `include_offscreen` has no counterpart (`interactableOnly` is the closest, but it is a different axis). Filtering one known window works today; "where is the OK button" does not. |
| 7 | `element_action(element, action, value, allow_focus_change)` | **Coverage gap** | `:152` `:178` `:341` `:204` | wpm reaches UIA through verbs, not patterns: `click` (Invoke/Toggle-style activation and message door), `type` (Value), `scroll` (Scroll), `focus` (SetFocus). The patterns ok-use exposes as an enum — `expand`/`collapse`/`select` on a tree or list item — have no wpm verb, and `allow_focus_change` has no knob (wpm's foreground change is self-reversing by construction). |
| 8 | `element_text(element, window, max_chars)` | Parity | `:400` (`get`, `property:"value"`) | Same read: a field's value, or text from a document element, with a character bound. |
| 9 | `list_monitors()` | **Coverage gap** | — | **G-09.** The engine already enumerates monitors (`src/engine/win.ps1:579-623`, exercised by `test/rail-test.ps1:70-76`) but no tool exposes it, so a caller cannot map a `screenRect` to a monitor on a multi-monitor desktop. Pure read, no new disturbance level — scheduled P0. |
| 10 | `cursor_position(window)` | **Coverage gap** | — | No wpm action reports the pointer position, and `wpm_get` reads element properties only (value/bounds/name/enabled/patterns/automationId/offscreen/controlType). The information is needed to decide whether a click is already where the caller wants it; cost is one `GetCursorPos`, but it is not in this plan's P0. |
| 11 | `get_status()` | Parity | `:73` (`Get-WpmStatus`) | Both report privileges/integrity, foreground window and session facts. wpm adds the paused flag and the age of the last human input (its refusal vocabulary depends on it) and omits the monitor list (`G-09`). |
| 12 | `click(x, y, button, clicks, window, mode, modifiers)` | Parity | `:152` | Same point-click with window-relative coordinates. wpm splits the difference: the *door* is reported (`level`, `door`) and the *effect* is read back, and `clicks` has no counterpart (see `double_click`). |
| 13 | `double_click(x, y, window, mode)` | **Coverage gap** | `:280` (`sequence`) | `wpm_click` has no click-count parameter (`clicks` is absent from its schema). Two clicks can be sequenced, but the system-level double-click (`WM_LBUTTONDBLCLK` / pointer click count) is not synthesised, so a control that only reacts to a real double-click stays unreachable. Degraded, not absent. |
| 14 | `mouse_move(x, y, window, mode)` | Parity | `:328` (`hover`) | Background `WM_MOUSEMOVE` without moving the cursor, plus the element under the point reported back. Same semantics, quieter default. |
| 15 | `mouse_down(button, x, y, window, mode)` | Parity | `:260` (`mouse`, `direction:"down"`) | Press and hold across calls. |
| 16 | `mouse_up(button, x, y, window, mode)` | Parity | `:260` (`mouse`, `direction:"up"`) | Release. |
| 17 | `drag(start_x, start_y, x, y, button, ..., duration, hold)` | Parity | `:238` | Press, optionally hold, glide, release; both expose duration/hold intent. |
| 18 | `scroll(x, y, direction, amount, window, mode)` | Parity | `:204` | Wheel notches at a point, with a background door first and a UIA Scroll fallback. |
| 19 | `type_text(text, window, mode, control)` | Parity | `:178` | Unicode text as keystrokes, newline = Enter. wpm can target the first editable classic child (quiet) or a named UIA element (bounded flash). |
| 20 | `key(keys, repeat, hold, window, mode, control)` | Parity | `:216` | One chord per call; `down`/`up` can span calls. Same vocabulary (`ctrl+s`, `alt+f4`, …). |
| 21 | `set_text(text, window, control)` | Parity | `:178` (`replace:true`) | Replace the whole value in one step instead of select-all-then-type. Same outcome, and it avoids the intermediate state where the field is empty. |
| 22 | `window_action(window, action, x, y, width, height)` | **Coverage gap** | `:448` | wpm exposes five ops (`minimize`, `restore`, `move`, `resize`, `topmost`); ok-use exposes thirteen including `maximize`, `close`, `show`, `show_noactivate`, `hide`, `focus`. Deliberate scope: a close/hide verb is a destructive action whose worst case (unsaved work) is not bounded by a policy level, so wpm never grew one. Not scheduled; recorded in the register as 不补. |
| 23 | `clipboard_read()` | Parity | `:439` (`read`) | Text (and file paths when files were copied). |
| 24 | `clipboard_write(text)` | Parity | `:439` (`write`) | Text only, same as ok-use. |
| 25 | `run_command(command, shell, cwd, timeout)` | **Coverage gap** | — | 不补. Command execution belongs to the host shell, which already has the user's shell, their cwd and their own sandbox; a desktop tool that can run arbitrary commands inherits a worst case that no disturbance level can bound. This is a boundary, not a missing feature. |
| 26 | `launch(target, arguments, cwd, elevated, show)` | Parity | `:423` | Start a program with arguments. wpm separates *allowed to launch* from *allowed to move the cursor* (`policy.js`, one axis per question) and requires consent for app launch; ok-use's `elevated` flag has no wpm counterpart on this verb — elevation is a separate, audited helper. |
| 27 | `list_processes(query, limit)` | **Coverage gap** | — | 不补. Same boundary as `run_command`: process enumeration is host-shell territory. A partial list from a desktop tool would be worse than no list, because the caller cannot tell what was filtered. |
| 28 | `kill_process(pid, tree)` | **Coverage gap** | — | 不补. Terminating a process (with its children) is unbounded destruction; it stays outside a computer-use tool whose whole safety story is "the worst case is a stolen cursor, and it self-reverses". |
| 29 | `playwright_env()` | **Coverage gap** | — | 不补. Driving a browser is `dsh-browser-cdp`'s job (CDP, page-internal semantics, zero global cursor disturbance); ok-use solves it by bundling its own Playwright profile. Adding a second browser stack to the desktop tool would split the ownership line and double the install surface. |
| 30 | `wait(seconds)` | Parity | `:388` | wpm is stronger in *kind* (wait for element/window/idle instead of sleeping), weaker in *arity* (no plain "sleep N seconds"). Both answer "do not poll". |
| 31 | `batch(steps, stop_on_error)` | Parity | `:280` (`sequence`) | One request, ordered steps, stop at the first refusal — wpm reports `completed[]` and `refusedAt`, so the caller knows exactly how far it got. `stop_on_error:false` (keep going after a failure) has no wpm counterpart: a sequence that continues past a refusal is how half-applied state happens. |

## Hand-operation surface (three parties, seven columns)

The tool matrix above asks "can the agent do it". This one asks "can the **person** take over", which
is a different product axis: ok-use has no answer at all, and the two of ours answer it with very
different cost structures (page-internal CDP vs. a borrowed physical cursor).

Anchors: `BCD/src/cast-server.ts`, `BCD/src/cast/panel-actions.ts`, `BCD/src/cast/run-queue.ts`,
`BCD/src/client/index.ts`, `WPM/src/engine/hud.ps1`, `WPM/src/engine/takeover.ps1`, and
`bench/peers/ok-use/okserver.py.ref`.

| Party | 1. Trigger | 2. Visible surface | 3. Input channel | 4. Interrupt channel | 5. Audit | 6. Permission gate | 7. Failure semantics |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **browser-cdp** | Sidebar tab via `dsh-better-sidebar`; floating observation ball `#dsh-ego-fab` when no sidebar; "pop out" swaps the headless browser for a headed one on the same profile (tabs survive) | Live page mirror + tab strip + a status badge whose breathing is the agent-activity signal (`src/client/index.ts:675` `ACTIVE_WINDOW_MS`, `:706` keyframes) | CDP `Input.dispatchMouseEvent`/`dispatchKeyEvent` — page-internal, `isTrusted === true` at the page, **no global cursor movement**; pick-to-input through `src/worker/pick-channel.ts` → `@"picks/*.json"` dropped into the input box | Per-backend serial chain in `src/cast/run-queue.ts` (`must-run` FIFO vs `latest` droppable, `:10-44`) — guarantees no concurrency, **not** semantic hand-off; panel actions usable only while the panel is up | **None** (`grep audit src/cast-server.ts src/cast/*.ts` → 0 hits) — **G-01** | Host `approval` for agent-initiated writes; a human clicking in the panel is not asking itself | `PanelActionOutcome { ok, reason }` (`src/cast/panel-actions.ts:32`); no closed code set, and a dropped `latest()` job leaves no trace |
| **wpm** | A single takeover action (`takeover:true`, one action at a time) or an MCP call; HUD is started by the engine and stopped in its own `finally` (`hud.ps1:1-17`) | Three-phase HUD (arming / active / done) that exists **only for the duration of a takeover**; the phase is signalled by surface colour, a 5px accent bar and text (`hud.ps1:150-163, 337-389`) | UIA patterns + the message door (L4, zero foreground change) by default; real synthetic input (L1) only in takeover | Three channels: the in-process volatile flag `[WpmCtl]::TakeoverAbort`, a global abort chord, and a per-process latch file the host half writes and that tests can inject (`takeover.ps1:18-20, 119-144`) | `%LOCALAPPDATA%\wpm\audit.log` — one JSONL line per action, allow **and** deny, lengths only never content (`lib/audit.js:1-29`); elevation gets `elevation-audit.log` | Two axes: `policy` (`readonly`/`quiet`/`balanced`/`full`, `lib/policy.js:32-60`) × per-action `level`/`worstLevel`; plus `takeoverAllowed`, `appConsentMode`, host approval | Closed refusal set (>20 codes: `no_hwnd`, `paused`, `elevated_target`, `uia_tree_empty`, `stale_screenshot`, …) arriving verbatim, plus `effectState` read-back |
| **ok-use** (reference) | **None** — no hand-operation entry exists; the person is outside the loop | **None** (tool results only) | UIA + screenshot coordinates + a bundled Playwright profile (`okserver.py:386`) | **None** | **None** | No policy layer; `launch(elevated=True)` asks the OS, not the caller's ceiling | Nearest-shaped tool result, or a Python exception |

Read across the rows: the two products are not "better/worse at hand-off", they are **different
kinds of disturbance**. browser-cdp borrows nothing physical — a human typing in the panel disturbs
only that page. wpm borrows the real pointer and keyboard, so its hand-off has to be time-boxed
(`takeoverMaxMs`), interruptible from three directions, and audited; and its HUD is per-action rather
than resident. That asymmetry is the reason the same seven columns produce an audit line for wpm and
nothing for browser-cdp today (**G-01**, **G-15**), and the reason a cross-layer lease is needed
before either can claim "the other side just acted" (**G-02**, **G-14**, **G-21**).

Two entries are deliberately "无" rather than weak: ok-use has no visible surface and no interrupt
channel at all (`okserver.py` has no HUD, no latch, no chord — the server is a function library with a
stdio face), so for the whole hand-off axis it is **not comparable**, and no score should be attached.

## Cross-cutting advantages

Not rows, because ok-use has no counterpart surface to compare against — these are properties of the
contract rather than verbs:

1. **Two policy axes per action.** ok-use has no policy level; wpm declares `level` (the disturbance
   it typically achieves) and `worstLevel` (the loudest it can fall back to) and refuses against the
   ceiling — see `lib/policy.js:1-60` and the per-action declaration in `src/schema/tools.json`.
2. **A closed refusal-code set.** 20+ codes (`no_hwnd`, `paused`, `elevated_target`, `uia_tree_empty`,
   `stale_screenshot`, `cross_layer_conflict`, …) arrive verbatim, so a caller can branch instead of
   parsing prose. ok-use answers with the nearest tool result or a Python exception.
3. **Door and effect are reported.** Every write says which door served it (`level`, `door`) and is
   read back (`effectState`), so "the call returned" is never mistaken for "the application changed".
4. **An audit trail.** `%LOCALAPPDATA%\wpm\audit.log` records one JSONL line per action (allow and
   deny), lengths only, never content. ok-use has no audit surface.

## Difference list: three to add, three to leave alone

**Must add** — each is cheap, read-only or nearly so, and each closes a hole that forces a caller into
guesswork:

1. **`zoom` / region crop (G-08).** wpm can only re-capture the whole frame, so "look closer" costs a
   second round trip and a full-size image; a crop is the same capture with a smaller export box.
2. **`list_monitors` (G-09).** The enumerator already exists (`win.ps1:579-623`) and is already
   covered by tests; without exposure, a `screenRect` cannot be attributed to a monitor, and a
   multi-monitor desktop silently shifts every coordinate.
3. **Cross-window `find_elements` (G-10).** `find` works only inside a walk that requires `hwnd`, so
   "which window has the OK button" cannot be asked at all — the caller must enumerate windows and
   walk each tree itself.

**Deliberate non-goals** — recorded so nobody re-litigates them as oversights:

1. **`run_command`.** Command execution belongs to the host shell, which already carries the user's
   shell, cwd and sandbox; a desktop tool inheriting arbitrary execution has a worst case no
   disturbance level can bound.
2. **`kill_process`.** Terminating a process tree is unbounded destruction (unsaved work, foreground
   crash); it cannot be expressed as a self-reversing action, which is the whole safety story here.
3. **`playwright_env` / bundled browser.** Page-level work belongs to `dsh-browser-cdp` (CDP,
   page-internal semantics, zero global cursor disturbance); a second browser stack would split
   ownership and double the install surface.

`list_processes` and `window_action`'s `close`/`hide` verbs follow the same reasoning as (1)/(2) and are
carried in the register's 不补 table.

## Follow-ups

- Three must-add gaps — `zoom` (G-08), `list_monitors` (G-09), cross-window `find_elements` (G-10) —
  and three deliberate non-goals — `run_command`, `kill_process`, `playwright_env` — are spelled out
  in [gap-register.md](gap-register.md).
- The row set is generated from `bench/peers/ok-use/tools.static.json` and `bench/self/tools.json`;
  both have a `--check` mode, so a contract drift turns this document stale loudly rather than
  silently.
