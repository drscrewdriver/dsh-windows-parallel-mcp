// shot.mjs — the two pure pieces of the darwin screenshot path: PNG dimensions without an image
// library, and the in-memory shot registry that turns image pixels back into screen points.

/**
 * Width and height from a PNG's IHDR chunk. Returns null for anything that is not a PNG — the
 * caller reports that as a failed capture rather than inventing a size.
 * @param {Uint8Array} buf @returns {{width: number, height: number}|null}
 */
export function pngSize(buf) {
  if (!buf || buf.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i += 1) if (buf[i] !== sig[i]) return null;
  if (buf[12] !== 0x49 || buf[13] !== 0x48 || buf[14] !== 0x44 || buf[15] !== 0x52) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const width = dv.getUint32(16, false);
  const height = dv.getUint32(20, false);
  if (!(width > 0) || !(height > 0)) return null;
  return { width, height };
}

/**
 * The shots one worker generation holds. `screenRect` is in screen points (left/top/right/bottom),
 * `imageSize` in image pixels, so scale = imageWidth / (right - left). A shotId this registry no
 * longer holds is refused by the caller with stale_screenshot — never reinterpreted.
 */
export class ShotRegistry {
  /** @param {{keep?: number}} [options] */
  constructor(options = {}) {
    this.keep = Math.max(1, Math.min(200, Number(options.keep) || 10));
    /** @type {Map<string, any>} */
    this.shots = new Map();
  }

  /** @param {any} shot */
  add(shot) {
    this.shots.set(shot.shotId, shot);
    while (this.shots.size > this.keep) {
      const oldest = this.shots.keys().next().value;
      this.shots.delete(oldest);
    }
    return shot;
  }

  /** @param {string} shotId @returns {any|null} */
  get(shotId) {
    return this.shots.get(String(shotId)) || null;
  }

  /**
   * image pixel -> screen point, using the scale the screenshot itself reported.
   * @param {string} shotId @param {number} x @param {number} y
   * @returns {{ok: true, x: number, y: number, shot: any}|{ok: false, stale: true, reason: string}}
   */
  toScreen(shotId, x, y) {
    if (!shotId) return { ok: false, stale: true, reason: 'space="image" needs a shotId: image coordinates only exist relative to a capture' };
    const shot = this.shots.get(String(shotId));
    if (!shot) {
      return { ok: false, stale: true, reason: `shotId '${shotId}' is not a screenshot this worker still holds (the retention policy keeps the newest shotsKeep); take a new screenshot` };
    }
    const scale = Number(shot.scale);
    if (!(scale > 0)) return { ok: false, stale: true, reason: `shotId '${shotId}' has a non-positive scale (${shot.scale})` };
    return {
      ok: true,
      x: shot.screenRect.left + Math.round(x / scale),
      y: shot.screenRect.top + Math.round(y / scale),
      shot,
    };
  }
}
