import { TOUR, tourUrl, type Tier } from '@/content/tour';
import type { Sequence } from '@skytop/ultrasharp';

/** ModularDom's tour, described for the SkyTop UltraSharp engine (packages/skytop-ultrasharp) */
export const MODULARDOM_SEQUENCE: Sequence = {
  count: TOUR.count,
  // hd 2560×1440 (the desktop reference, 1440p) · md 1920×1080 · sp 1216×2160 for dense phones · sm 864×1536
  tiers: TOUR.tiers,
  url: (tier, frame) => tourUrl(tier as Tier, frame),
  map: TOUR.map,
  focus: { x: TOUR.focus },
};
