## 0.30.0-rc.1 — 2026-12-13

### The HUD lives for a turn, not for a call

Until now every action created a takeover surface and destroyed it: a caller that clicked, typed and then
took a screenshot got three HUDs, three arming phases and three fades for what the owner experiences as
one task. 0.30.0-rc.0 recorded a turn object and forwarded it; this rc makes the engine act on it.

`Start-WpmHud` compares the turn key it was handed with the one the live window carries. Same key means
the same task is still running, so the surface is RESET to `arming` — its own phase, its own elapsed
clock, its own word for the new action — and reported `ready=true, reused=true`. A different key, or no
key at all, stops the old window first and builds a new one. The done path stops the HUD only when no turn
key was supplied, so the pre-0.30 caller and the MCP projection keep the old lifecycle exactly.

**The one risk is why this is a separate rc.** A window that is not torn down carries the previous step's
verdict into the next one: green `done`, a finished fade, a disabled button. The pump therefore cancels the
fade schedule and restores opacity the moment the phase returns to `arming`, and the suite asserts that
sequence rather than the happy path alone — the fade is deliberately driven to 0.0, then the next step is
started, then opacity is read back at 1.0.

**Pixels are unchanged.** This rc adds no visual: the same three tints, the same keycap, the same fade
curve. `hud-test` 78 arms pass (17 new), including "a keyless caller never reuses" and "a new turn never
inherits the old window's counter" — both of which are the ways "reuse" could quietly become "one HUD for
the whole session". The gate grew a text-level arm in its place: it pins the plumbing
(worker → engine → `Start-WpmHud`), the key comparison that guards the reuse, the keyless stop, and the
fact that `hud.ps1` still reads no wall clock — a surface whose pixels depend on the time of day is a
surface every screenshot arm would flake on.
