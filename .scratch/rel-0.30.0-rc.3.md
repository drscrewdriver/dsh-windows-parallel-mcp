## 0.30.0-rc.3 — 2026-12-13

### The card says which step of the task it is, in the owner's language

`progress.ps1` could open a window; it could not say anything true in it. This release gives the card its
three lines and, more importantly, decides WHERE those lines come from.

They come from the same ten word tables the HUD draws from. Nine keys were added to `strings.ps1`
(`progressTitle`, `stateRunning`, `stateReturned`, `progressBody`, `progressDoneLine`, `shapeRead`,
`shapeWrite`, `shapeTakeover`, `actionOther`), so the key set is now nineteen and every table carries all
of them — the gate that compares tables was written in 0.29.0 precisely so an eleventh place to
translate cannot appear quietly, and it caught this change on the way in.

The composition is a PURE function, `Get-WpmProgressLines`, and its signature is the guarantee: it takes a
word table, an action NAME and three numbers. There is no parameter that carries a caller's string, so a
URL, a selector, a typed sentence or a coordinate pair cannot reach a surface that sits above every other
window and is invisible to the model's own screenshots. The subtitle is derived from the action name
through a fixed table (`click`/`type`/`key` → "acting on a window", `snapshot`/`screenshot` →
"reading"), and an action the table does not know gets the generic word rather than its own name echoed
back. `Set-WpmProgressFromTurn` is the only caller-facing update and it forwards exactly those numbers.

Four arms in `test/progress-test.ps1` hold the line: the title names the step and the state, the subtitle
is the action and not its arguments, the done line replaces the running body, and a card composed from a
realistic call carries no URL, no `host,port` shape and no `SECRET` marker — with the fourth asserted
twice, once against the output and once against the parameter list, because a future string parameter is
exactly how the leak would return. A zh card is asserted to be drawn from the zh table and to have no
English left in its title.

The language resolves once, at start, the same way the HUD resolves it: the pump's runspace cannot call a
function defined outside it, so the tag and the ONE matching table are copied in as data and published as
`ProgressLang` / `ProgressWords`. A card that looked its words up per tick would also be free to change
language mid-life, which would be a new bug rather than a feature.

Nothing here makes the card appear by itself: it is still created only by an explicit `progress` request,
and `status` still carries no progress field. The switch that turns it on arrives with 0.30.0-rc.5.
