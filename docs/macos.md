# macOS preview — what the darwin engine covers, and the philosophy behind it

> Internal reference, not shipped in the npm tarball. Written for 0.40.0-rc.2 (2026-12-18).
> The preview is a **first slice**: the action table, gates, coordinate conversion and protocol are
> exercised on a Windows host with an injected runner (`test/darwin-engine.mjs`); the JXA snippets
> (`src/engine/darwin/jxa/*.jxa`) have **not** yet been run on a real macOS desktop.

## 1. Capability matrix

| action | darwin preview | primitive | TCC grant | effect reported | notes |
|---|---|---|---|---|---|
| `windows` | yes | `CGWindowListCopyWindowInfo` (layer 0, on-screen, front-to-back) | none; Screen Recording for other apps' titles | read | `hwnd` = CGWindowID; bounds in screen **points** |
| `monitors` | yes | `NSScreen` frames | none | read | converted to top-left origin; `scale` = backing scale factor |
| `status` | yes | `AXIsProcessTrusted`, `CGPreflightScreenCaptureAccess`, `NSWorkspace.frontmostApplication` | none (reads the grant, does not prompt) | read | prints `platform`, `accessibility`, `screenRecording` |
| `clipboard` (text) | yes | `/usr/bin/pbpaste`, `/usr/bin/pbcopy` | none | write: `readback-verified` only on an exact compare | length reported, never content |
| `launch` | yes | `/usr/bin/open -a <target>` or `open <path>` | none | `reported-by-send` | pid and window polled for `waitMs` |
| `screenshot` | window, full screen, region | `/usr/sbin/screencapture` | Screen Recording | read | `scale = imageWidthPx / screenRectWidthPt`; `space:"image"` converts through the shot registry |
| `click` `hover` `scroll` `drag` `mouse` | yes, takeover tier only | `CGEventPost` mouse events | Accessibility | `reported-by-send` | target must be on screen, point inside it, topmost at the point ours or same pid |
| `key` | yes, takeover tier only | `CGEventCreateKeyboardEvent` + `CGEventSetFlags` | Accessibility | `reported-by-send` | target's process must be frontmost; raw Windows VK numbers refused |
| `type` | yes, takeover tier only | System Events `keystroke` | Accessibility + Automation | `reported-by-send` | literal text, including non-ASCII; `replace` / `caretPosition` refused |
| `snapshot` `preview` `get` `wait` `focus` `window` `sequence` `handoff` | **refused** `platform_unsupported` | — | — | — | no AXUIElement reader yet |
| overlay, marker, progress, pause, target, hud, takeover | refused `platform_unsupported` | — | — | — | Windows-only product surfaces |

Options refused with `platform_unsupported` rather than silently ignored: `clipboard format=image`,
`screenshot maxWidth` / `maxEdge` / `markRegion`, `type replace` / `caretPosition`, `click` by
`label` or `elementName`.

## 2. Permission matrix (TCC)

| grant | needed for | checked before acting by | refusal when missing |
|---|---|---|---|
| Accessibility | every actuation (`click`, `hover`, `scroll`, `drag`, `mouse`, `key`, `type`) | `AXIsProcessTrusted()` | `takeover_unavailable`, reason names the System Settings pane |
| Screen Recording | `screenshot`; titles of other apps' windows in `windows` | `CGPreflightScreenCaptureAccess()` | `action_failed` naming the grant; titles are simply empty without it |
| Automation → System Events | `type` only | System Events raises it on first use | `action_failed` naming the Automation grant |

The grants belong to the **terminal or host process** that spawns the worker (the worker is Node,
started by `process.execPath`), not to the npm package. After granting, restart that host process so
the worker generation re-reads the state.

## 3. Coordinate systems

- `CGWindowList` bounds: global display coordinates, origin at the **top-left of the main display**,
  in points. `CGEventPost` mouse locations use the same space.
- `NSScreen.frame`: AppKit coordinates, origin **bottom-left**, in points. Converted as
  `top = mainScreenHeight - (y + height)` before it reaches the caller.
- `screencapture` output: **pixels**. On a Retina display a 400-point-wide window is 800 px wide, so
  `scale = 2`. `click` with `space:"image"` uses the shot registry:
  `screenX = screenRect.left + round(imageX / scale)`; a `shotId` the worker no longer holds is
  refused with `stale_screenshot`, never reinterpreted.

