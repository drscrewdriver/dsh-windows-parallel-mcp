## 0.29.0-rc.3 — 2026-12-13

### The gate the language promise needed, and proof the two forms share one resolution

0.29.0-rc.2 taught the HUD to speak ten languages, but the only things asserting it were
`test/strings-test.ps1` and `test/hud-test.ps1` — two suites that need a desktop and are therefore not
part of `npm run check`. A promise asserted only where nobody looks is how "ten languages" becomes a
claim with no gate behind it. This release adds the gate:

- **The tables** are parsed as TEXT by the gate (no PowerShell required, so CI cannot skip it): ten
  tables, an identical key set in each, no empty value, `{n}` placeholders preserved across every
  translation, Han script confined to `zh` and `ja`, and no two tables identical — a pasted table is
  the specific way ten languages becomes a lie.
- **The body** is checked the same way: `hud.ps1` may quote the old Chinese strings in comments (they
  explain the change), but an assignment that DRAWS one is red.

Both arms were mutation-tested before this release, each mutation turning exactly one arm red: an
emptied `de.btnDone`, a dropped `de.btnStop`, Chinese pasted into `de`, and a hardcoded literal in the
HUD body.

### One resolution, inherited rather than copied

"MCP stdio and the bundled form resolve the language the same way" is a claim about imports, and the
way it silently stops being true is a second copy in the transport — someone adds a locale helper to
the stdio wrapper because importing it "felt heavy". A second gate arm now asserts the wiring as text:
the wrapper imports `apply` from `lib/index.js`, that module defines `resolveHudLocale` and uses it for
`hudLanguage`, and the wrapper itself neither calls `resolveHudLocale` nor touches `Intl`. The arm
self-tests its own extractor, so a reformatted import line says "the extractor is blind" instead of
passing on an empty match.

`test/plugin-test.mjs` gains the payload arms that were missing: a pinned `hudLanguage` reaches the
worker request verbatim, `auto` resolves to a bare primary subtag through the exported resolver, and the
setting travels on the same request as the `takeover` flag it belongs to. Reverting the payload line
turns both arms red — recorded here because an assertion nobody has seen fail is a wish.
