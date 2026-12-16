# Held-input contract: press and hold across calls (BDD)

> Behaviour spec for `wpm_mouse` (`direction: down|up`) and the one-gesture `wpm_drag`.
> Scope is the shipped 0.25.0 held-input path, re-checked against source on 2026-12-16.
> contentVersion: 0.36.0 · contentUpdated: 2026-12-16.
> This document answers **what the behaviour is**; its executable half is
> [test/held-input.mjs](../test/held-input.mjs) (39 assertions, TDD). The generated
> `bdd/src/engine/mouse-inject.feature` is an anchor mirror only — a hand-written `.feature`
> under `bdd/` would fail `test/bdd-anchors.mjs` as an orphan, so behaviour scenarios live here.
>
> Chinese edition: [held-input-contract.zh.md](held-input-contract.zh.md).

## Why this document exists

The "press and hold, then release" path had no dedicated regression suite. The foreground-refusal
branch lives in `test/engine-coverage-test.ps1`, the host gate in `test/plugin-test.mjs`, and the
BDD mirror states only two 【现状】 anchor scenarios. A reader could not answer "what exactly did we
promise about a held button" without reading four source files. These scenarios are that answer.

## The twelve scenarios

### HS-1 — `down` presses and holds

```gherkin
Scenario: press and hold a button at the cursor's current point
  Given the owner has passed all four gates
    (mouseInjectAllowed, policy='full', takeoverAllowed, the one-time system-input approval)
    and the target window is the foreground
  When the agent calls wpm_mouse with direction='down', mouseButton, x, y, takeover:true
  Then the cursor is placed at (x,y) by SetCursorPos only (never a synthetic move)
    and exactly one MOUSEEVENTF_*DOWN is sent with dx=0/dy=0
    and the button stays held at the OS level after the call returns
    and the cursor is restored to where it was
    and effect='reported-by-send' (a dispatch, not an application-level confirmation)
```

### HS-2 — `up` releases

```gherkin
Scenario: a later call releases the held button
  Given HS-1 ran and the target is still the foreground
  When the agent calls wpm_mouse with direction='up' and the same button
  Then exactly one MOUSEEVENTF_*UP is sent and the OS-level hold ends
  Then the result still reports 'reported-by-send', not 'the application accepted it'
```

### HS-3 — `drag` is the one-gesture alternative

```gherkin
Scenario: press, move and release in one action
  Given the agent needs a selection / scrollbar thumb / title-bar drag
  When the agent calls wpm_drag
  Then a classic child window is offered the whole gesture as window messages (L4, no foreground change)
    and a doorless target takes the L1 path: cursor to start, button held,
      bounded-abort segments, release, cursor restored
    and the result reports door, level and segments so a half-drag is visible, not inferred
```

### HS-4 — three gates, no silent downgrade

```gherkin
Scenario: any missing gate refuses the hold outright
  Given mouseInjectAllowed is off OR policy != 'full' OR takeover != true
  When the agent calls wpm_mouse
  Then refusal='mouse_inject_unavailable' naming which condition failed
    and NO input event is synthesised
    and the call is NOT served by a message-door click (no silent substitution)
```

### HS-5 — the foreground assertion at send time

```gherkin
Scenario: a hold refuses when the target is not in front
  Given the foreground root is not the target hwnd at the moment of sending
  When the agent calls wpm_mouse (down OR up)
  Then the injector answers ok=false, sent=0, and a reason naming the foreground
    and no event is sent to whatever IS in front
  # Trade-off, not a mouse-only bug: keyboard injection repeats the same assertion
  # (engine.ps1:1170-1175) and documents "up must be sendable on its own or a failed
  # sequence leaves a key stuck" (input-inject.ps1:283). Both injectors keep the hold
  # rather than press into a window the owner did not choose. See "Known trade-offs".
```

### HS-6 — subagent fence

```gherkin
Scenario: a subagent session cannot take the loud path
  Given the current session is a subagent
  When the agent calls wpm_mouse (or key with injection)
  Then the call is refused outright, independent of the other gates
```

### HS-7 — no held-button registry (contrast with host CUA)

```gherkin
Scenario: nothing remembers a held button for the agent
  Given any point in the conversation
  Then wpm keeps no cross-call held-button table and writes no held-state file
    and no turn-end reminder or auto-release is issued
    and the agent must pair down/up itself and read each result
  # Host CUA (deepseek-ai/deepseek-harness, experimental cua-windows/cua-mcp) lists
  # still-held inputs in a system-reminder; rc.2 fixed "release held system mouse on
  # toggleMouse up". wpm's equivalent is the explicit two-half contract, not a tracker.
```

### HS-8 — direction normalisation

```gherkin
Scenario: a non-'up' direction is a 'down'
  Given the agent passes direction='up' | 'down' | anything else | omits it
  When the host projects the call to the worker
  Then only the literal 'up' projects as 'up'; every other value projects as 'down'
  # lib/index.js:926 -- there is no implicit 'click' half hiding in the enum.
```

