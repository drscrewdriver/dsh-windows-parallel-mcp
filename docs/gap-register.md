# Gap register: Windows computer-use (G-01 … G-21)

> Every row is a gap that came out of the [capability matrix](capability-matrix.md), re-checked
> against source on 2026-12-13. No row may say "待定" / TBD: a gap is either **补** (will be
> implemented), **半补** (a bounded part is worth doing), or **不补** (deliberately out of scope, with
> the reason stated). The roadmap at the bottom names the landing file and the assertion that fails if
> the change is reverted.
>
> Repositories: `WPM` = `dsh-windows-parallel-mcp`, `BCD` = `dsh-browser-cdp`.
> Chinese edition: [gap-register.zh.md](gap-register.zh.md).

## Register

| ID | Layer | Gap | Evidence anchor | Verdict | Prio | Lands in |
| --- | --- | --- | --- | --- | --- | --- |
| G-01 | browser | Human click/scroll/type/tab has **no audit trail**, and no `level`/`door` recorded | `grep -rn audit BCD/src/cast-server.ts BCD/src/cast/*.ts` → 0 hits; panel actions in `src/cast/panel-actions.ts:32` return only `{ ok, reason }` | **补** | P0 | BCD |
| G-02 | browser | The agent cannot know "the human just acted" | `src/cast/run-queue.ts:10-44` is a serial chain only; no owner/timestamp surface reaches a tool result | 补 | P1 | BCD |
| G-03 | browser | Pick-to-input is one-way: nothing structured comes back | `src/worker/pick-channel.ts`, `src/worker/pick-contract.ts` | 半补 | P3 | BCD |
| G-04 | browser | CAPTCHA detection never reaches the tool layer | `src/worker/cdp-cast-worker.ts:73-76` (text/iframe regex) → panel only; `bcdp_page_info` has no `needsHuman` | **补** | P0 | BCD |
| G-05 | browser | Only Web hosts have a hand-operation surface | `BCD/package.json` — "Headless/TUI hosts: tools-only" | 不补（文档化） | P3 | BCD docs |
| G-06 | desktop | No resident hand-operation surface; HUD lives only for one action | `WPM/src/engine/hud.ps1:1-17` (engine starts HUD, stops it in its own `finally`) | **补** | P1 | WPM |
| G-07 | desktop | Takeover is per-action, with no session lease | `WPM/src/schema/tools.json` `takeoverMaxMs`; no `wpm_handoff` tool | **补** | P1 | WPM |
| G-08 | desktop | `zoom` (region crop) missing entirely | No crop in `src/engine/*.ps1` or `lib/`; `wpm_screenshot` exposes only `markRegion`/`maxWidth` | **补** | P0 | WPM |
| G-09 | desktop | `monitors` enumerated internally but not exposed | `WPM/src/engine/win.ps1:579-623` (`EnumDisplayMonitors` + `GetDpiForMonitor`), covered by `test/rail-test.ps1:70-76` | **补** | P0 | WPM |
| G-10 | desktop | Cross-window `find_elements` missing: `find` needs an `hwnd` first | `WPM/src/schema/tools.json` `wpm_snapshot` requires `hwnd` | 补 | P2 | WPM |
| G-11 | desktop | No read-back fallback when a target has no accessibility target | `lib/engine.js` returns `unreachable`/`uia_tree_empty`; no pixel diff | **补** | P2 | WPM |
| G-12 | desktop | UAC / secure desktop / lock screen / RDP have no `needs_human` | No detection path anywhere in `src/engine/` | 补 | P2 | WPM |
| G-13 | desktop | No Web surface → no remote hand-operation | No `webServer.register` in `WPM/lib/index.js` | 不补（YAGNI） | — | — |
| G-14 | cross | A page click and a takeover click cannot see each other | Neither repo has a lease/lock; only local serial chains | 补 | P3 | both |
| G-15 | cross | Hand-operation records use two different shapes | WPM has `lib/audit.js:1-29`; BCD has none | **补** | P0 | BCD (field contract) |
| G-16 | cross | Pick/reference contracts differ (`picks/*.json` vs `wpm_preview`) | `BCD/src/worker/pick-contract.ts` vs `WPM/src/engine/worker.ps1:409` | 半补（文档） | P3 | both docs |
| G-17 | browser | CAPTCHA is a text regex only; no trajectory ("humanize") input | `BCD/src/worker/cdp-cast-worker.ts:76` | 半补（轨迹 opt-in） | P1 | BCD |
| G-18 | cross | No session lifecycle in the observation window/HUD → breathing flicker | `BCD/src/client/index.ts:675` `ACTIVE_WINDOW_MS = 3000`, `:706` `dsh-ego-breathe` | **补** | P1 | BCD |
| G-19 | cross | browser→desktop support channel does not exist | `WPM/package.json` `bin: {"wpm-mcp": "lib/mcp-server.mjs"}` exists; no caller in BCD | **补** | P2 | BCD |
| G-20 | cross | desktop→browser reverse support has no entry point | `BCD/package.json` has no MCP entry | 补（P2 末尾） | P2 | BCD |
| G-21 | browser | Panel takeover has no lease and no `handoff_active` pause | Only `src/cast/run-queue.ts` seriality; no lease module | **补** | P1 | BCD |

Counts: 21 rows — **16 补**, **3 半补** (G-03, G-16, G-17), **2 不补** (G-05 documented
non-goal, G-13 YAGNI).

