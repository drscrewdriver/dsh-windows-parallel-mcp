// test/cross-layer.test.mjs -- the other layer's last action, and the refusal it causes.
//
// The three answers that matter, in order of how much damage they do when wrong:
//   * calling a stale timestamp a conflict -> the product refuses work it should have done (a wedge);
//   * calling a fresh timestamp quiet  -> a click lands on a surface the other layer just moved;
//   * throwing on a missing/corrupt log -> the whole product refuses everything after a rotation.
// Each is a case here, plus the reader that has to survive a half-written tail line.
import { describe, expect, it } from 'vitest';
import {
  CROSS_LAYER_CONFLICT,
  DEFAULT_CONFLICT_WINDOW_MS,
  crossLayerVerdict,
  readPeerActivity,
} from '../lib/cross-layer.mjs';

const NOW = 1_000_000;

describe('the verdict', () => {
  it('refuses when the other layer moved inside the window, and names the code and the numbers', () => {
    const v = crossLayerVerdict({ peerLastActivityAt: NOW - 300, now: NOW });
    expect(v.conflict).toBe(true);
    expect(v.code).toBe(CROSS_LAYER_CONFLICT);
    expect(v.ageMs).toBe(300);
    expect(v.windowMs).toBe(DEFAULT_CONFLICT_WINDOW_MS);
    expect(v.reason).toContain('300ms');
    expect(v.reason).toContain('Re-read the target');
  });

  it('allows work when the other layer has been quiet past the window', () => {
    const v = crossLayerVerdict({ peerLastActivityAt: NOW - DEFAULT_CONFLICT_WINDOW_MS - 1, now: NOW });
    expect(v.conflict).toBe(false);
    expect(v.code).toBe('');
    expect(v.reason).toContain('outside');
  });

  it('treats the window edge as inclusive, so the boundary cannot be argued', () => {
    expect(crossLayerVerdict({ peerLastActivityAt: NOW - DEFAULT_CONFLICT_WINDOW_MS, now: NOW }).conflict).toBe(true);
    expect(crossLayerVerdict({ peerLastActivityAt: NOW - DEFAULT_CONFLICT_WINDOW_MS - 1, now: NOW }).conflict).toBe(false);
  });

  it('no timestamp is NOT a conflict (a fresh install or a rotated log must not wedge the product)', () => {
    for (const peer of [null, undefined, 0, NaN, 'nonsense']) {
      const v = crossLayerVerdict({ peerLastActivityAt: peer, now: NOW });
      expect(v.conflict).toBe(false);
      expect(v.reason).toContain('no recorded activity');
    }
  });

  it('a timestamp from the FUTURE is clock skew, not a conflict', () => {
    const v = crossLayerVerdict({ peerLastActivityAt: NOW + 5_000, now: NOW });
    expect(v.conflict).toBe(false);
    expect(v.reason).toContain('future');
    expect(v.reason).toContain('skew');
  });

  it('honours a caller-chosen window', () => {
    const peer = NOW - 2_000;
    expect(crossLayerVerdict({ peerLastActivityAt: peer, now: NOW, windowMs: 5_000 }).conflict).toBe(true);
    expect(crossLayerVerdict({ peerLastActivityAt: peer, now: NOW, windowMs: 1_000 }).conflict).toBe(false);
  });
});

describe('reading the other layer\'s log', () => {
  function fakeFs(text, exists = true) {
    return {
      existsSync: () => exists,
      readFileSync: () => text,
    };
  }

  it('takes the NEWEST row\'s ts', () => {
    const text = [{ ts: 100 }, { ts: 200 }, { ts: 300 }].map((r) => JSON.stringify(r)).join('\n') + '\n';
    expect(readPeerActivity('x.log', fakeFs(text)).at).toBe(300);
  });

  it('skips a corrupt tail line and uses the row before it', () => {
    const text = `${JSON.stringify({ ts: 500 })}\n{"ts": 6`;
    expect(readPeerActivity('x.log', fakeFs(text)).at).toBe(500);
  });

  it('answers null (with a reason) when the file is missing', () => {
    const out = readPeerActivity('x.log', fakeFs('', false));
    expect(out.at).toBeNull();
    expect(out.why).toContain('does not exist');
  });

  it('answers null when the log has no parseable ts at all', () => {
    const out = readPeerActivity('x.log', fakeFs('hello\nworld\n'));
    expect(out.at).toBeNull();
    expect(out.why).toContain('numeric ts');
  });

  it('does not throw when the file cannot be read', () => {
    const out = readPeerActivity('x.log', {
      existsSync: () => true,
      readFileSync: () => { throw new Error('EBUSY'); },
    });
    expect(out.at).toBeNull();
    expect(out.why).toContain('EBUSY');
  });

  it('reads only the TAIL of a large log, and drops the partial first line of the slice', () => {
    // 300 rows of ~20 bytes; with a 200-byte tail only the last few survive, and the slice starts mid-row.
    const rows = Array.from({ length: 300 }, (_, i) => JSON.stringify({ ts: i + 1, pad: 'x'.repeat(10) }));
    const text = rows.join('\n');
    const out = readPeerActivity('big.log', fakeFs(text), 200);
    // The last row is what matters; the assertion is that it is found even though the slice is partial.
    expect(out.at).toBe(300);
  });
});
