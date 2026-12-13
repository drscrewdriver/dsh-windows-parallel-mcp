// test/cross-window.test.mjs -- "snapshot with no hwnd" searches every window, and says what it read.
//
// The interesting failures are not "did it return elements". They are:
//   * a search that stops at the first unreadable window (one UIA-less game hides every other window);
//   * a cap that is applied per window instead of to the aggregate (six windows x the cap);
//   * an element with no hwnd (the caller cannot act on it and has to search again);
//   * an empty result that does not say whether it was "no match" or "the budget ran out".
// Each of those is one case below, driven through a fake client so no desktop is involved.
import { describe, expect, it } from 'vitest';
import { CROSS_WINDOW_MAX, NO_WINDOW, snapshotAcrossWindows } from '../lib/cross-window.mjs';

/** A fake worker: a window list, and a snapshot per hwnd (or a refusal for one of them). */
function fakeClient({ windows, elementsByHwnd = {}, refuseHwnd = '', perWindow = 3 }) {
  const requests = [];
  return {
    requests,
    async request(req) {
      requests.push(req);
      if (req.action === 'windows') return { ok: true, result: { windows } };
      if (req.action !== 'snapshot') throw new Error(`unexpected action ${req.action}`);
      if (req.hwnd === refuseHwnd) return { ok: false, refusal: 'no_uia', result: null };
      const named = elementsByHwnd[req.hwnd];
      const elements = named ?? Array.from({ length: perWindow }, (_, i) => ({ label: `${i + 1}`, name: `Button ${i + 1}`, controlType: 'Button' }));
      return { ok: true, result: { elements, total: elements.length, snapId: `snap-${req.hwnd}` } };
    },
  };
}

const seams = { refuseOutOfRange: (v, lo, hi, dflt) => (typeof v === 'number' && v >= lo && v <= hi ? v : dflt) };
const settings = { snapshotMaxElements: 300 };

const WINDOWS = [
  { hwnd: '0x1', title: 'Untitled - Notepad' },
  { hwnd: '0x2', title: 'example.test - Chrome' },
  { hwnd: '0x3', title: '   ' }, // untitled: skipped, because nobody can name it in a follow-up call
  { hwnd: '', title: 'no handle' },
];

describe('the search', () => {
  it('reads the window list once, then one snapshot per titled window', async () => {
    const client = fakeClient({ windows: WINDOWS, perWindow: 2 });
    const out = await snapshotAcrossWindows(client, {}, settings, seams);
    expect(client.requests.map((r) => r.action)).toEqual(['windows', 'snapshot', 'snapshot']);
    expect(client.requests.filter((r) => r.action === 'snapshot').map((r) => r.hwnd)).toEqual(['0x1', '0x2']);
    expect(out.count).toBe(4);
    expect(out.crossWindow.scanned).toBe(2);
    expect(out.crossWindow.requested).toBe(2);
    expect(out.total).toBe(4);
  });

  it('stamps every element with the window it came from', async () => {
    const client = fakeClient({ windows: WINDOWS, perWindow: 1 });
    const out = await snapshotAcrossWindows(client, {}, settings, seams);
    expect(out.elements[0]).toMatchObject({ hwnd: '0x1', windowTitle: 'Untitled - Notepad' });
    expect(out.elements[1]).toMatchObject({ hwnd: '0x2', windowTitle: 'example.test - Chrome' });
  });

  it('forwards the caller filter instead of post-filtering the aggregate', async () => {
    const client = fakeClient({ windows: WINDOWS, perWindow: 1 });
    await snapshotAcrossWindows(client, { find: 'Save', intent: 'find the save button' }, settings, seams);
    const snaps = client.requests.filter((r) => r.action === 'snapshot');
    // Each window is asked the same question: a post-filter would have spent the budget on elements the
    // caller never wanted, and would report `total` for the wrong set.
    for (const s of snaps) expect(s.find).toBe('Save');
    expect(snaps[0].intent).toBe('find the save button');
  });
});

describe('the budget', () => {
  it('applies the cap to the AGGREGATE, not per window', async () => {
    const client = fakeClient({ windows: WINDOWS, perWindow: 10 });
    const out = await snapshotAcrossWindows(client, { maxElements: 5 }, settings, seams);
    expect(out.count).toBe(5);
    expect(out.truncated).toBe(true);
    // The second window is asked only for what is left (0 after the first 5), so it is not even read.
    const snaps = client.requests.filter((r) => r.action === 'snapshot');
    expect(snaps.length).toBe(1);
  });

  it('asks each window only for the REMAINING budget', async () => {
    const client = fakeClient({ windows: WINDOWS, perWindow: 3 });
    await snapshotAcrossWindows(client, { maxElements: 4 }, settings, seams);
    const caps = client.requests.filter((r) => r.action === 'snapshot').map((r) => r.maxElements);
    expect(caps).toEqual([4, 1]);
  });

  it('stops after the window budget even when more windows exist', async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ hwnd: `0x${i + 1}`, title: `window ${i + 1}` }));
    const client = fakeClient({ windows: many, perWindow: 1 });
    const out = await snapshotAcrossWindows(client, {}, settings, seams);
    expect(client.requests.filter((r) => r.action === 'snapshot').length).toBe(CROSS_WINDOW_MAX);
    expect(out.crossWindow.requested).toBe(CROSS_WINDOW_MAX);
  });
});

describe('a window that cannot be read', () => {
  it('is skipped, named, and does not fail the search', async () => {
    const client = fakeClient({ windows: WINDOWS, refuseHwnd: '0x1', perWindow: 1 });
    const out = await snapshotAcrossWindows(client, {}, settings, seams);
    expect(out.ok).toBe(true);
    expect(out.count).toBe(1);
    const scanned = out.crossWindow.windows;
    expect(scanned[0]).toMatchObject({ hwnd: '0x1', matched: 0, refused: 'no_uia' });
    expect(scanned[1]).toMatchObject({ hwnd: '0x2', matched: 1 });
  });
});

describe('nothing to search', () => {
  it('refuses with no_hwnd when every window is untitled or handless', async () => {
    const client = fakeClient({ windows: [{ hwnd: '0x1', title: '' }, { hwnd: '', title: 'x' }] });
    await expect(snapshotAcrossWindows(client, {}, settings, seams)).rejects.toMatchObject({ refusal: NO_WINDOW });
    // It must not have tried to snapshot anything.
    expect(client.requests.filter((r) => r.action === 'snapshot')).toHaveLength(0);
  });
});
