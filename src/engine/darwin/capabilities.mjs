// capabilities.mjs — what the darwin preview can and cannot do, in ONE place.
//
// The list is read by two callers: the host-side WorkerClient (which refuses an unsupported action
// before spawning anything, so the refusal costs no process) and the worker itself (which refuses
// the same action if a request reaches it by another door). One list, so the two cannot disagree.
//
// The preview is partial ON PURPOSE. Every action listed here has an implementation in actions.mjs
// backed by a macOS built-in (CGWindowList, screencapture, pbcopy/pbpaste, open, CGEventPost,
// System Events); everything else refuses with `platform_unsupported` and names what would be needed.
export const DARWIN_SUPPORTED = Object.freeze([
  // reads
  'windows', 'monitors', 'status', 'clipboard', 'screenshot',
  // desktop verbs that need no accessibility tree
  'launch',
  // actuation: CGEvent, takeover-tier only
  'click', 'hover', 'scroll', 'drag', 'mouse', 'key', 'type',
  // protocol-level helpers the host may ask any worker
  'ping', 'abort', 'elevation',
]);

export const DARWIN_UNSUPPORTED = Object.freeze([
  'snapshot', 'preview', 'get', 'wait', 'window', 'focus', 'sequence', 'handoff',
  // Windows-only product surfaces
  'overlay', 'marker', 'progress', 'pause', 'target', 'hud', 'takeover',
]);

const SUPPORTED = new Set(DARWIN_SUPPORTED);

/** @param {string} action @returns {boolean} */
export function isDarwinSupported(action) {
  return SUPPORTED.has(String(action));
}

/**
 * The one sentence a refusal carries: what is missing and what the caller can do instead.
 * @param {string} action @returns {string}
 */
export function darwinUnsupportedReason(action) {
  const a = String(action);
  if (a === 'snapshot' || a === 'get' || a === 'preview' || a === 'wait' || a === 'focus') {
    return `action '${a}' needs the macOS Accessibility tree (AXUIElement), which the darwin preview does not read yet. Next step: use windows + screenshot to locate the target, then click/hover/scroll/key/type at a screen point`;
  }
  if (a === 'window') return "action 'window' (move/resize/minimize/topmost) is not implemented in the darwin preview";
  if (a === 'sequence') return "action 'sequence' is not implemented in the darwin preview; send the steps one by one";
  if (a === 'handoff') return "action 'handoff' (the human lease) is not implemented in the darwin preview";
  return `action '${a}' is not available in the darwin preview`;
}
