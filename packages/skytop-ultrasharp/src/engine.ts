import { FrameSource } from './source';
import { Stats } from './stats';
import { chooseTier, defaultMemoryMB, readScreen } from './tiers';
import type { EngineOptions, Ready, Sequence } from './types';

/*
  SkyTop UltraSharp Engine — a frame sequence on a canvas, tied exactly to the scroll.

  Direct   The frame is the scroll position, read every refresh. No spring, no easing, no inertia
           of its own: the page's scrolling (and the platform's momentum on a trackpad or a finger)
           is the only motion.
  Sharp    Only full-resolution frames are drawn. There are no low-resolution stand-ins.
  Strict   While the scroll moves, the picture only advances towards the scroll's frame: never past
           it, never back. When the scroll stops, only the exact frame may replace the picture, so
           it changes at most once after a stop, and not at all when that frame was ready in time
           (it is decoded first, for exactly that reason).
*/

export class UltraSharpEngine {
  /** scroll position on the tour, 0 → 1 */
  p = 0;
  /** the frame the scroll names */
  frame = 0;
  /** the frame on the canvas */
  shown = -1;
  /** name of the size in use */
  tier = '';
  readonly stats = new Stats();
  /** kept for drop-in compatibility with engines that had low-resolution stand-ins: always false */
  readonly shownProxy = false;
  private source: FrameSource | null = null;
  private ctx: CanvasRenderingContext2D;
  private dir: 1 | -1 = 1;
  private speed = 0;
  private still = false;
  private dirty = true;
  private first = false;
  private dead = false;
  private hidden = false;
  private drawnKey = '';
  private last = 0;
  private portrait = false;
  private readonly born = typeof performance !== 'undefined' ? performance.now() : 0;
  private readonly seq: Sequence;
  private readonly onVisibility = () => {
    this.hidden = document.hidden;
    if (!this.hidden) this.dirty = true;
  };

  constructor(private opts: EngineOptions) {
    this.seq = opts.sequence;
    this.ctx = opts.canvas.getContext('2d', { alpha: false })!;
    document.addEventListener('visibilitychange', this.onVisibility);
    this.resize();
  }

  /* —— the scroll —— */

  /** where the scroll is on the tour, 0 → 1. Call every refresh (or on every scroll), then step(). */
  setProgress(p: number) {
    this.p = Math.min(1, Math.max(0, p));
  }
  /** same as setProgress (drop-in name) */
  setTarget(p: number) {
    this.setProgress(p);
  }
  /** jump without anything in between (first paint, deep links) */
  snap(p: number) {
    this.setProgress(p);
    this.dirty = true;
  }
  /** tell the engine the visitor is scrolling by hand (counters only) */
  setInput(_kind?: 'wheel' | 'touch') {
    this.stats.input(performance.now());
  }

  /** frame at tour progress p (0 → 1) */
  frameAt(p: number): number {
    const { map, count } = this.seq;
    if (!map) return Math.round(Math.min(1, Math.max(0, p)) * (count - 1));
    let lo = 0;
    let hi = map.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (map[mid] < p) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 && p - map[lo - 1] < map[lo] - p ? lo - 1 : lo;
  }
  /** tour progress (0 → 1) where a frame is */
  progressOf(frame: number): number {
    const f = Math.min(Math.max(frame, 0), this.seq.count - 1);
    return this.seq.map ? this.seq.map[f] : f / Math.max(1, this.seq.count - 1);
  }

  /** advance one refresh. dt is accepted for drop-in compatibility; the direct engine does not need it. */
  step(_dt?: number) {
    if (this.dead || this.hidden) return;
    const now = performance.now();
    const f = this.frameAt(this.p);
    const moving = f !== this.frame;
    if (moving) {
      const dt = this.last ? Math.max((now - this.last) / 1000, 0.004) : 0.016;
      this.speed += (Math.abs(f - this.frame) / dt - this.speed) * 0.3;
      this.dir = f > this.frame ? 1 : -1;
      this.frame = f;
      this.dirty = true;
    } else if (this.speed !== 0 && !this.stats.scrolling(now)) {
      this.speed = 0;
      this.dirty = true;
    }
    this.still = !moving;
    this.stats.goalIs(f, now);
    this.stats.tick(now, this.last ? now - this.last : 16.7, moving);
    this.last = now;
    this.stats.frame = this.stats.goal = f;
    if (!this.source) return;
    this.source.update({ frame: f, dir: this.dir, speed: this.speed });
    if (this.dirty) this.draw(now);
    if ((moving || this.stats.scrolling(now)) && this.shown >= 0) this.stats.showed(this.shown === f, Math.abs(this.shown - f));
  }

