# Held-input release: follow-up proposal (planning only)

> **Status: not implemented.** This is the acceptance draft for a separate held-input slice. The
> shipped 0.38.0 line still follows [HS-5 and HS-7 in the held-input contract](held-input-contract.md):
> a foreground assertion applies to every injected event, there is no held-input registry, and the
> agent pairs down/up itself. When a later slice is approved it will supersede HS-5 and HS-7 *only
> for inputs owned by wpm*; this page changes no `src/` or `lib/` behaviour today.

## Why this is separate

`docs/held-input-contract.md` HS-5 records the deliberate safety trade-off: if focus moved after a
`down`, the same target's `up` is refused by the foreground assertion. HS-7 records the other half:
nothing remembers the held input across calls, so there is no turn-end reminder, no automatic
release and no `status` inventory. The host CUA surface has a held-input registry and releases its
own held state; wpm does not. Fixing that needs state owned by the real writer plus a release path
that does not depend on the original window still being in front. It must not ride on a wording or
prompt-budget change.

## Scope and non-goals

- **In scope:** only keys/buttons that wpm itself synthesised as `down` and has not yet released.
- **Release path:** must not require the original target to still be foreground. Sending `up` to
  whatever happens to be in front is not acceptable; the release is a wpm-owned cleanup operation,
  not a new action against the new foreground window.
- **Authoritative owner:** the real writer (the injection sidecar/worker, or the host layer that
  directly owns the OS handle) records and clears entries. The model, a system reminder, tool
  arguments and free-form callback claims are never trusted as the registry.
- **Isolation:** entries are scoped to one plugin instance/session/subagent owner. A second session
  or another program's held input is never released by this path.
- **Not in scope:** retrying or replaying actions, synthesising a `click`, adding generic UIA
  patterns, changing the 21 desktop actions or changing the existing gate defaults.

## Proposed ownership record

The current design has no record; a future implementation must keep one only in the real writer.
Each entry needs enough identity to answer *did wpm press this and is it still ours?*:

| Field | Contract |
| --- | --- |
| owner token | plugin instance + session/agent scope that created the input; unguessable, never model-supplied |
| kind / code | mouse button or virtual-key code plus device domain; not a free-form label |
| target hwnd | the window the original down was authorised for (diagnostic and audit only) |
| state | pending while the injector is sending; owned only after a confirmed down; cleared after a confirmed up |
| sequence / time | writer-local monotonically increasing id and timestamp so release is idempotent |
| audit ref | append-only audit id for the down and for every cleanup attempt (lengths/codes, no payloads) |

A pending entry whose injection was refused or threw is removed without issuing an up. A release is
idempotent: asking twice for an already-cleared token is a no-op, never a second synthetic event.

## Acceptance draft (future slice)

```gherkin
Scenario: a held input is visible to status
  Given wpm injects a key down or mouse down and the injector confirms it was sent
  When the caller asks wpm status
  Then status reports the remaining wpm-owned held inputs with kind, target and age
    and reports none after the matching up is confirmed

Scenario: focus loss does not trap wpm's own hold
  Given wpm owns an unreleased down and the foreground changes to another window
  When release runs (explicit up or cleanup)
  Then the wpm-owned input is released without requiring the old target to be foreground
    and no event is sent to the new foreground as an action on it
    and the registry entry is cleared only after the release is confirmed
    and the audit records the down and the cleanup result

Scenario: turn end releases only what wpm still owns
  Given a turn ends with wpm-owned held inputs outstanding
  When the host/turn-end hook completes
  Then every outstanding wpm-owned entry is released once and audited
    and an entry already released by the caller is not sent again

Scenario: plugin unload cleans up
  Given the plugin is being disposed with wpm-owned held inputs outstanding
  When disposal reaches the injection owner
  Then the same cleanup path runs before the owner exits
    and the outcome (released count, failures) is written to the audit

Scenario: another program's input is left alone
  Given a key or button is held by the user or another program and is absent from wpm's registry
  When turn end, unload or a wpm release runs
  Then wpm sends nothing for that input

Scenario: ownership is ambiguous
  Given wpm's record is pending, already cleared, or the same physical control has an overlapping non-wpm hold
  When cleanup would run
  Then wpm does not claim or release the foreign hold
    and reports the unresolved wpm entry with a refusal that names the missing proof
```

## Required evidence before implementation

- Unit tests for registry transitions: refused down creates no entry; confirmed down creates one;
  double up is idempotent; a cleared token cannot be replayed; owner scopes cannot cross-clean.
- A live/automation arm that presses `down`, changes foreground, then releases successfully without
  sending an action to the new foreground; audit rows are present for both halves.
- Turn-end and disposal arms that release wpm-owned state; a foreign-input arm whose event count
  stays zero. A failed release must be reported, never logged as success.
- `status` output, its schema and the 21-action count remain compatible; new refusal/status text
  must pass the description budget or live in the on-demand reference, not inflate the resident prompt.
- If the foreground-assertion contract changes for cleanup, update HS-5 and HS-7 in both language
  editions and record this page as the superseding plan. Until then those clauses stay true.
