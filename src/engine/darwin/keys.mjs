// keys.mjs — wpm's key vocabulary, mapped to macOS virtual key codes (ANSI layout).
//
// WHY A TABLE AND NOT THE SYSTEM: the `key` contract names keys the way a model thinks about them
// ("Enter", "PageUp", "s", "F5"), while CGEventCreateKeyboardEvent wants a hardware virtual key code.
// Nothing on the machine answers "which code is Tab" without a keyboard layout, so the table is
// ours and it is deliberately explicit. Only the names the Windows contract already documents are
// accepted; a raw VK number (e.g. '0x0041') is NOT translated — a Windows virtual-key id has no
// macOS equivalent, and guessing one would press a different key than the caller asked for.
export const KEYCODES = Object.freeze({
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15,
  y: 16, t: 17, '1': 18, '2': 19, '3': 20, '4': 21, '6': 22, '5': 23, '=': 24, '9': 25, '7': 26,
  '-': 27, '8': 28, '0': 29, ']': 30, o: 31, u: 32, '[': 33, i: 34, p: 35, return: 36, l: 37,
  j: 38, "'": 39, k: 40, ';': 41, '\\': 42, ',': 43, '/': 44, n: 45, m: 46, '.': 47, tab: 48,
  space: 49, '`': 50, backspace: 51, escape: 53,
  left: 123, right: 124, down: 125, up: 126,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109,
  f11: 103, f12: 111, f13: 105, f14: 107, f15: 113, f16: 106, f17: 64, f18: 79, f19: 80, f20: 90,
  home: 115, pageup: 116, forwarddelete: 117, end: 119, pagedown: 121, help: 114,
});

/** Model-facing aliases -> the table key they mean. Case-insensitive on the way in. */
export const KEY_ALIASES = Object.freeze({
  enter: 'return', esc: 'escape', del: 'forwarddelete', delete: 'forwarddelete', insert: 'help',
  arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right', pgup: 'pageup', pgdn: 'pagedown',
  ' ': 'space', plus: '=', minus: '-',
});

/** Modifier names -> CGEvent flags. `Win` becomes Command: the Cmd key is the macOS chord key. */
export const MODIFIER_FLAGS = Object.freeze({
  ctrl: 0x40000, control: 0x40000, alt: 0x80000, option: 0x80000, shift: 0x20000,
  win: 0x100000, cmd: 0x100000, command: 0x100000, meta: 0x100000,
});

/**
 * @param {string} name @returns {{keycode: number, name: string}|null}
 * Returns null for anything the table does not know — the caller refuses rather than guessing.
 */
export function resolveKey(name) {
  let k = String(name ?? '').trim().toLowerCase();
  if (KEY_ALIASES[k]) k = KEY_ALIASES[k];
  if (Object.prototype.hasOwnProperty.call(KEYCODES, k)) return { keycode: KEYCODES[k], name: k };
  return null;
}

/**
 * @param {string[]} modifiers @returns {{flags: number, unknown: string[]}}
 * Unknown modifier names are REPORTED, never silently dropped: a Ctrl+S that quietly became an S is
 * a different keystroke than the one the caller asked for.
 */
export function modifierFlags(modifiers) {
  let flags = 0;
  const unknown = [];
  for (const m of Array.isArray(modifiers) ? modifiers : []) {
    const key = String(m).trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(MODIFIER_FLAGS, key)) flags |= MODIFIER_FLAGS[key];
    else if (key) unknown.push(String(m));
  }
  return { flags, unknown };
}
