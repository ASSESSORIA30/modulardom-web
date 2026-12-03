import type { Screen, Tier } from './types';

/** what this device says about itself (Safari says little: assume a middling machine) */
export function readScreen(cssW: number, cssH: number): Screen {
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean; effectiveType?: string } };
  const conn = nav.connection;
  return {
    cssW,
    cssH,
    dpr: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
    portrait: cssW / cssH <= 0.68,
    memoryGB: nav.deviceMemory ?? 4,
    saveData: !!conn?.saveData || /2g|3g/.test(conn?.effectiveType ?? ''),
  };
}

/**
 * The default choice of size.
 *   landscape  the tallest landscape size not above `quality` (the reference quality, 1440 by default)
 *   portrait   the smallest portrait size at least as wide as the screen's device pixels, so a
 *              dense phone gets a sharp picture and a modest one does not decode more than it can show
 *   either     data saver, a slow line or ≤ 2 GB of memory: the smallest size of that orientation
 */
export function chooseTier(s: Screen, tiers: Record<string, Tier>, quality: number): string {
  const all = Object.entries(tiers);
  const same = all.filter(([, t]) => t.h > t.w === s.portrait);
  const pool = same.length ? same : all;
  const byW = [...pool].sort((a, b) => a[1].w - b[1].w);
  if (s.saveData || s.memoryGB <= 2) return byW[0][0];
  if (s.portrait) {
    const need = Math.min(s.cssW * s.dpr, 4096);
    return (byW.find(([, t]) => t.w >= need * 0.95) ?? byW[byW.length - 1])[0];
  }
  const fit = byW.filter(([, t]) => t.h <= quality);
  return (fit.length ? fit[fit.length - 1] : byW[0])[0];
}

/** memory for decoded frames: enough for a run ahead of the camera, within what the device can spare */
export function defaultMemoryMB(s: Screen): number {
  if (s.portrait) return s.memoryGB >= 4 ? 220 : 140;
  return s.memoryGB >= 8 ? 400 : s.memoryGB >= 4 ? 300 : 160;
}
