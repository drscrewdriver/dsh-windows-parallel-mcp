## 0.29.0 — 2026-12-13

### The HUD speaks ten languages, and the setting has a control

The HUD's words moved into `src/engine/strings.ps1`: ten tables, the same key set in each, every visible
word drawn through them. The zh table is the 0.28.0 text character for character — the language that was
already shipping did not drift while nine more were added — and a hardcoded Chinese literal in the body
is now a gate failure rather than a style question.

`hudLanguage` (default `auto`) picks the table. `auto` resolves through Node's `Intl` in the host
half, which is the only locale source that half has; the resolved tag rides the same worker request as
`takeover`, and the engine reports the language it **actually used** as `hudLang=` in `status`. An
explicit tag is passed through untouched, and a tag the engine does not ship falls back to English and
says so — a setting that asked for Japanese and got English has to be visible, not inferred.

### What this release added to the gate

Two arms in `npm run check`, where before only desktop suites asserted any of this: the TABLES parsed as
text (key sets equal, no empty value, `{n}` placeholders preserved, Han script confined to `zh`/`ja`, no
two tables identical) and the BODY (no drawn Chinese literal). Both were mutation-tested — an emptied
`de.btnDone`, a dropped `de.btnStop`, Chinese pasted into `de`, a literal in the pump — each turning
exactly one arm red. A third arm asserts the wiring that makes "MCP stdio and the bundled form agree"
true: the transport imports `apply()` from `lib/index.js` and defines no locale policy of its own.

`test/plugin-test.mjs` gained the payload arms: a pinned language reaches the worker request verbatim,
`auto` resolves to a bare primary subtag through the exported resolver, and the setting travels on the
same request as the `takeover` flag it belongs to. Reverting the payload line turns two of them red.

### The setting is also a control

`hudLanguage` was resolved and forwarded but had no row in the settings card, so it was reachable only
through `WPM_HUD_LANGUAGE` — a setting the GUI did not have. It now sits in the always-visible group (a
display preference, not a permission), with a description in all ten card languages; the client contract
counts moved with it (24 fields, 22 live). The form suites are what caught the omission: they failed on
the count before anything was written down.

`status` also carries `hudExcluded`/`hudAffinity` and `screenshot` carries `overlayExclusion`/`surfaces`
from the 0.32.0 capture line, which shipped earlier in this ladder; nothing about capture semantics
changed here.
