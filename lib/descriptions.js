// descriptions.js — the text the MODEL pays for on every turn.
//
// WHY THIS FILE EXISTS. The registered tool description and the 30 parameter descriptions ride in
// the tool list of EVERY request. Measured on this host (DSH 0.2.2-rc.5) before this change:
// description 3,203 + parameter descriptions 7,459 + schema JSON 1,805 = 12,467 chars ≈ 3,460 tokens
// per turn for one tool. After: 5,2xx chars ≈ 1,4xx tokens (the exact numbers are printed by
// scripts/check-description-budget.mjs, so this comment cannot drift into a lie).
//
// THE RULE THIS FILE FOLLOWS. A description earns its place only if a caller must know it BEFORE the
// call to make it correctly, or immediately AFTER it to branch on the result. Everything else was cut:
//
//   cut → rationale (why the message door is silent, which measurement forced which decision,
//          which version introduced what). Engineering history is not actionable for a caller.
//   cut → procedure (read the frame, bridge client coordinates through screenshot.screenRect,
//          verify by reading the application's own value back). It moved to the bundled
//          `wpm-desktop` skill, which is loaded on demand instead of paid for on every turn.
//   kept → which action takes which argument, the enum values, every numeric range, the refusal
//          code names, and the "reads report lengths, never contents" rule.
//
// THE RANGES ARE LOAD-BEARING, not decoration. The registered schema cannot carry
// `minimum`/`maximum` — the host's value-schema DSL has no such keyword (see host-tools.js) — so a
// bound that is missing from the description is a bound the model cannot know before the engine
// refuses the call as `invalid_argument`. Every range below is the number the engine enforces.
//
// The pre-trim text is preserved verbatim in docs/tool-description-full.txt: nothing was deleted
// from the record, only from the per-turn invoice.

/** The registered tool description. */
export const TOOL_DESCRIPTION =
  'Drive ONE named Windows window through 17 actions, cheapest level first. Four levels, loudest first: '
  + 'L1 system input (real cursor click/drag, key or mouse injection -- explicit request, gate and one-time '
  + 'approval; always denied inside a subagent), L2 foreground focus (one self-reversing flash), L3 background '
  + 'restore (window ops), L4 silent (reads, message-door writes, background scroll/hover, clipboard). '
  + 'One `policy` ceiling is checked against every action\'s worstLevel (the loudest it can fall back to); each call reports the `level` and '
  + 'door that actually ran. Every write is read back (effect=readback-verified only when the control\'s own '
  + 'value matches). One audit row per call; requests are queued ahead of you. A window above our integrity is '
  + 'write-refused unless the owner turns on `elevationHelper` and consents once; reads never need it. '
  + 'Refusal codes: no_hwnd, paused, elevated_target, unreachable, uia_tree_empty, uia_probe_failed, '
  + 'terminal_no_door, needs_facts, action_failed, restore_failed, takeover_unavailable, keyinject_unavailable, '
  + 'takeover_aborted, stale_snapshot, stale_screenshot, window_changed, window_obscured, hover_unavailable, '
  + 'window_unavailable, subagent_denied, approval_denied, approval_unavailable, mouse_inject_unavailable, '
  + 'app_consent_denied, app_launch_denied, policy_denied, user_active, invalid_argument, worker_wedged, '
  + 'engine_busy. Load the `wpm-desktop` skill for coordinates, recipes and each code\'s next step.';

