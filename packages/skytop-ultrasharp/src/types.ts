/** One size of the frame sequence. Portrait sizes have h > w. */
export type Tier = { w: number; h: number };

/** What the tour is made of: everything specific to one website lives here, not in the engine. */
export type Sequence = {
  /** number of frames */
  count: number;
  /** the sizes the frames exist in, by name (e.g. { hd: {w:2560,h:1440}, sm: {w:864,h:1536} }) */
  tiers: Record<string, Tier>;
  /** where frame `frame` (0-based) of size `tier` is */
  url: (tier: string, frame: number) => string;
  /**
   * map[i]: frame i's place on the scroll, 0 → 1, increasing. Sets the speed of the tour along the
   * scroll (more scroll for a frame = slower there). Omit for evenly spaced frames.
   */
  map?: number[];
  /**
   * Framing when the screen's shape crops the picture (object-fit: cover): [frame, 0 → 1] keys,
   * interpolated. x: 0 left … 1 right; y: 0 top … 1 bottom. Default 0.5 / 0.5.
   */
  focus?: { x?: [number, number][]; y?: [number, number][] };
};

/** What the engine knows about the screen, to choose a size */
export type Screen = { cssW: number; cssH: number; dpr: number; portrait: boolean; memoryGB: number; saveData: boolean };

export type EngineOptions = {
  canvas: HTMLCanvasElement;
  sequence: Sequence;
  /** landscape reference quality: the tallest landscape size used (default 1440) */
  quality?: number;
  /** choose a size yourself (default: chooseTier) */
  pickTier?: (screen: Screen, tiers: Record<string, Tier>, quality: number) => string;
  /** memory for decoded frames, in MB (default: from the device, 160–400) */
  memoryMB?: number;
  /** cap on devicePixelRatio for the canvas (default 3) */
  maxDpr?: number;
  /** called once, when the first frame is on screen */
  onFirstFrame?: () => void;
};

export type Ready = { frame: number; w: number; h: number; bitmap: ImageBitmap };