## Keyboard and drag scenarios (KS-1..KS-4)

### KS-1 — `wpm_key` holds a key across calls

```gherkin
Scenario: a key is pressed and released in two calls
  Given all L1 gates pass (takeover:true, takeoverAllowed, keyInjectAllowed,
    the one-time system-input approval) and the target is the foreground window
  When the agent calls wpm_key with direction='down'
  Then Send-WpmVkPress sends exactly one key-down event (flags 0) for the named VK
    and the key remains held at the OS level after the call returns
  When a later call sends wpm_key with direction='up' and the same key
  Then the key-up event uses KEYEVENTF_KEYUP (0x0002), ending the hold
    and both results report effect='reported-by-send' (a dispatch, not application confirmation)
    and no held-key registry is kept between calls
```

### KS-2 — `up` is sendable on its own

```gherkin
Scenario: release a key that an earlier call may have held
  Given a prior down may have failed mid-sequence or the hold spans another action
  When the agent sends wpm_key direction='up' by itself
  Then the up half is sent as its own event without the matching down in the same call
    and the injector states the principle: up must be sendable on its own or a failed sequence leaves a key stuck
```

### KS-3 — `wpm_drag` has two paths

```gherkin
Scenario: the message door first, with the L1 fallback named explicitly
  Given the drag start point sits inside a classic child window of the target
  When the agent calls wpm_drag
  Then DOWN/MOVE/UP are posted to that child (door=message, L4, zero foreground change)
    and dragSegments=1 with effect='reported-by-send'
  Given the start point has no message door
  Then the engine refuses with unreachable and names the takeover:true / real-cursor L1 alternative
    instead of silently half-dragging
  And the schema's L1 contract is: cursor to start, button held, bounded abort-checked segments, release,
    cursor always restored, and door/level/segments reported so a half-drag is visible
```

### KS-4 — send-time foreground assertion and no wrong-window keystrokes

```gherkin
Scenario: a wrong foreground never receives a held key
  Given the target was foreground at decision time
  When the desktop changes before the held key is sent
  Then the engine re-runs Test-WpmTargetForeground immediately before the key branch
    and refuses keyinject_unavailable naming the current foreground
    and no key event is delivered to whatever window is actually in front
  And both held injection shapes (key and mouse) keep the send-time foreground gate
  And drag's L1 fallback is gated by takeover/approval like every other L1 path, never silently downgraded
```

## Known trade-offs (checked, not left as TBD)

| Observation | Evidence | Verdict |
| --- | --- | --- |
| A `down` followed by a foreground change leaves the button held, because `up` gets the same send-time check | `mouse-inject.ps1:111` (both halves); `engine.ps1:1170-1175` (keyboard parity) | **Trade-off, not a mouse-only bug.** The product refuses to deliver a press into the wrong window; the agent must pair halves and read results. Revisit only with a real held-state tracker + release-on-abort design. |
| wpm has no held-input reminder / auto-release, unlike host CUA's `system-reminder` | no held table in `src/` or `lib/`; `mouse-inject.ps1` writes no file | **Not filled by design.** wpm's MCP surface is a single stdio tool with explicit halves; adding a tracker would be a separate feature, not a bug fix. |
| `action=drag` covers the common one-gesture hold, so most agents never need the two-call form | `tools.json` `wpm_drag` description | **Parity with host** — the two-call form exists for holds that must span another action. |

## BDD ↔ TDD coverage map

| Scenario | Assertion(s) in `test/held-input.mjs` |
| --- | --- |
| HS-1, HS-2 | direction enum exactly `down\|up`; the hold promise in the direction description; six `MOUSEEVENTF_*` halves; `dx=0/dy=0`; one flag per send |
| HS-3 | `wpm_drag` press/move/release description; key parity |
| HS-4 | host three-gate expression; engine `takeoverRequested` refusal; no message-door substitute |
| HS-5 | foreground asserted before `SendButton`; wrong foreground → `ok=false,sent=0`; send-time assertion present |
| HS-6 | `subagent` in the action description |
| HS-7 | injector writes no held-state file |
| HS-8 | `args.direction === 'up' ? 'up' : 'down'` |
| KS-1 | key direction enum `press\|down\|up`; the direction description promises hold across calls; `Send-WpmVkPress` sends a key-down event; no held-key registry |
| KS-2 | input-inject documents the stuck-key principle; the standalone `up` branch uses `KEYEVENTF_KEYUP` |
| KS-3 | drag schema promises message door + bounded segments + restore + segments report; engine `MessageDrag` / `dragSegments=1`; doorless refusal names the L1 takeover alternative |
| KS-4 | engine re-runs `Test-WpmTargetForeground` before `Send-WpmVkPress` and refuses `keyinject_unavailable`; mouse injector asserts foreground before `SendButton`; key schema requires foreground |

Run the executable half with `node test/held-input.mjs` (part of `npm run test:tdd`).
