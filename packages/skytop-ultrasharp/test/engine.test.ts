import { beforeAll, describe, expect, it } from 'vitest';
import { UltraSharpEngine } from '../src/engine';
import { chooseTier } from '../src/tiers';
import { currentStop, stopProgress } from '../src/stops';
import type { Ready, Screen, Sequence } from '../src/types';

// the smallest DOM the engine touches, so the rules can be tested without a browser
beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  g.document ??= { addEventListener() {}, removeEventListener() {}, hidden: false };
  g.window ??= { devicePixelRatio: 1, innerHeight: 900 };
  g.navigator ??= { hardwareConcurrency: 4 };
});

const TIERS = { hd: { w: 2560, h: 1440 }, md: { w: 1920, h: 1080 }, sm: { w: 864, h: 1536 }, sp: { w: 1216, h: 2160 } };
const seq = (count = 100): Sequence => ({ count, tiers: TIERS, url: () => '' });
const canvas = () => {
  const drawn: number[] = [];
  const c = { clientWidth: 0, clientHeight: 0, width: 0, height: 0, getContext: () => ({ drawImage: (b: { f: number }) => drawn.push(b.f), imageSmoothingQuality: 'high' }) };
  return { c: c as unknown as HTMLCanvasElement, drawn };
};
/** an engine whose decoded frames are exactly `ready` */
function rig(ready: number[]) {
  const { c, drawn } = canvas();
  const e = new UltraSharpEngine({ canvas: c, sequence: seq() });
  const set = new Set(ready);
  const item = (f: number): Ready => ({ frame: f, w: 2560, h: 1440, bitmap: { f } as unknown as ImageBitmap });
  const src = {
    update() {},
    memoryBytes: () => 0,
    destroy() {},
    get: (f: number) => (set.has(f) ? item(f) : null),
    nearest: (f: number) => ([...set].sort((a, b) => Math.abs(a - f) - Math.abs(b - f))[0] ?? null) as number | null,
    between(a: number, b: number) {
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const c2 = [...set].filter((x) => x >= lo && x <= hi).sort((x, y) => Math.abs(x - b) - Math.abs(y - b));
      return c2.length ? item(c2[0]) : null;
    },
  };
  (src as unknown as { nearest: (f: number) => Ready | null }).nearest = (f: number) => {
    const n = [...set].sort((a, b) => Math.abs(a - f) - Math.abs(b - f))[0];
    return n === undefined ? null : item(n);
  };
  (e as unknown as { source: unknown; tier: string }).source = src;
  (e as unknown as { tier: string }).tier = 'hd';
  return { e, set, drawn };
}
const at = (e: UltraSharpEngine, frame: number) => {
  e.setProgress(e.progressOf(frame));
  e.step();
};

describe('frame on screen', () => {
  it('follows the scroll exactly when the frame is ready', () => {
    const { e } = rig([0, 10, 11, 12]);
    at(e, 0);
    for (const f of [10, 11, 12]) {
      at(e, f);
      expect(e.shown).toBe(f);
    }
  });
  it('never shows a frame past the scroll, nor one behind the picture', () => {
    const { e } = rig([0, 5, 18, 22]);
    at(e, 0);
    at(e, 10);
    expect(e.shown).toBe(5);
    at(e, 20); // 22 is closer to nothing behind; 18 is on the way
    expect(e.shown).toBe(18);
    at(e, 21);
    expect(e.shown).toBe(18); // 22 would overshoot, 5 would step back
  });
  it('after a stop, changes at most once, and only to the exact frame', () => {
    const { e, set } = rig([0, 18]);
    at(e, 0);
    at(e, 20);
    expect(e.shown).toBe(18);
    set.add(19); // a frame on the way arrives late: with the scroll still it is not shown
    at(e, 20);
    expect(e.shown).toBe(18);
    set.add(20);
    at(e, 20);
    expect(e.shown).toBe(20);
  });
  it('backwards works the same', () => {
    const { e } = rig([50, 40, 31, 29]);
    at(e, 50);
    at(e, 30);
    expect(e.shown).toBe(31);
  });
});

describe('scroll position → frame', () => {
  it('maps evenly without a map, and along the map with one', () => {
    const { c } = canvas();
    const e = new UltraSharpEngine({ canvas: c, sequence: seq(101) });
    expect(e.frameAt(0.5)).toBe(50);
    const m = new UltraSharpEngine({ canvas: c, sequence: { ...seq(3), map: [0, 0.8, 1] } });
    expect(m.frameAt(0.5)).toBe(1);
    expect(m.progressOf(1)).toBe(0.8);
  });
});

describe('size choice', () => {
  const s = (o: Partial<Screen>): Screen => ({ cssW: 1440, cssH: 900, dpr: 1, portrait: false, memoryGB: 8, saveData: false, ...o });
  it('landscape: the reference quality', () => {
    expect(chooseTier(s({}), TIERS, 1440)).toBe('hd');
    expect(chooseTier(s({}), TIERS, 1080)).toBe('md');
  });
  it('portrait: as wide as the screen’s pixels, no wider', () => {
    expect(chooseTier(s({ cssW: 393, cssH: 852, dpr: 3, portrait: true }), TIERS, 1440)).toBe('sp');
    expect(chooseTier(s({ cssW: 360, cssH: 780, dpr: 1.5, portrait: true }), TIERS, 1440)).toBe('sm');
    expect(chooseTier(s({ cssW: 412, cssH: 915, dpr: 2, portrait: true }), TIERS, 1440)).toBe('sp');
  });
  it('a 4:3 picture in a square phone frame: the size that fills it', () => {
    const FA = { lg: { w: 1660, h: 1244 }, sm: { w: 1080, h: 810 } };
    expect(chooseTier(s({ cssW: 355, cssH: 355, dpr: 3 }), FA, 1440)).toBe('lg');
    expect(chooseTier(s({ cssW: 300, cssH: 300, dpr: 2 }), FA, 1440)).toBe('sm');
    expect(chooseTier(s({ cssW: 1300, cssH: 900, dpr: 1 }), FA, 1440)).toBe('lg');
  });
  it('saving data or little memory: the smallest', () => {
    expect(chooseTier(s({ saveData: true }), TIERS, 1440)).toBe('md');
    expect(chooseTier(s({ cssW: 393, cssH: 852, dpr: 3, portrait: true, memoryGB: 2 }), TIERS, 1440)).toBe('sm');
  });
});

describe('stops', () => {
  const stops = [
    { id: 'a', from: 0, to: 0.2 },
    { id: 'b', from: 0.4, to: 0.6 },
  ];
  it('local progress and current stop', () => {
    expect(stopProgress(0.5, stops[1])).toBeCloseTo(0.5);
    expect(currentStop(0.3, stops)).toBe(0);
    expect(currentStop(0.45, stops)).toBe(1);
  });
});
