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
 *   desktop    (a landscape canvas at least 1024 px wide) the tallest landscape size not above
 *              `quality`: the reference quality, 1440 by default
 *   elsewhere  the smallest size that fills the canvas without enlarging the picture (object-fit:
 *              cover, device pixels), so a dense phone gets a sharp picture and a modest one does
 *              not decode more than it can show; the largest if none fills it
 *   always     portrait canvases use portrait sizes when there are any; data saver, a slow line or
 *              ≤ 2 GB of memory: the smallest size
 */
export function chooseTier(s: Screen, tiers: Record<string, Tier>, quality: number): string {
  const all = Object.entries(tiers);
  const same = all.filter(([, t]) => t.h > t.w === s.portrait);
  const pool = same.length ? same : all;
  // `quality` caps landscape sizes only (it is a desktop height)
  const capped = pool.filter(([, t]) => t.h > t.w || t.h <= quality);
  const byArea = [...(capped.length ? capped : pool)].sort((a, b) => a[1].w * a[1].h - b[1].w * b[1].h);
  if (s.saveData || s.memoryGB <= 2) return byArea[0][0];
  if (!s.portrait && s.cssW >= 1024) {
    const land = byArea.filter(([, t]) => t.w >= t.h);
    if (land.length) return land[land.length - 1][0];
  }
  const w = s.cssW * s.dpr;
  const h = s.cssH * s.dpr;
  const fills = byArea.find(([, t]) => Math.max(w / t.w, h / t.h) <= 1.05);
  return (fills ?? byArea[byArea.length - 1])[0];
}

/** memory for decoded frames: enough for a run ahead of the camera, within what the device can spare */
export function defaultMemoryMB(s: Screen): number {
  if (s.portrait) return s.memoryGB >= 4 ? 220 : 140;
  return s.memoryGB >= 8 ? 400 : s.memoryGB >= 4 ? 300 : 160;
}
