/*
  Counters kept while the engine runs. Reading them costs nothing; nothing in the engine depends on them.
  Residual motion: picture changes after the scroll has stopped (`rest`) or after the hand has (`gesture`).
  A stop counts once nothing has moved for 0.7 s.
*/
type Residual = { stops: number; withResidual: number; frames: number; maxFrames: number; maxMs: number };
const residual = (): Residual => ({ stops: 0, withResidual: 0, frames: 0, maxFrames: 0, maxMs: 0 });

export class Stats {
  tier = '';
  canvas = { w: 0, h: 0, dpr: 1 };
  frame = 0;
  goal = 0;
  shown = -1;
  /** refreshes while scrolling: exact frame on screen, or a sharp frame on the way to it */
  moving = { exact: 0, held: 0 };
  lagSum = 0;
  lagMax = 0;
  decoded = 0;
  dropped = 0;
  decodeMs = 0;
  renderMs = 0;
  bytes = 0;
  requests = 0;
  memoryBytes = 0;
  fps = 0;
  fpsLow = 0;
  longFrames = 0;
  firstFrameMs = 0;
  rest = residual();
  gesture = residual();
  private lastGoal = -1;
  private goalAt = 0;
  private inputAt = 0;
  private epScroll = { n: 0, last: 0, closed: true };
  private epInput = { n: 0, last: 0, closed: true };
  private windowStart = 0;
  private windowFrames = 0;
  private usual = 16.7;
  private movedInWindow = false;

  goalIs(frame: number, now: number) {
    if (frame === this.lastGoal) return;
    this.lastGoal = frame;
    this.goalAt = now;
    this.epScroll = { n: 0, last: 0, closed: false };
  }
  input(now: number) {
    this.inputAt = now;
    this.epInput = { n: 0, last: 0, closed: false };
  }
  /** the scroll has moved within the last 100 ms */
  scrolling(now: number) {
    return now - this.goalAt < 100;
  }
  shownChanged(now: number) {
    // 50 ms: three refreshes with the scroll still is a stop, not a gap between two scroll events
    if (this.goalAt && now - this.goalAt > 50) {
      this.epScroll.n++;
      this.epScroll.last = now;
    }
    if (this.inputAt && now - this.inputAt > 50) {
      this.epInput.n++;
      this.epInput.last = now;
    }
  }
  showed(exact: boolean, lag: number) {
    if (exact) this.moving.exact++;
    else this.moving.held++;
    this.lagSum += lag;
    if (lag > this.lagMax) this.lagMax = lag;
  }
  decodeTook(ms: number) {
    this.decoded++;
    this.decodeMs += (ms - this.decodeMs) * (this.decodeMs ? 0.15 : 1);
  }
  renderTook(ms: number) {
    this.renderMs += (ms - this.renderMs) * (this.renderMs ? 0.1 : 1);
  }
  downloaded(bytes: number) {
    this.bytes += bytes;
    this.requests++;
  }
  tick(now: number, dtMs: number, moving: boolean) {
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
    if (!this.epScroll.closed && now - this.goalAt > 700) this.close(this.epScroll, this.goalAt, this.rest);
    if (!this.epInput.closed && now - this.inputAt > 700 && now - this.goalAt > 700) this.close(this.epInput, this.inputAt, this.gesture);
  }
  /** share of the refreshes while scrolling with the exact frame on screen, and the mean lag in frames */
  shares() {
    const n = this.moving.exact + this.moving.held || 1;
    return { exact: this.moving.exact / n, held: this.moving.held / n, meanLag: this.lagSum / n };
  }
  /** start counting afresh (tests) */
  reset() {
    this.moving = { exact: 0, held: 0 };
    this.lagSum = 0;
    this.lagMax = 0;
    this.fpsLow = 0;
    this.longFrames = 0;
    this.rest = residual();
    this.gesture = residual();
  }
  private close(ep: { n: number; last: number; closed: boolean }, from: number, into: Residual) {
    ep.closed = true;
    into.stops++;
    if (!ep.n) return;
    into.withResidual++;
    into.frames += ep.n;
    into.maxFrames = Math.max(into.maxFrames, ep.n);
    into.maxMs = Math.max(into.maxMs, ep.last - from);
  }
}