The matrix's own tally is **11 coverage-gap rows** (20 parity). Seven of the eleven carry a register
ID: `zoom` (G-08), `list_monitors` (G-09), `find_elements` (G-10), and the four out-of-scope tools
`run_command`, `list_processes`, `kill_process`, `playwright_env` (see the matrix's 不补 list). The
remaining four — `cursor_position`, `element_action`'s missing UIA patterns, `double_click`, and
`window_action`'s destructive verbs — are **matrix-only, unregistered**: they are outside this plan's
scope, and minting G-22..G-25 without a scheduled slice would be a register that lies about being
actionable.


## Roadmap (P0 … P3)

Each item names the landing file and the assertion that fails when the change is reverted. Items
marked *out of repo* stay documented and unimplemented in this plan.

### P0 — cheap reads and one audit trail (slice S3)

| Item | Landing | Acceptance assertion | In repo |
| --- | --- | --- | --- |
| G-08 region crop | `WPM/src/schema/tools.json` (`wpm_screenshot.region` + `maxEdge`), `WPM/src/engine/worker.ps1`, `lib/engine.js` | Mixed-DPI capture with `region` → longest edge ≤ `maxEdge`; `regionApplied` equals the measured rect; **not passing** `region` changes nothing (regression case) | yes |
| G-09 monitors | `WPM/src/schema/tools.json` (`wpm_monitors`), `WPM/src/engine/win.ps1` (reuse), `lib/engine.js`, policy closed set | Field-by-field equality with `win.ps1`'s enumeration on this host | yes |
| G-01 + G-15 audit | `BCD/src/cast/panel-audit.ts` (new, pure), called from `src/cast-server.ts` and `src/cast/panel-actions.ts` | One JSONL line per panel click/scroll/type/tab; payload length only; a write failure degrades to `audit:"unlogged"` without failing the action; path is `~/.dsh/cache/dsh-browser-cdp/panel-audit.log`, never WPM's file | yes |
| G-04 captcha signal | `BCD/src/worker/human-check.ts` (new, probe), `bcdp_page_info.needsHuman` | `kind` covers the seven challenge families; a clean page yields `detected:false`; the agent is **not** paused | yes |

### P1 — hand-off that a person can see and interrupt (slice S4)

| Item | Landing | Acceptance assertion | In repo |
| --- | --- | --- | --- |
| G-21 browser lease | `BCD/src/cast/handoff-lease.ts` (new), panel buttons, tool entry | Takeover → the next `bcdp_click` returns `handoff_active` in < 50 ms (no queueing); release and TTL both return ownership | yes |
| G-02 owner visibility | `BCD` tool results: `owner` + `lastHumanAt` (additive) | Old field set unchanged (snapshot diff); `owner` flips after a panel human action | yes |
| G-18 lifecycle | `BCD/src/client/index.ts` four-phase state machine replacing `ACTIVE_WINDOW_MS` | Class changes ≤ 1 per frame; `arming`/`done` play once per session; a 3 s gap no longer flips the badge | yes |
| G-17 humanize opt-in | `BCD/src/cast/trajectory.ts` (new), default off | Default off ⇒ payload byte-identical to today; on ⇒ requires L1 approval and records "not promised to pass" in the doc | yes |
| G-06 resident HUD | `WPM/src/engine/hud.ps1` (hand-operation phase), `WPM/src/engine/takeover.ps1` | `GetForegroundWindow` unchanged while idle; abort chord releases immediately | yes |
| G-07 session lease | `WPM/src/schema/tools.json` (`wpm_handoff`), `WPM/src/engine/worker.ps1` | `ttlMs=1000` → after 1.2 s `status.owner === "none"`, with an auto-release audit line | yes |

### P2 — bounded support between the two layers (slice S5)

| Item | Landing | Acceptance assertion | In repo |
| --- | --- | --- | --- |
| G-19 support request | `BCD/src/support/desktop-support.ts` | Allow-listed subset only; `wpm-mcp` absent ⇒ `support_unavailable`; a request never exceeds the caller's own policy ceiling | yes |
| G-10 cross-window find | `WPM/src/schema/tools.json` (`wpm_snapshot` without `hwnd`), `lib/engine.js` | Results carry `hwnd`; an unbounded search is refused with a code rather than scanning the desktop silently | yes |
| G-11 pixel read-back | `WPM/lib/pixel-effect.mjs` | No-change / change / noise → three distinct verdicts, plus "undecidable" | yes |
| G-12 needs_human | `WPM/lib/proof-window.mjs` | Secure desktop / lock screen → `needs_human`, no action attempted | yes |
| G-20 reverse MCP entry | `BCD` read-only MCP stdio entry | `tools/list` contains read-only tools only | yes |

### P3 — contracts and deliberate non-goals (slice S5/S6)

| Item | Landing | Acceptance assertion | In repo |
| --- | --- | --- | --- |
| G-14 cross-layer conflict | both: `cross_layer_conflict` code, timestamp comparison | Concurrent triggers return the code and `effect !== applied` | yes |
| G-03 pick half-fill | `BCD` docs: the pick result references a schema, no new channel | Doc names the shape; no code | yes |
| G-16 pick/reference parity | both docs: field-by-field table | Both docs list the same fields | yes |
| G-05 / G-13 non-goals | this file + both READMEs | Stated as non-goals with reasons; no code | no (docs) |

**Matrix-only items, not scheduled** (recorded so they are not lost, and not dressed up as pending
work): cursor position read (G-10-adjacent, one `GetCursorPos`), UIA pattern verbs beyond
Invoke/Value/Scroll/SetFocus, system double-click synthesis, and destructive `window_action` verbs
(`close`/`hide`). Each would need its own issue and its own policy decision.