/** Per-parameter descriptions, keyed by the parameter names in PARAMETERS. */
export const PARAM_DESCRIPTIONS = {
  action:
    'windows: drivable windows. status: focus/queue/restart facts. click: click at x,y. type: write text. '
    + 'focus: focus a named control. snapshot: numbered element table. screenshot: PNG + coordinate mapping. '
    + 'preview: element under a point, no click. launch: start a whitelisted program. clipboard: read|write '
    + '(reads report lengths, never contents). window: minimize/restore/move/resize/topmost, read back. '
    + 'key: one virtual key or chord (L1). scroll: wheel at a point (L4, UIA fallback L2). hover: pointer '
    + 'over a point, no press (L4). drag: press-move-release (message door L4, else L1). mouse: button '
    + 'down/up (L1). sequence: ordered steps in ONE request; stops at the first refusal.',

  hwnd: 'Target hwnd from action=windows; required by click/type/focus.',

  x: 'X in physical screen pixels, or image pixels when space=image. Must fall inside the target (or '
    + 'inside the labelled element).',

  y: 'Y, same space as x.',

  text: 'type only; non-empty (empty is refused). Inserts at the caret; replace:true rewrites it.',

  elementName: 'UIA Name or AutomationId of the control (type/focus). Forces the UIA tier.',

  replace: 'type: replace the value instead of appending.',

  caretPosition: 'type/message door: idle (default, touch nothing) | start | end. The UIA value channel '
    + 'reports caretIgnored=value-pattern.',

  settleMs: 'Commit wait before judging the effect, 0-2000 (default 350).',

  takeover: 'Takeover tier: real cursor moves to the point and is always restored, focus held, HUD with '
    + 'stop button and abort key. Needs takeoverAllowed, else takeover_unavailable — never degrades '
    + 'silently.',

  takeoverMaxMs: 'Takeover: hold limit 500-60000 (default 10000).',

  keyInput: 'Takeover only: "inject" types via synthetic keyboard input into the FOREGROUND window '
    + '(targets with no message door and no UIA pattern). Needs keyInjectAllowed, else '
    + 'keyinject_unavailable; reports reported-by-send, not verified.',

  label: 'Element number from action=snapshot (click/type/focus), resolved to the UIA element. For '
    + 'click, x/y stay required and must fall inside it.',

  snapId: 'The snapId that label came from; a superseded one is stale_snapshot.',

  space: '"screen" (default) = physical screen pixels. "image" = pixels of the shotId screenshot, '
    + 'converted by the engine — do not multiply the scale.',

  shotId: 'From action=screenshot; required when space=image. A cleaned-up id is stale_screenshot.',

  maxElements: 'snapshot: cap 1-5000 (default 300); truncation reports truncated=true.',

  interactableOnly: 'snapshot (default true): only elements with a usable UIA pattern.',

  sinceSnapId: 'snapshot: added/removed/changed delta against this earlier snapId.',

  intent: 'snapshot: what the frame is for; travels with it.',

  fullScreen: 'screenshot (default false): the whole virtual screen.',

  maxWidth: 'screenshot: downscale to at most this width (0 = none, default); reported as scale.',

  target: 'launch: exact name or absolute exe path on the appLaunchAllow whitelist (full match, no '
    + 'wildcards). Needs appLaunchAllowed, else app_launch_denied before any worker call.',

  args: 'launch: one command line, passed through unparsed.',

  waitMs: 'launch: wait for the window, 0-30000 (default 3000); missing window is ok:true with '
    + 'detail=window-not-yet.',

  op: 'clipboard: read | write. window: minimize | restore | move | resize | topmost — verified by '
    + 'reading the window back, not by the return value.',

  format: 'clipboard (default text). image read = PNG path and size; image write takes a shotId. Text '
    + 'reads cap at 64 KB.',

  width: 'window resize: width >=1; the result reports the size achieved (may clamp).',

  height: 'window resize: height >=1.',

  forceUserActive: 'This call only: override the user_active idle check for L1 actions. Does not bypass '
    + 'policy, takeoverAllowed, keyInjectAllowed, mouseInjectAllowed or the whitelist; audit records '
    + 'forced:true.',

  key: 'key: VK name (Enter, Tab, Escape, arrows, F1-F24, a-z, 0-9) or a VK number. L1: needs '
    + 'takeover:true, takeoverAllowed + keyInjectAllowed, target in foreground; denied in subagents.',

  modifiers: 'key: modifiers held around the key -- Ctrl, Alt, Shift, Win. Ctrl+S is {key:"s", '
    + 'modifiers:["Ctrl"]}.',

  direction: 'key: press (default) | down | up. mouse: down | up. down/up hold across calls.',

  mouseButton: 'drag/mouse: left (default) | right | middle.',

  deltaX: 'scroll: horizontal wheel delta in notches x120. drag: horizontal pixels.',

  deltaY: 'scroll: vertical wheel delta in notches x120 (-120 = one notch down). drag: vertical pixels.',

  steps: 'sequence: ordered step objects {action, ...args}, executed in one request. The first refusal '
    + 'stops the batch (completed[] + refusedAt); it is not a transaction. The whole batch is refused '
    + 'before step 0 when the loudest step is above the ceiling.',

  confirm: 'L1 only: explicit confirmation bit recorded in the audit line. Does not replace the gates '
    + 'or the one-time system-input approval.',
};
