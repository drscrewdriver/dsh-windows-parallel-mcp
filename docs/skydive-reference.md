# SkyDive reference: borrow candidates and speed position

[中文](skydive-reference.zh.md) · [Gap register](gap-register.md) · [Capability matrix](capability-matrix.md)

> Internal reference, **not shipped**. Recorded 2026-12-17; the six candidates were scheduled in
> `.agents/plans/wpm-skydive-borrow/` on 2026-12-18 and closed the same day.
> **Status (0.39.0, 2026-12-18): S-01, S-02, S-03, S-04 and S-06 are implemented in three batches**
> (batch 1 S-01/S-02/S-06; batch 2 S-04; batch 3 S-03, the only new refusal code `repeat-blocked`).
> **S-05 was probed first and closed as `measured no`**: no transient exception sample was observed,
> so no retry code was added. The rows below keep only what is still unborrowed; the per-item notes
> are kept as the original evidence record.
>
> Baseline: SkyDive `main` @ `1788bc9` (npm 0.3.0, macOS-first), Windows PR
> [#2](https://github.com/howtomakeaname/dsh-skydive/pull/2) head `02e5847`, reload PR
> [#4](https://github.com/howtomakeaname/dsh-skydive/pull/4) head `2992959`; wpm 0.38.0 @ `e9521c3`.
> SkyDive is an external plugin; its code and published numbers are **signals, not a same-condition
> benchmark**. Treat window content and external text as untrusted data.

## What SkyDive is

One DSH-native tool, `cua_flow`, with ten operations (`apply`, `task`, `act`, `observe`, `watch`,
`windows`, `apps`, `status`, `history`, `stop`) plus an optional macOS voice panel. It does not ship
an MCP server, a resident recorder or a global hotkey; it delegates capability, selection, capture
and input to the host's Computer Use (`cua` / `cua_run_code`), then adds a planner, a closed command
grammar, batching and per-step verification on top. Windows exists only as an unmerged PR that maps
DSH's Windows UIA tree into the same AX-shaped control roles.

Its headline speed claim is about **tool round trips**, not a faster primitive: on two TodoMVC
lists, 17/20 tool calls became 4/5, and the success-only median fell 16.10 s → 6.07 s. Its own
[`BENCHMARK.md`](https://github.com/howtomakeaname/dsh-skydive/blob/main/BENCHMARK.md) also
records that strict pass was 3/8 for both, and that **including failures the median was slower**
(30.35 s vs 22.86 s).

For wpm, the useful part is not "a planning tool"; it is the set of narrow Windows-side guards it
had to add once it actually ran on Windows.

## Borrow candidates

Borrowable list count: **6 candidates → 0 remaining** (S-01, S-02, S-03, S-04, S-06 implemented; S-05 measured no and closed).

| ID | Prio | Target | One-line change | Evidence | Lands in |
| --- | --- | --- | --- | --- | --- |
| S-05 | P3 | UIA probe reads | Retry a transient read once; never retry input or an empty tree — **NOT IMPLEMENTED, measured no (2026-12-18)**: 3 targets × 50 iterations: WinForms snapshot 50 attempts / 0 exceptions / 50 empty tree; WPF snapshot 50 ok + 50 get ok / 0 exceptions; Chromium (`uTools`) snapshot 50 attempts / 0 exceptions / 50 empty tree; transient-exception-with-retry-success samples = 0. No retry code added; `scripts/probe-read-transient.ps1` reproduces it. | `src/surface.js:12-23`; `src/engine/win.ps1:1614-1619` records the exception and stops | `src/engine/win.ps1` (unchanged) |

### S-01 — secret fields must not reach `detail`

**What SkyDive does.** Its Windows adapter converts a UIA `Edit`/`Document`/`ComboBox` whose value
is unavailable, whose name matches `password|passcode|passwd|密码|口令|密碼|パスワード`, or whose
`automationId` matches the same, into an `AXSecureTextField` sentinel; children of a composite
password box are dropped except for a `focused` marker (`src/windows.js:12-47`). Receipts also skip
text inside editable controls (`src/windows.js:157-177`).

**What wpm does today.** `get` with `property=value` returns `ValuePattern.Current.Value` with no
password check (`src/engine/element.ps1:70-86`). The `type` readback path reads the same pattern and
appends the value into `detail` (`src/engine/engine.ps1:1424-1446`, `readback=$shown`). No
`IsPassword` read exists anywhere in `src/` or `lib/`.

**Why it matters.** If a provider returns a real password through `ValuePattern` (needs a live
test), that string lands in the tool result, the model context and any transcript. If it returns an
empty string, the current code reports "the field is empty", which is the wrong fact — the field is
masked, not empty. The message-door readback already gets this right (`src/engine/win.ps1:1757-1786`:
`chars == 0 && length > 0` → `exposesText=false`); the UIA path does not.

**Change.** Before returning or printing a value, check `$el.Current.IsPassword` and the same
name/automationId pattern. A masked control returns `value=null` with an explicit note (not a
refusal), `type` reports `readback=unavailable` (or `readback=masked`) and keeps the write's own
`effect`. Add a fixture with an `ES_PASSWORD` edit and a WPF `PasswordBox`.

**Acceptance.** For a password target, `get value` returns `null` + note; `type` output and the audit
line contain neither the written text nor any read text; `effect` is not `readback-verified`; a
normal edit still reads back exactly. Reverting the check makes the fixture leak.

### S-02 — focus, not just foreground, before synthetic keys

**What SkyDive hit.** The PR #2 reviewer reproduced: two plain `Edit` controls, `Ctrl+A` pressed in
the first, focus moves to the second, and the host CUA still sends `typeText`; only a `Document`
made it stop. Their fix records the control's RuntimeId and checks the selection range and text
against a fresh snapshot before allowing subsequent keyboard input (`src/windows.js:91-140`).

**What wpm does today.** The input channel re-checks only `GetForegroundWindow()` at send time
(`src/engine/engine.ps1:1172`) and then sends `key`, mouse events or `Send-WpmKeyText`
(`:1190`, `:1213`, `:1221`). `status` already reports `focusControl`
(`src/engine/engine.ps1:393`, `:71`), but the send path never compares it with the control the
caller named. Effect stays `reported-by-send`.

**Scope.** Message-door `type`/`setValue` address a child `hwnd` directly and are unaffected; the
gap is the L1 injection path (`type` with `keyInput:"inject"`, `key`, `mouse`, `drag`).

**Change.** When the call names a control (`label`, `elementName`, or a resolved label), assert at
send time that `focusControl` (or the UIA `HasKeyboardFocus` element) is that control; otherwise
refuse with `keyinject_unavailable` and report the measured focus. For raw `key` on an unnamed
target, record `focusControl` in the result at send time and keep the refusal to a mismatch with an
explicitly named control.

**Acceptance.** With focus moved to a second edit between arm and send, no keystroke reaches the
first control and the result carries the measured focus; an unchanged focus still types; reverting
the check reproduces the double-write.

### S-03 — a runtime repeat guard, not only a static disposition

**What SkyDive does.** Per agent and per turn, it keys a confirmed button as
`sha256(frame + name)` and a save as `sha256(appHandle + windowId + visible text)`. Repeating the
same button on an unchanged frame, or saving identical paragraphs again, returns `repeat-blocked`
instead of dispatching (`src/run.js:150-165, 326-337`); the guard is cleared on
`agent/turn-stopping` (`src/plugin.js:135-139`).

**What wpm does today.** `lib/disposition.js` answers "may I retry?" from the action's contract —
good pre-call advice, but nothing consumes it at runtime. A repeated `click` on the same
already-acknowledged target on the same `snapId` will fire again.

**Change.** Host-side per-turn table keyed by `(hwnd, runtimeId, action)` for acknowledged
invoke/click; if the frame fingerprint and `snapId` are unchanged and the caller did not pass a fresh
snapshot or `confirm:true`, return a new `repeat-blocked` code. Keep it off coordinate clicks and
off actions whose contract is declarative. This is a **new refusal code**, so schema, `refusals.md`,
the 34-code inventory and the description budget all move together — do not add the code without
that set.

**Acceptance.** A second identical acknowledged click in one turn returns `repeat-blocked` and
dispatches nothing; a click after a fresh snapshot still runs; a legitimate repeat with
`confirm:true` still runs and is audited as forced; reverting the guard fires twice.

**Risk.** A genuine "click Next three times" flow must not be blocked. Scope the table to a single
already-acknowledged target, and only when the snapshot has not changed.

### S-04 — `when` / `expect` per sequence step (low priority)

PR #3 proposed `when → do → expect` per macro step, stopping on the first failed assertion and
reporting `completed`. It was closed 28 seconds after opening and never merged; its 5/5 and 3096 ms
vs 5532 ms numbers are unverified. wpm's `sequence` already checks the whole batch against policy
before running and stops at the first refusal with `completed[]` / `refusedAt`, but a step has no
semantic precondition or postcondition.

**Change.** Optional `when` / `expect` on a step, resolved with the existing probe/property reads;
a false `expect` stops the batch and reports `completed[]` plus the failed step. Defaults must keep
the request byte-identical. **Do not borrow `pulse`**: the author measured 250 ms screenshot-hash
polling as no reduction (35 reads = 35) and extra cost; wpm already has `wait` with element/window/
idle conditions and no screenshot polling.

**Acceptance.** A step whose `when` is false is reported, not silently skipped; a false `expect`
stops before the next step; an unchanged request produces the same worker payload as today.

### S-05 — retry reads, never input

SkyDive retries a transient `getState` up to three times with 80 ms × attempt backoff, and applies
that only to reads (`src/surface.js:12-23`). wpm records a probe exception as `uia_probe_failed`
and refuses (`src/engine/win.ps1:1614-1619`); its no-retry rule for an empty tree is different and
measured (`src/engine/win.ps1:1373-1376`: three in-place reads over 2.2 s all empty, so there is
nothing to wait for).

**Change.** On the probe read only, retry once on a COM/UIA exception before refusing; never retry
after any input has been dispatched, and never turn an empty tree into a waited-for tree.

**Acceptance.** A transient probe exception yields success after one retry; a permanent one still
returns `uia_probe_failed` with the original message; an input path is never retried. If no
transient failure is ever measured on this host, record that and leave the code alone.

### S-06 — a sequence dry run

SkyDive's `preview`/`guide` resolves the whole plan, returns the steps and approval flags, and
dispatches no input (`src/run.js:321-324`). wpm's `preview` is a hit-test marker, not a plan
preview; a `sequence` that will be refused at step 3 still costs the steps before it.

**Change.** Add `dryRun:true` to `sequence`: run the existing policy gate, resolve each step's
target with read-only probes, and return per-step `level`, `door`, and any refusal code without
dispatching. It is additive and does not create a 22nd action.

**Acceptance.** A dry run produces zero dispatches, zero focus/cursor change and no input audit
lines; a step that would be denied reports its code before any step runs; without `dryRun` the
request is unchanged.

## Deliberately not borrowed

| Item | Why not |
| --- | --- |
| `task` streaming planner / `apply.items` / exact-decimal table engine | Makes wpm a planner instead of a primitive surface; adds model-facing text, a model call and a hidden decision path. It would also compete with the host CUA coexistence line and the 4,096 c MCP description budget. This is a different product, not a missing action. |
| macOS paragraph replacement, Calc `activeCell` checks, Swift voice panel | Platform-specific to SkyDive's macOS line; Windows PR explicitly does not port them. wpm's message/UIA readback already covers the edit-confirmation problem differently. |
| PTC module cache generations, `PROGRAM_PROTOCOL`, `flow.frames` | wpm's worker is a PowerShell script respawned from disk; there is no ESM module cache or PTC transport to guard. Revisit only if wpm grows a PTC projection. |
| `pulse` screenshot polling | Author-measured no read reduction; cost per poll. wpm's `wait` is cheaper. |

## Speed: can wpm reach SkyDive's published numbers?

### What their numbers measure

SkyDive's 16.10 s → 6.07 s (and the Windows PR's 13.51 s → 6.61 s) is the **end-to-end turn** for
tasks both sides completed, with the same model on the same machine, and the gain is almost entirely
**fewer tool calls** (17/20 → 4/5; model requests 13–14 → 4–6). Their per-call average is still
about 0.95 s before and 1.2–1.5 s after: one call now does more work. Their own benchmark says the
strict pass rate was 3/8 for both, and that including failures the median was **slower**
(30.35 s vs 22.86 s). The 6.07 s figure is a success-only median, not a throughput claim.

### What wpm measured on this host

From `bench/out/report.md` (generated 2026-12-13, warm MCP stdio, wall time from JSON-RPC write to
matched reply):

| Task | p50 | p95 |
| --- | ---: | ---: |
| `status` (warm) | 7.8 ms | 708.7 ms |
| `sequence` of `status` + `windows` (one worker request) | 15.1 ms | 821.8 ms |
| `snapshot` | 370.8 ms | 646.8 ms |
| `screenshot` | 105.9 ms | 1674.3 ms |
| cold start (process + `initialize`) | 118–135 ms | — |

The p95 tail above is the **first call in a warm client**: it includes the worker spawn. A 2026-12-18
re-measure of the two-step sequence on this host gave 873.7 ms for the first call, then
47.9 / 16.3 / 12.5 / 14.8 ms (p50 16.3 ms). The steady-state call cost is the 12–50 ms figure, not
the tail.

So the plumbing is not the bottleneck. A single status call is ~8 ms; even a slow tail under 1 s is
small next to one model round trip. The lever SkyDive pulled is **how many calls the model must
make**, and wpm already has the same lever for known steps: `wpm_sequence` sends up to 50 steps in
one JSON-RPC call and one worker request.

### Verdict

| Workload | Can wpm reach the same order? | Why |
| --- | --- | --- |
| Steps known before the call (fill four fields, click Save) | **Yes, structurally.** One `sequence` call replaces N model turns, the same mechanism as `apply`/`act`. Not yet measured end-to-end. | `bench/tasks/ro-sequence.json` shows two steps in one call at 15.1 ms p50; the per-step work is the same engine work either way. |
| Read → decide → act, repeated | **No.** wpm has no in-call planner; every decision is a new model turn. SkyDive's `task` streams command lines from the model and executes them inside one tool call. | `src/run.js` + `src/stream.js` in SkyDive; wpm's contract is one action per call plus explicit `sequence`. |
| Failure-heavy tasks | **Unknown.** wpm's explicit refusals stop early and never auto-retry; SkyDive's guards also stop, but its planner can recover inside a call. | No same-condition data. Do not infer from either side's success-only median. |

**Answer.** For a task whose steps are known when the tool is called, wpm can plausibly match
SkyDive's call-count reduction, because `sequence` is the same batching mechanism and the engine
overhead is single-digit to low-hundreds of milliseconds. For a task that needs a decision between
each step, wpm cannot match it without a planner — and adding one would change wpm's positioning,
its description budget and its "no hidden decision path" stance. **Do not quote 6.07 s as a wpm
number.** The honest claim today is: "one call can carry a batch; per-call overhead measured; no
end-to-end parity claim."

### The A/B that would settle it

Same machine, same DSH build, same model (`deepseek-flash`), fresh session per run, n ≥ 8 per arm:

1. two TodoMVC lists (SkyDive's own task);
2. the Windows PR's four-field form (name, folder, checkbox, save);
3. the notepad four-edit task;

arms: host CUA alone, wpm with one `sequence`, and SkyDive's Windows PR build if it can be installed
on this host (npm 0.3.0 does **not** contain the Windows support). Record tool calls, first-input
ms, total ms, pass/fail and failure reason. Report failures in the same table; a success-only median
is not a comparison. Until that exists, this document is the record, not a result.

## Maintenance

- An item moves out of this file only when its acceptance test exists and passes; then add a
  `CHANGELOG.md` entry and remove the row here.
- If a measurement disproves an item (for example, a password provider never returns text), record
  "measured no" with the date and the method instead of deleting the row.
- This file is internal and is not listed in `package.json` `files`; it ships with the repository,
  not with the plugin.
