# The handoff contract

> Applies to `dsh-windows-parallel-mcp` (desktop) and `dsh-browser-cdp` (browser panel). Written in
> 0.34.0, when the two sides started sharing one vocabulary for "who is driving right now".

A handoff is the answer to one question: **is a person at this desktop (or this browser) right now,
and is their claim on it still valid?** Everything in this document exists so that the answer is
written down once, in a place both halves read, instead of being inferred by each caller.

## 1. The lease

The lease is a small record with an owner and an expiry. It is the only thing that decides whether the
agent may touch the desktop.

| Field | Meaning |
| --- | --- |
| `owner` | `none` \| `agent` \| `human`. Only `human` blocks the agent. |
| `since` | When the CURRENT owner took over (ms since the Unix epoch). A duplicate `hold` moves this. |
| `expiresAt` | When a `human` lease stops being valid. `0` when the owner is not `human`. |
| `lastHumanAt` | Last time a person claimed the desktop. Survives releases, so "a human was here" is never lost. |
| `lastAgentAt` | Last time the lease went back to the agent. |
| `autoReleased` | Reported on the READ that expired a lease. The transition is never silent. |

Two rules make the record trustworthy:

* **TTL is enforced on read, not by a timer.** There is no resident process to fire a timer, and a
  timer that silently misses is worse than no timer. Any read that finds an expired `human` lease
  flips it to `agent`, sets `lastAgentAt`, and flags `autoReleased`.
* **The TTL is clamped on write**, `[1000, 3600000]` ms, in one function, so the contract, the engine
  and the docs cannot disagree about the bounds.

Where it lives:

| Side | File | Written by |
| --- | --- | --- |
| desktop | `%LOCALAPPDATA%\wpm\handoff.json` | `src/engine/handoff.ps1` (temp-then-rename) |
| browser | in-process store owned by `src/cast/handoff-lease.ts` | the panel route / the tool gate |

## 2. The phase vocabulary

The desktop HUD and the browser panel band both describe the same five phases. The three original
phases keep their meaning; `handoff` and `settle` complete the story.

| Phase | Colour | Who is driving | Every result says |
| --- | --- | --- | --- |
| `arming` | amber | nobody yet — the borrow is cancellable | nothing is held |
| `active` | red | the agent, borrowing pointer/focus | elapsed time, injected characters |
| `settle` | violet | releasing — held resources are being handed back | nothing is left to interrupt |
| `handoff` | blue | **the person** | the lease is theirs; the chord hands it back |
| `done` | green | nobody | returned |

The vocabulary is declared once (`$script:WpmHudPhases` in `hud.ps1`, exposed by
`Get-WpmHudPhaseVocabulary`) and the banner words (`stateThinking`, `stateActing`, `stateHandoff`,
`stateSettle`, …) use the same names. A phase that exists in one place and not the other is a bug the
gates look for.

## 3. What a blocked call looks like

* **Desktop.** `wpm_handoff` is the person's action: `hold` \| `release` \| `status`. The lease is
  recorded and stamped on every result; acting calls are **not refused** by this plugin in 0.34.0 —
  refusing is the host's decision, made from the `owner` it is given. The resident HUD is what tells
  the person they hold it, and its chord releases.
* **Browser (CDP).** The panel takes the lease; the next page-changing tool call returns
  `handoff_active` **immediately** — it does not queue behind the person, and it carries
  `retry: "never"`, because the person decides when the page is free.
* **Browser (CLI channels).** `tabbit-cli` / `ego-cli` cannot take input from the panel and cannot be
  gated. There the lease is **advisory only**: the call proceeds and carries a `handoffNote` that
  names the channel and says the action was not blocked.

## 4. Ownership on every result

Every tool result carries the lease as read at the moment of the call:

| Field | Meaning |
| --- | --- |
| `owner` | who held the desktop/page when this call ran |
| `lastHumanAt` | last time a person held it |
| `lastAgentAt` | last time the agent held it |
| `handoffNote` | present only on an advisory (CLI) channel: what was not blocked |

The fields are **additive**: older keys keep their shape, and a caller that ignores them sees 0.33.0
behaviour exactly.

## 5. The audit trail

A handoff is a permission event, so it is written down on both sides, in files that do not overlap:

| Side | File | One line per |
| --- | --- | --- |
| desktop | `%LOCALAPPDATA%\wpm\audit.log` | engine action, with its level and door |
| browser | `~/.dsh/cache/dsh-browser-cdp/panel-audit.log` | panel action (`click`/`scroll`/`type`/`tab`/`navigate`/…) |

The panel line carries: `ts`, `actor`, `tool`, `action`, `level`, `door`, `effect`, `target` (truncated
to 120 characters), `reason`, `payloadLen`. A write failure degrades the RESPONSE, never the action:
the call still happens and its result carries `audit: "unlogged"`, because a refused click is a worse
outcome than a missing line.

## 6. What this document deliberately does not promise

* It does not promise the lease is a security boundary. It stops a cooperative agent; it does not stop
  a process that ignores the file.
* It does not promise sub-millisecond accuracy of `since`/`expiresAt` — the clock is the wall clock.
* It does not promise the HUD chord is always registered. On a desktop where every candidate chord is
  taken, the surface says "use the button" instead of showing a key nobody can press.

## 7. The point-inspection parity table (G-16)

The browser half answers the same question this side answers with `wpm_preview` — *what is at this
point?* — and the two refuse to describe it with different words. Every field of the browser's pick
result has a named counterpart here; a row with no counterpart says so, with the reason. The browser
side's own copy of this table lives in `BCD/docs/pick-contract.md`, and a doc test in that repository
compares both halves against its code (`PICK_RESULT_FIELDS`), so a divergence is red rather than
noticed later.

| Desktop side (`wpm_preview`) | Browser side (pick result) | Note |
| --- | --- | --- |
| `automationId` (when the app provides one) | `backendNodeId` | identity: the automation tree offers an id only when the app does — otherwise this side falls back to `name`; the DOM always mints a numeric one |
| `controlType` | `role` | same question, different vocabulary (UIA control type vs ARIA role) |
| `name` | `name` | the accessible name on both sides |
| `rect` (left/top/right/bottom) | `rect` (x/y/width/height) | this side reports edges, the browser side origin+size; both are pixels relative to their own space |
| `patterns` (focusable subset) | `keyboardFocusable` | this side answers with the UIA pattern set, the browser side with the boolean those patterns imply |
| *(none)* | `describe` | no counterpart: this side returns structured fields and lets the model phrase it |
| refusal code | `errorClass` | the browser side groups codes into five classes; this side keeps one flat vocabulary — the grouping is the difference, not the coverage |

What this table does NOT claim: that the two surfaces are interchangeable. One describes a DOM node,
the other an automation element with a pattern set; the table exists so a reader switching layers knows
which field to look at, not so a caller can translate one into the other.
