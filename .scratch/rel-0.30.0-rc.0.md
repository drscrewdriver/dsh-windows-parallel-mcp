## 0.30.0-rc.0 — 2026-12-13

### A turn object, recorded where nothing can draw it yet

The 0.30.0 line moves the HUD's lifetime from one call to one task, and the progress overlay that follows
needs a number this plugin does not currently have: "step N of this task". This release builds that number
and **nothing else** — it is recorded, forwarded, and read by no engine file. The pixel promise of the
line ("the HUD is byte-identical to 0.29.0") is therefore pinned as a gate arm rather than a promise:
`npm run check` fails the moment an engine file starts reading `turnKey`.

### The host does not hand a tool a turn number

Measured from the shipped `d.ts` rather than assumed:

```ts
ToolExecutionInput = { callId, rootCallId?, name, agent?: { id }, signal }
ToolBatchInput     = { calls, signal, agent?, toolSet?, log?: { turn, step } }
```

The `{turn, step}` pair exists only on the BATCH LOG callback. A single tool's `execute` never sees it.
So the key is built in `lib/turn.js` from what the host does give:

- **`agent.id + rootCallId`** when a root call id is present. Two native calls in one step share a root;
  a new step is a new root. That is the closest observable thing to a turn.
- **`agent.id` plus an idle segment** when it is not. The MCP projection has no host and no `exec` at
  all, so both halves still need a sane answer; the segment rolls over after silence.

A wrong key is the one failure that still looks right — the window opens, the count rises, and it says
"step 7" on the first action of a new task. So `test/turn-test.mjs` asserts the identity rule directly
with a fake clock: same step increments, a new root id resets to one, an idle gap splits the turn, and
`idleMs=0` never splits. `test/plugin-test.mjs` then asserts the same thing one layer up, on the request
the engine would receive, including that a call with **no** `exec` adds no fields at all — an MCP
caller's payload stays byte-identical to 0.29.0.

The object is deliberately content-free: an action NAME and a COUNT, never an argument value, a window
title or a coordinate. The overlay will draw this object, and a screenshot of it must never carry the
owner's text. That is asserted as the object's exact key set, so a field added later has to be added on
purpose.
