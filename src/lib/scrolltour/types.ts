/*
  scrolltour — a scroll-driven camera over a frame sequence, kept sharp while it moves.

  Nothing here knows about ModularDom: a tour is described by a TourMedia object (how many frames,
  where each one sits along the camera's travel, where its pictures and videos are) and driven by
  two numbers, the scroll position and the time. See docs/scrolltour.md.
*/

/** what a tour is made of */
export type TourMedia = {
  /** frames in the tour */
  count: number;
  /** map[i]: frame i's place on a 0 → 1 line of even camera travel (omit for evenly spaced frames) */
  map?: number[];
  /** [frame, x]: where the subject is (0 → 1), for screens that crop a landscape picture */
  focus?: [number, number][];
  /** one still per frame, in one or more sizes */
  images: {
    tiers: Record<string, { w: number; h: number }>;
    url: (tier: string, frame: number) => string;
    /** which tier to use for a quality, landscape and portrait */
    pick: (quality: Quality, portrait: boolean) => string;
  };
  /** the same frames as short-GOP video segments (scripts/build-tour-video.mjs), for WebCodecs */
  video?: { manifestUrl: string; segmentUrl: (variant: string, segment: number) => string };
};

export type Quality = 1080 | 1440 | 2160;
export type EngineKind = 'canvas' | 'webgl' | 'webcodecs';
/**
 * How the camera follows the scroll.
 *   direct  the frame is the scroll position, every refresh. No smoothing of any kind.
 *   soft    a critically damped follow settling in about 50 ms: rounds off a coarse mouse wheel, nothing more
 *   spring  the original follow (settles in 150–250 ms)
 */
export type Motion = 'direct' | 'soft' | 'spring';

/** where the camera is and where it is going */
export type Camera = {
  frame: number;
  goal: number;
  dir: 1 | -1;
  speed: number;
  /** the exact frame (and the next ones in the direction of travel) before anything further ahead */
  strict?: boolean;
};

/** a decoded frame, ready to be drawn */
export type Ready = { frame: number; w: number; h: number; portrait: boolean; bitmap?: ImageBitmap; texture?: WebGLTexture };

/** something that can have sharp frames ready round the camera */
export interface FrameSource {
  /** e.g. "AVIF 2560×1440" or "H.264 2560×1440, hardware" */
  label: string;
  size: { w: number; h: number };
  portrait: boolean;
  /** called often: keep the right frames loading and decoding */
  update(cam: Camera): void;
  /** the ready frame closest to `frame`, or null if none is */
  nearest(frame: number): Ready | null;
  /** the ready frame between a and b (both included) that is closest to b, or null */
  between(a: number, b: number): Ready | null;
  memoryBytes(): number;
  destroy(): void;
}

export interface Presenter {
  readonly name: string;
  draw(item: Ready, focusX: number): void;
  destroy(): void;
}

/** what Tour.tsx needs from an engine: the production engine and these three all fit */
export interface TourEngineLike {
  p: number;
  frame: number;
  shown: number;
  shownProxy: boolean;
  tier: string;
  setInput(kind: 'wheel' | 'touch'): void;
  resize(): void;
  setTarget(p: number): void;
  snap(p: number): void;
  step(dt: number): void;
  destroy(): void;
}