  /* —— the canvas —— */

  /** call when the canvas changes size (a ResizeObserver on it is enough) */
  resize() {
    const { canvas } = this.opts;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const screen = readScreen(w, h);
    const quality = this.opts.quality ?? 1440;
    const tier = (this.opts.pickTier ?? chooseTier)(screen, this.seq.tiers, quality);
    if (tier !== this.tier || screen.portrait !== this.portrait || !this.source) {
      // another size (a phone turned, a window dragged across the line): start that size afresh
      this.source?.destroy();
      this.portrait = screen.portrait;
      this.tier = tier;
      this.source = new FrameSource(this.seq, tier, this.opts.memoryMB ?? defaultMemoryMB(screen), this.stats, (frame) => {
        if (Math.abs(frame - this.frame) <= 12 || !this.first) this.dirty = true;
      });
      this.shown = -1;
      this.stats.tier = tier;
    }
    const src = this.seq.tiers[tier];
    const dpr = Math.min(screen.dpr, this.opts.maxDpr ?? 3);
    // every device pixel the screen has, but never more canvas pixels than the picture can fill
    const scale = Math.min(dpr, Math.max(src.w / w, src.h / h, 1));
    const cw = Math.round(w * scale);
    const ch = Math.round(h * scale);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    this.stats.canvas = { w: cw, h: ch, dpr: screen.dpr };
    this.drawnKey = '';
    this.dirty = true;
  }

  private choose(): Ready | null {
    const src = this.source!;
    if (this.shown < 0) return src.nearest(this.frame);
    if (this.frame === this.shown) return null;
    // still: only the exact frame. moving: the best frame between the picture and the scroll.
    return this.still ? src.get(this.frame) : src.between(this.shown, this.frame);
  }

  private draw(now: number) {
    const got = this.choose();
    this.dirty = this.shown !== this.frame;
    if (!got) return;
    this.dirty = got.frame !== this.frame;
    const { ctx } = this;
    const { canvas } = this.opts;
    const key = `${got.frame}|${canvas.width}x${canvas.height}`;
    if (key === this.drawnKey) return;
    this.drawnKey = key;
    const t0 = performance.now();
    const cw = canvas.width;
    const ch = canvas.height;
    const scale = Math.max(cw / got.w, ch / got.h);
    const sw = cw / scale;
    const sh = ch / scale;
    const fx = this.focus('x', got.frame);
    const fy = this.focus('y', got.frame);
    const sx = Math.min(Math.max(got.w * fx - sw / 2, 0), got.w - sw);
    const sy = Math.min(Math.max(got.h * fy - sh / 2, 0), got.h - sh);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(got.bitmap, sx, sy, sw, sh, 0, 0, cw, ch);
    this.stats.renderTook(performance.now() - t0);
    if (got.frame !== this.shown && this.shown >= 0) this.stats.shownChanged(now);
    this.shown = got.frame;
    this.stats.shown = got.frame;
    this.stats.memoryBytes = this.source!.memoryBytes();
    if (!this.first) {
      this.first = true;
      this.stats.firstFrameMs = performance.now() - this.born;
      this.opts.onFirstFrame?.();
    }
  }

  /** framing point for a frame, 0 → 1; portrait sizes are already cut round the subject horizontally */
  private focus(axis: 'x' | 'y', frame: number): number {
    if (axis === 'x' && this.portrait && this.seq.tiers[this.tier].h > this.seq.tiers[this.tier].w) return 0.5;
    const k = this.seq.focus?.[axis];
    if (!k?.length) return 0.5;
    if (frame <= k[0][0]) return k[0][1];
    for (let i = 1; i < k.length; i++) {
      if (frame <= k[i][0]) return k[i - 1][1] + ((k[i][1] - k[i - 1][1]) * (frame - k[i - 1][0])) / (k[i][0] - k[i - 1][0]);
    }
    return k[k.length - 1][1];
  }

  destroy() {
    this.dead = true;
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.source?.destroy();
  }
}
