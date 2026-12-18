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

/** The registered tool description. 0.37.0: signature + navigation only. */
export const TOOL_DESCRIPTION =
  'Drive ONE window on this Windows desktop: 21 actions, one audit row per call, cheapest door first. '
  + 'The `computer-use:wpm` system-prompt section carries the disturbance ladder, the gates, the effect '
  + 'vocabulary, the refusal names and the numeric bounds; the action list and the argument signatures '
  + 'ride on the parameters. Load `wpm-desktop` for the coordinate contract and the recipes.';

/** Per-parameter descriptions, keyed by the parameter names in PARAMETERS. */
export const PARAM_DESCRIPTIONS = {
  action: 'windows:list. monitors:screens. status:focus/queue. click:x,y. type:text. focus:control. snapshot:table. screenshot:PNG+map. preview:hit test. get:property. wait:condition. launch:whitelisted. clipboard:r/w(report lengths). window:min/rest/move/resize/topmost. handoff:lease. key/scroll/hover/drag/mouse:primitives. sequence:steps.',

  hwnd: 'Target hwnd from action=windows.',

  x: 'X screen px (image px when space=image); must fall inside target or label.',

  y: 'Y, same space as x.',

  text: 'type only; non-empty. Inserts at caret; replace:true rewrites it.',

  elementName: 'UIA Name or AutomationId. Two matches = ambiguous_target.',

  replace: 'type: replace not append.',

  caretPosition: 'type/message: idle(default)|start|end; UIA reports caretIgnored=value-pattern.',

  settleMs: 'Commit wait before judging effect, 0-2000 (default 350).',

  ttlMs: 'handoff+hold: lease ms 1000-3600000 (default 600000, engine-clamped).',

  takeover: 'opt-in real-cursor tier; needs takeoverAllowed, never degrades silently.',

  takeoverMaxMs: 'Takeover: hold limit 500-60000 (default 10000).',

  keyInput: 'Takeover: "inject"=synthetic keys to FOREGROUND, reported-by-send; needs keyInjectAllowed.',

  label: 'snapshot element number via UIA; click x/y must fall inside it.',

  snapId: 'snapId label came from; superseded = stale_snapshot.',

  space: '"screen"(default)=screen px; "image"=shotId px, converted by engine.',

  shotId: 'screenshot id; required when space=image; cleaned-up id=stale_screenshot.',

  maxElements: 'snapshot: cap 1-5000 (default 300).',

  interactableOnly: 'snapshot (default true): only elements with UIA pattern.',

  sinceSnapId: 'snapshot: added/removed/changed vs this snapId.',

  root: 'snapshot: re-walk from element behind this label (0=window).',

  depth: 'snapshot: with root, depth bound (0=no bound).',

  find: 'snapshot: keep Name/AutomationId/ControlType matches; labels number after.',

  intent: 'snapshot: what the frame is for.',

  fullScreen: 'screenshot (default false): whole virtual screen.',

  maxWidth: 'screenshot: downscale to max width (0=none); reported as scale.',

  region: 'screenshot: crop [x,y,w,h] screen pixels; applied rect in regionApplied.',

  maxEdge: 'screenshot: cap longest edge (portrait-safe); 0=off, reported as maxEdge.',

  target: 'launch: exact name/abs exe path on appLaunchAllow (no wildcards); needs appLaunchAllowed.',

  args: 'launch: one command line, passed unparsed.',

  waitMs: 'launch: wait window 0-30000 (default 3000); none=detail=window-not-yet.',

  op: 'clipboard:read|write. window:min|rest|move|resize|topmost. handoff:hold|release|status.',

  format: 'clipboard default text; image=PNG path+size read, shotId write; text cap 64 KB.',

  width: 'window resize width >=1; result reports achieved size.',

  height: 'window resize: height >=1.',

  forceUserActive: 'This call only: override user_active for L1; does not bypass policy or the gates.',

  key: 'key only: VK name or chord (ctrl+s). L1 unless takeover.',

  modifiers: 'key: Ctrl, Alt, Shift, Win. Ctrl+S is {key:"s", modifiers:["Ctrl"]}.',

  direction: 'key: press (default)|down|up. mouse: down|up. down/up hold across calls.',

  mouseButton: 'drag/mouse: left(default)|right|middle.',

  deltaX: 'scroll: horizontal notches x120. drag: horizontal pixels.',

  deltaY: 'scroll: vertical notches x120 (-120 = one notch down). drag: vertical pixels.',

  property: 'get (default value): closed set; unknown=invalid_argument.',

  condition: 'wait (default element): closed set, else invalid_argument.',

  state: 'wait+element (default exists): until exists or enabled.',

  titleContains: 'wait+window: case-insensitive title substring.',

  idleMs: 'wait+idle: how long owner away; unknown age never counts.',

  timeoutMs: 'wait (default 3000, 0-30000): give up, answer detail=timeout.',

  steps: 'ordered {action,...args} steps in ONE request; first refusal stops (completed[], refusedAt). Optional when/expect {elementName, state?:exists|enabled}: one probe before/after the step; failure stops at stoppedAt with condition, ok:false (not a refusal).',

  confirm: 'L1 only: confirmation bit in the audit line; does not replace gates.',
  allowRepeat: 'click (default false): allow the same named/labelled UIA control again in this turn and snapshot; else repeat-blocked. Result repeatForced, audit forced.',
};
