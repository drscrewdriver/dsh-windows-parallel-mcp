// test/pixel-effect.test.mjs -- the three answers, and the boundaries between them.
//
// The module exists so a surface with no a11y control can still report an effect. Every way that report
// can lie is a case here: calling noise a change (a caret blink reported as "applied"), calling a change
// noise (a real toggle reported as "nothing happened"), and comparing frames that cannot be compared
// (one capture, mismatched sizes, a one-pixel region where any difference is 100%).
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHANGED_AT,
  DEFAULT_NOISE_AT,
  describePixelEffect,
  pixelEffect,
} from '../lib/pixel-effect.mjs';

/** A frame of `width*height` pixels, all `value`, RGBA. */
function frame(width, height, value = 0) {
  const buf = Buffer.alloc(width * height * 4, value);
  // Alpha opaque: a fully transparent frame would be "the same" no matter what the colour channels say.
  for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
  return buf;
}

/** Paint one pixel. */
function setPixel(buf, width, x, y, [r, g, b, a = 255]) {
  const i = (y * width + x) * 4;
  buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = a;
  return buf;
}

const SIZE = { width: 40, height: 25 }; // 1000 px: one changed pixel is 0.1%

describe('unchanged', () => {
  it('identical frames report unchanged with no bounds', () => {
    const a = frame(SIZE.width, SIZE.height, 10);
    const v = pixelEffect(a, Buffer.from(a), SIZE);
    expect(v.verdict).toBe('unchanged');
    expect(v.changedPixels).toBe(0);
    expect(v.bounds).toBeNull();
    expect(v.reason).toContain('no pixel differs');
  });

  it('differences inside the channel tolerance are not differences', () => {
    // Capture noise: every pixel off by a few levels. 0.4% of pixels "different" would be a false change.
    const a = frame(SIZE.width, SIZE.height, 100);
    const b = frame(SIZE.width, SIZE.height, 103);
    const v = pixelEffect(a, b, SIZE, { channelTolerance: 8 });
    expect(v.verdict).toBe('unchanged');
    expect(v.maxDelta).toBe(3);
  });
});

describe('changed', () => {
  it('a real redraw past the threshold reports changed, with the region it happened in', () => {
    const a = frame(SIZE.width, SIZE.height, 0);
    const b = Buffer.from(a);
    // A 10x10 block: 100 px = 10% of the frame.
    for (let y = 5; y < 15; y += 1) for (let x = 5; x < 15; x += 1) setPixel(b, SIZE.width, x, y, [255, 255, 255]);
    const v = pixelEffect(a, b, SIZE);
    expect(v.verdict).toBe('changed');
    expect(v.changedPixels).toBe(100);
    expect(v.ratio).toBeCloseTo(0.1, 6);
    expect(v.bounds).toEqual({ x: 5, y: 5, w: 10, h: 10 });
    expect(v.maxDelta).toBe(255);
  });

  it('counts a change in ONE channel: a red-only toggle is a change on screen', () => {
    const a = frame(20, 20, 0);
    const b = Buffer.from(a);
    for (let y = 0; y < 20; y += 1) for (let x = 0; x < 10; x += 1) setPixel(b, 20, x, y, [200, 0, 0]);
    const v = pixelEffect(a, b, { width: 20, height: 20 });
    expect(v.verdict).toBe('changed');
    expect(v.maxDelta).toBe(200);
  });
});

describe('noise and the undecidable middle', () => {
  it('a caret-sized flicker BELOW the noise floor is unchanged', () => {
    const a = frame(SIZE.width, SIZE.height, 0);
    const b = Buffer.from(a);
    setPixel(b, SIZE.width, 3, 3, [255, 255, 255]); // 1 px of 1000 = 0.1% ... above the default noise floor
    const v = pixelEffect(a, b, SIZE, { noiseAt: 0.002, changedAt: 0.01 });
    expect(v.verdict).toBe('unchanged');
    expect(v.reason).toContain('noise floor');
  });

  it('a flicker BETWEEN the two thresholds is undecidable, not "applied"', () => {
    const a = frame(SIZE.width, SIZE.height, 0);
    const b = Buffer.from(a);
    setPixel(b, SIZE.width, 3, 3, [255, 255, 255]); // 0.1%: above 0.02% noise, below 0.2% change
    const v = pixelEffect(a, b, SIZE);
    expect(DEFAULT_NOISE_AT).toBeLessThan(DEFAULT_CHANGED_AT);
    expect(v.verdict).toBe('undecidable');
    expect(v.changedPixels).toBe(1);
    expect(v.reason).toContain('caret');
  });

  it('the boundary is inclusive at the top and exclusive below', () => {
    const size = { width: 100, height: 100 }; // 10_000 px; 0.2% = 20 px
    const a = frame(size.width, size.height, 0);
    const b = Buffer.from(a);
    for (let i = 0; i < 20; i += 1) setPixel(b, size.width, i, 0, [255, 255, 255]);
    expect(pixelEffect(a, b, size, { noiseAt: 0.0001, changedAt: 0.002 }).verdict).toBe('changed');
    expect(pixelEffect(a, b, size, { noiseAt: 0.0001, changedAt: 0.0021 }).verdict).toBe('undecidable');
  });
});

describe('frames that cannot be compared', () => {
  it('mismatched buffer sizes are undecidable and say the byte counts', () => {
    const v = pixelEffect(Buffer.alloc(8), Buffer.alloc(16), { width: 4, height: 4 });
    expect(v.verdict).toBe('undecidable');
    expect(v.reason).toContain('before=8 after=16');
  });

  it('THE SAME BUFFER twice is not evidence of "no change"', () => {
    const a = frame(10, 10);
    const v = pixelEffect(a, a, { width: 10, height: 10 });
    expect(v.verdict).toBe('undecidable');
    expect(v.reason).toContain('same buffer');
  });

  it('a region too small to mean anything is undecidable', () => {
    expect(pixelEffect(frame(1, 1), frame(1, 1), { width: 1, height: 1 }).verdict).toBe('undecidable');
    expect(pixelEffect(frame(4, 4), frame(4, 4), { width: 4, height: 4 }).verdict).toBe('unchanged');
  });

  it('a frame with no size is undecidable rather than a crash', () => {
    expect(pixelEffect(Buffer.alloc(0), Buffer.alloc(0), {}).verdict).toBe('undecidable');
  });
});

describe('the line a tool result carries', () => {
  it('names the verdict, the count and the region', () => {
    const a = frame(SIZE.width, SIZE.height, 0);
    const b = Buffer.from(a);
    for (let y = 0; y < 5; y += 1) for (let x = 0; x < 10; x += 1) setPixel(b, SIZE.width, x, y, [255, 255, 255]);
    const line = describePixelEffect(pixelEffect(a, b, SIZE));
    expect(line).toContain('pixelEffect=changed');
    expect(line).toContain('50/1000');
    expect(line).toContain('bounds=0,0 10x5');
  });

  it('keeps the percentage precise enough to show why it is undecidable', () => {
    // 50x50 = 2500 px, so one changed pixel is 0.04%: above the 0.02% noise floor and below the 0.2%
    // change threshold -- the undecidable band, and the percentage is the whole explanation.
    const a = frame(50, 50, 0);
    const b = Buffer.from(a);
    setPixel(b, 50, 1, 1, [255, 255, 255]);
    const v = pixelEffect(a, b, { width: 50, height: 50 });
    expect(v.verdict).toBe('undecidable');
    // A "0.0%" rendering would hide the whole reason for the third answer.
    expect(describePixelEffect(v)).toContain('0.04%');
  });
});
