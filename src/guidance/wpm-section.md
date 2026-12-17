@@part head
The `wpm` tool drives ONE window on this Windows desktop, cheapest door first. One call is one audit
row, requests are queued ahead of you, and every call reports the `level` it actually cost.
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
Targets: every action needs `hwnd` (take it from action=windows). Coordinates are screen pixels, or
image pixels when `space:image` with a `shotId`.
Effects: `effect=readback-verified` only when the control's own value was read back and matched;
`reported-by-send` is the weak claim. A click report proves the channel returned, not that the
application changed -- read the application's own value back. Clipboard reads report lengths, never
contents. An elevated window is write-refused unless `elevationHelper` is on and consented; reads
never need it. A refused gate never degrades silently.
Refusal codes: no_hwnd, paused, elevated_target, unreachable, uia_tree_empty, uia_probe_failed,
ambiguous_target, terminal_no_door, needs_facts, action_failed, stale_ref, restore_failed,
takeover_unavailable, keyinject_unavailable, takeover_aborted, stale_snapshot, stale_screenshot,
window_changed, window_obscured, hover_unavailable, window_unavailable, subagent_denied,
approval_denied, approval_unavailable, mouse_inject_unavailable, app_consent_denied,
app_launch_denied, policy_denied, user_active, invalid_argument, worker_wedged, engine_busy,
needs_human, cross_layer_conflict.
Load the `wpm-desktop` skill for the coordinate contract, the cheapest-door recipes and the
verification rule. The 21 actions and their per-action tier live in the tool schema and in the MCP
projection's action=reference.
@@part cua
Host computer use is enabled in this session: `cua.*` is the cheaper observation channel -- use it to
look, and use `wpm` for every write and for any effect you have to verify by reading the
application's own value back.
@@part self
No host computer-use tools are present in this session: `wpm` is the whole desktop surface here, so
observations come from it too (action=snapshot, action=screenshot).
