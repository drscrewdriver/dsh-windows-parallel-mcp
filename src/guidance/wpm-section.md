@@part head
`wpm` drives ONE window on Windows, cheapest door first. Calls queue; one audit row each, reporting the `level` it cost.
@@part ladder
Disturbance ladder, loudest first. Every action declares a `worstLevel` (the loudest fallback it may
take):
- L1 system input: real cursor movement, key/mouse injection. Explicit request only, gated by
  `takeoverAllowed` / `keyInjectAllowed`, one-time approval, denied in subagents.
- L2 foreground focus: one self-reversing flash; the window goes back to the background after it.
- L3 background restore: window operations (minimize/restore/move/resize/topmost) without focus.
- L4 silent: reads, message-door writes, background scroll/hover, clipboard.
`policy` is ONE ceiling checked against `worstLevel`, so a `policy_denied` means pick a quieter door --
retrying the same call cannot succeed.
@@part body
Targets: `hwnd` (action=windows). Coordinates: screen pixels or `shotId` image pixels (`space:image`).
Effects: `readback-verified` only when the control's own value matched; `reported-by-send` is weak. A click proves dispatch -- read its value. Clipboard reads give lengths, not contents. Elevated writes need `elevationHelper` on and consented; reads don't. Refused gates never degrade silently.
Failures carry code/reason/next step. `action=reference` has all 34 codes and branches. Schema: 21 actions/tiers; `wpm-desktop`: coordinates, cheapest door, verification.
@@part cua
Call `cua.getCapabilities()` first. CUA handles discovery, general UIA, writes and patterns wpm lacks. Use wpm for known hwnd: cheaper door, explicit level, read-back or handoff. Never write twice. Missing CUA capabilities: use wpm's gates.
@@part self
No host computer-use tools are present in this session: `wpm` is the whole desktop surface here, so
observations come from it too (action=snapshot, action=screenshot).