## 4. The work philosophy: what changes between Windows and macOS

**Windows has doors; macOS has grants.** On Windows wpm can choose between a window message (L4, zero
foreground change), UI Automation (L2, bounded self-reversing flash) and real input (L1, takeover
tier). On macOS the equivalents are the Accessibility API (AXUIElement, AXPress) and `CGEventPost`;
there is no cross-process window-message door. The preview has no AX reader yet, so **every actuation
is real-cursor CGEvent input**: it is the takeover tier by construction. That is why `click` and
friends refuse with `takeover_unavailable` unless the call carries `takeover:true` — the Windows gate
order (`policy:"full"` → `takeoverAllowed` → one-time approval) then applies unchanged, and only after
that does the worker check the OS grant.

**Observation before action.** The Windows engine refuses a click whose point is covered
(`window_obscured`); the darwin worker does the same by checking the topmost layer-0 window at the
point (same process counts as ours, exactly like UIA children on Windows). Keyboard events go to the
frontmost application, so `key` and `type` refuse when the named window's process is not the
frontmost one. Nothing is sent when a check fails.

**Effects are reported, never upgraded.** CGEvent actuation is `reported-by-send`: the event was
posted, the application has not confirmed anything. Only `clipboard` writes earn
`readback-verified`, by reading the value back and comparing it exactly. Screenshots report their
measured pixel size and scale. There is no readback for clicks and none is claimed.

**Refusals reuse the Windows vocabulary where the meaning is the same**, and add one code where it is
not: `takeover_unavailable` (tier or grant missing), `window_unavailable` (CGWindowID not on screen),
`window_obscured` (point covered), `invalid_argument` (point outside the window, unknown key or
modifier), `stale_screenshot` (shotId gone), `action_failed` (the primitive failed, with the TCC
hint), and `platform_unsupported` (the preview does not implement this action or option).

## 5. Architecture improvement directions

### Windows

- **W1 — platform as a contract dimension.** The schema still describes Windows semantics for every
  action. A per-action platform matrix (or `platforms` field generated into the MCP/DSH descriptions)
  would let a model see before calling that `snapshot` exists only on win32.
- **W2 — make the stance gates recursive.** `scripts/check-no-cursor-control.mjs` reads only direct
  children of `src/engine` and only Windows constants, so the darwin worker (which legitimately moves
  the cursor) is not scanned. An equivalent rule should require every `CGEventPost` call to live in
  the darwin pointer/key scripts and nowhere else.
- **W3 — keep hardening the quiet doors.** The Windows engine's value is the door table plus
  read-back; each new measured channel (message read-back, UIA patterns) is worth more than another
  action.

### macOS

- **M1 — an AXUIElement reader.** The real macOS analog of UIA: `AXUIElementCopyAttributeValue` for
  role/title/value/position/size, `AXUIElementPerformAction(kAXPressAction)` for a click that does not
  move the cursor. That would unlock `snapshot`, `get`, `focus`, `window` (position/size/minimize via
  AX attributes) and a quieter tier for `click` on labelled elements.
- **M2 — richer capture.** `screencapture` covers window/full-screen/region; resampling (`maxEdge`,
  `maxWidth`) can go through `/usr/bin/sips`, and `-T`/`-t` options or ScreenCaptureKit would allow
  excluding the plugin's own layers the way Windows excludes its overlay.
- **M3 — permission onboarding.** Report which binary needs each grant and offer the
  `x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility` deep link in the
  refusal, instead of only naming the pane.
- **M4 — declare the platform's ladder.** Once AXPress exists, macOS has its own L2-like door:
  AXPress without cursor movement, CGEvent as L1. The disturbance ladder should be stated per
  platform rather than borrowed from Windows.
- **M5 — event-driven waits.** `wait` could use AX notifications instead of polling once M1 exists.

### Shared

- **S1 — one capability manifest.** `src/engine/darwin/capabilities.mjs` already feeds both the host
  pre-check and the worker; the same manifest could generate the contract's platform notes.
- **S2 — one refusal vocabulary, two engines.** `platform_unsupported` is the only code the preview
  added; every other refusal is the Windows code with the same next step.
