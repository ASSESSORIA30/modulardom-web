/* Counters the engines keep while they run. Reading them costs nothing; only the test page shows them. */
export class TourStats {
  engine = '';
  requested = '';
  fallback = '';
  source = '';
  renderer = '';
  gpu = '';
  canvas = { w: 0, h: 0, dpr: 1 };
  frame = 0;
  goal = 0;
  shown = -1;
  /** frames put on screen, by what they were */
  drawn = { exact: 0, held: 0, proxy: 0 };
  /** the same, counted only while the camera was moving */
  moving = { exact: 0, held: 0, proxy: 0 };
  /** frames decoded and thrown away without ever being shown */
  dropped = 0;
  decoded = 0;
  decodeMs = 0;
  renderMs = 0;
  bytes = 0;
  requests = 0;
  memoryBytes = 0;
  fps = 0;
  /** the slowest second so far, once the camera has moved */
  fpsLow = 0;
  /** screen refreshes that took more than 1.5× the usual */
  longFrames = 0;
  refreshes = 0;
  /** how far behind the camera the picture was, in frames: mean and worst, while moving */
  lagSum = 0;
  lagMax = 0;
  firstFrameMs = 0;
  private windowStart = 0;
  private windowFrames = 0;
  private usual = 16.7;
  private movedInWindow = false;

  decodeTook(ms: number, frames = 1) {
    this.decoded += frames;
    this.decodeMs += (ms / frames - this.decodeMs) * (this.decodeMs ? 0.15 : 1);
  }
  renderTook(ms: number) {
    this.renderMs += (ms - this.renderMs) * (this.renderMs ? 0.1 : 1);
  }
  downloaded(bytes: number) {
    this.bytes += bytes;
    this.requests++;
  }
  /** once per screen refresh */
  tick(now: number, dtMs: number, moving: boolean) {
    this.refreshes++;
    if (dtMs < 100) {
      this.usual += (Math.min(dtMs, this.usual * 1.2) - this.usual) * 0.02;
      if (moving && dtMs > this.usual * 1.5) this.longFrames++;
    }
    if (!this.windowStart) this.windowStart = now;
    this.windowFrames++;
    this.movedInWindow ||= moving;
    if (now - this.windowStart >= 1000) {
      this.fps = (this.windowFrames * 1000) / (now - this.windowStart);
      if (this.movedInWindow && (this.fpsLow === 0 || this.fps < this.fpsLow)) this.fpsLow = this.fps;
      this.windowStart = now;
      this.windowFrames = 0;
      this.movedInWindow = false;
    }
  }
  showed(kind: 'exact' | 'held' | 'proxy', moving: boolean, lag: number) {
    this.drawn[kind]++;
    if (moving) {
      this.moving[kind]++;
      this.lagSum += lag;
      if (lag > this.lagMax) this.lagMax = lag;
    }
  }
  /** share of the frames shown while moving that were sharp and exact, sharp but a neighbour, or a soft proxy */
  shares() {
    const m = this.moving;
    const n = m.exact + m.held + m.proxy || 1;
    return { exact: m.exact / n, held: m.held / n, proxy: m.proxy / n, meanLag: this.lagSum / n };
  }
}
