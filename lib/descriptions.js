// descriptions.js — the text the MODEL pays for on every turn.
//
// WHY THIS FILE EXISTS. The registered tool description and the parameter descriptions ride in the
// tool list of EVERY request. Measured on this host before the first cut: description 3,203 +
// parameter descriptions 7,459 + schema JSON 1,805 = 12,467 chars ~ 3,460 tokens per turn for one
// tool. The exact current numbers are printed by scripts/check-description-budget.mjs, so this
// comment cannot drift into a lie.
//
// THE RULE THIS FILE FOLLOWS. A description earns its place only if a caller must know it BEFORE the
// call to make it correctly, or immediately AFTER it to branch on the result. Everything else was cut:
//
//   cut -> rationale (why the message door is silent, which measurement forced which decision,
//          which version introduced what). Engineering history is not actionable for a caller.
//   cut -> procedure (read the frame, bridge client coordinates through screenshot.screenRect,
//          verify by reading the application's own value back). It moved to the bundled
//          `wpm-desktop` skill, which is loaded on demand instead of paid for on every turn.
//   kept -> which action takes which argument, the enum values, every numeric range, the refusal
//          code names, and the "report lengths, never contents" rule.
//
// THE RANGES ARE LOAD-BEARING, not decoration. The registered schema cannot carry
// `minimum`/`maximum` -- the host's value-schema DSL has no such keyword (see host-tools.js) -- so a
// bound missing from the description is a bound the model cannot know before the engine refuses the
// call as `invalid_argument`. Every range below is the number the engine enforces.
//
// 0.26.0 ADDED TWO ACTIONS (get, wait) AND SIX PARAMETERS, and the cap was NOT raised to pay for
// them: it had already risen once in 0.25.0, and the rule in scripts/check-description-budget.mjs is
// that a second rise in a row means the fix belongs in the bundled skill, not in the invoice. So the
// existing text was tightened instead -- every fact kept, every rationale already cut once cut again.
//
// The pre-trim text is preserved verbatim in docs/tool-description-full.txt: nothing was deleted
// from the record, only from the per-turn invoice.

/** The registered tool description. */
/** The registered tool description. */
export const TOOL_DESCRIPTION =
  'Drive ONE named Windows window through 19 actions, cheapest level first. Four levels, loudest first: '
  + 'L1 system input (real cursor, key/mouse injection; explicit request, gate and one-time approval; '
  + 'denied in subagents), L2 foreground focus (one self-reversing flash), L3 background restore (window ops), '
  + 'L4 silent (reads, message-door writes, background scroll/hover, clipboard). One \`policy\` ceiling is '
  + 'checked against every action\'s worstLevel (its loudest fallback); each call reports the \`level\` and '
  + '\`door\` that ran. Every write is read back (effect=readback-verified only when the control\'s own '
  + 'value matches). One audit row per call; requests are queued ahead of you. An elevated window is '
  + 'write-refused unless \`elevationHelper\` is on and consented; reads never need it. '
  + 'Refusal codes: no_hwnd, paused, elevated_target, unreachable, uia_tree_empty, uia_probe_failed, '
  + 'ambiguous_target, terminal_no_door, needs_facts, action_failed, restore_failed, takeover_unavailable, '
  + 'keyinject_unavailable, takeover_aborted, stale_snapshot, stale_screenshot, window_changed, '
  + 'window_obscured, hover_unavailable, window_unavailable, subagent_denied, approval_denied, '
  + 'approval_unavailable, mouse_inject_unavailable, app_consent_denied, app_launch_denied, policy_denied, '
  + 'user_active, invalid_argument, worker_wedged, engine_busy. Load the \`wpm-desktop\` skill for recipes '
  + 'and each code\'s next step.';

