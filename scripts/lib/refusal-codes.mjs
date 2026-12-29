// Shared refusal-code inventory for the description budget gates.
//
// Both the DSH gate (scripts/check-description-budget.mjs) and the MCP gate
// (scripts/check-mcp-description-budget.mjs) import this list. Keeping it in one place means a code
// cannot silently disappear from one gate while the other still reads the contract as complete.
export const REFUSAL_CODES = [
  'no_hwnd', 'paused', 'elevated_target', 'unreachable', 'uia_tree_empty', 'uia_probe_failed',
  'ambiguous_target', 'terminal_no_door', 'needs_facts', 'takeover_unavailable',
  'keyinject_unavailable', 'action_failed', 'stale_ref', 'restore_failed', 'takeover_aborted',
  'app_launch_denied', 'policy_denied', 'user_active', 'invalid_argument', 'worker_wedged',
  'engine_busy', 'stale_snapshot', 'stale_screenshot', 'window_changed', 'window_obscured',
  'hover_unavailable', 'window_unavailable', 'subagent_denied', 'approval_denied',
  'approval_unavailable', 'mouse_inject_unavailable', 'app_consent_denied', 'needs_human',
  'cross_layer_conflict', 'repeat-blocked', 'no_display_surface', 'platform_unsupported',
];
