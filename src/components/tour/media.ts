import { TOUR, TOUR_VERSION, tourUrl, type Tier } from '@/content/tour';
import type { TourMedia } from '@/lib/scrolltour/types';

/** ModularDom's tour, described for the scrolltour engines (src/lib/scrolltour) */
export const VIDEO_VERSION = 1;
export const MODULARDOM_TOUR: TourMedia = {
  count: TOUR.count,
  map: TOUR.map,
  focus: TOUR.focus,
  images: {
    tiers: TOUR.tiers,
    url: (tier, frame) => tourUrl(tier as Tier, frame),
    // phones get the portrait cut; landscape gets 1920 or 2560 (there are no 4K stills: see docs/tour-ultrasharp.md)
    pick: (quality, portrait) => (portrait ? 'sm' : quality >= 1440 ? 'hd' : 'md'),
  },
  video: {
    manifestUrl: `/tourv/manifest.json?v=${VIDEO_VERSION}`,
    segmentUrl: (variant, segment) => `/tourv/${variant}/${String(segment).padStart(3, '0')}.bin?v=${VIDEO_VERSION}`,
  },
};
export { TOUR_VERSION };