/** Per-parameter descriptions, keyed by the parameter names in PARAMETERS. */
export const PARAM_DESCRIPTIONS = {
  action:
    // The enum already carries the 19 names; this line carries only what the name does not say.
    'windows: list. status: focus/queue. click: x,y. type: text. focus: a control. snapshot: numbered '
    + 'table. screenshot: PNG+mapping. preview: element at a point, no click. get: one property. wait: '
    + 'poll a condition. launch: whitelisted program. clipboard: read|write (report lengths). window: '
    + 'minimize/restore/move/resize/topmost. key: chord (L1). scroll/hover: L4. drag: L4 door, else '
    + 'L1. mouse: down/up (L1). sequence: steps.',

  hwnd: 'Target hwnd from action=windows.',

  x: 'X in screen pixels, or image pixels when space=image. Must fall inside the target or label.',

  y: 'Y, same space as x.',

  text: 'type only; non-empty. Inserts at the caret; replace:true rewrites it.',

  elementName: 'UIA Name or AutomationId. Two matches is ambiguous_target.',

  replace: 'type: replace the value instead of appending.',

  caretPosition: 'type/message door: idle (default)|start|end. UIA value reports caretIgnored=value-pattern.',

  settleMs: 'Commit wait before judging the effect, 0-2000 (default 350).',

  takeover: 'Takeover tier: real cursor to the point, always restored, focus held, HUD with stop/abort. Needs takeoverAllowed; never degrades silently.',

  takeoverMaxMs: 'Takeover: hold limit 500-60000 (default 10000).',

  keyInput: 'Takeover only: "inject" types via synthetic keys into the FOREGROUND window; reported-by-send.',

  label: 'snapshot element number, resolved by UIA. For click, x/y must fall inside it.',

  snapId: 'The snapId that label came from; a superseded one is stale_snapshot.',

  space: '"screen" (default) = screen pixels. "image" = shotId pixels, converted by the engine.',

  shotId: 'From action=screenshot; required when space=image. A cleaned-up id is stale_screenshot.',

  maxElements: 'snapshot: cap 1-5000 (default 300).',

  interactableOnly: 'snapshot (default true): only elements with a UIA pattern.',

  sinceSnapId: 'snapshot: added/removed/changed vs this snapId.',

  root: 'snapshot: re-walk from the element behind this label (0 = the window).',

  depth: 'snapshot: with root, stop this many levels below it (0 = no bound).',

  find: 'snapshot: keep elements whose Name, AutomationId or ControlType contains this. Labels number after it.',

  intent: 'snapshot: what the frame is for.',

  fullScreen: 'screenshot (default false): the whole virtual screen.',

  maxWidth: 'screenshot: downscale to at most this width (0 = none); reported as scale.',

  target: 'launch: exact name or absolute exe path on appLaunchAllow (no wildcards). Needs appLaunchAllowed.',

  args: 'launch: one command line, passed through unparsed.',

  waitMs: 'launch: wait for the window, 0-30000 (default 3000); no window is detail=window-not-yet.',

  op: 'clipboard: read|write. window: minimize|restore|move|resize|topmost -- verified by readback.',

  format: 'clipboard (default text). image read = PNG path + size; image write takes a shotId. Text cap 64 KB.',

  width: 'window resize: width >=1; the result reports the size achieved.',

  height: 'window resize: height >=1.',

  forceUserActive: 'This call only: override user_active for L1 actions. Does not bypass policy or the gates.',

  key: 'VK name (Enter, Tab, F1-F24, a-z, 0-9) or a VK number. L1: needs takeover:true, takeoverAllowed + keyInjectAllowed, target focused.',

  modifiers: 'key: Ctrl, Alt, Shift, Win. Ctrl+S is {key:"s", modifiers:["Ctrl"]}.',

  direction: 'key: press (default)|down|up. mouse: down|up. down/up hold across calls.',

  mouseButton: 'drag/mouse: left (default)|right|middle.',

  deltaX: 'scroll: horizontal notches x120. drag: horizontal pixels.',

  deltaY: 'scroll: vertical notches x120 (-120 = one notch down). drag: vertical pixels.',

  property: 'get only (default value): which property to read. Closed set; unknown is invalid_argument.',

  condition: 'wait only (default element): what to wait for. Closed set; unknown is invalid_argument.',

  state: 'wait+element only (default exists): wait until it exists, or until it is enabled.',

  titleContains: 'wait+window only: case-insensitive substring the title must contain.',

  idleMs: 'wait+idle only: how long the owner must have been away. Unknown age never counts as idle.',

  timeoutMs: 'wait only (default 3000, 0-30000): give up after this long and answer detail=timeout.',

  steps: 'ordered {action, ...args} steps, ONE request. First refusal stops the batch (completed[] + refusedAt).',

  confirm: 'L1 only: explicit confirmation bit in the audit line. Does not replace the gates.',
};
