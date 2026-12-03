import type { Stats } from './stats';
import type { Ready, Sequence } from './types';

/*
  The frames of one size: downloaded round the camera, decoded ahead of it into bitmaps (off the
  main thread with createImageBitmap), kept within a memory budget.

  Only full pictures exist here. When the camera moves faster than the decoders, every 2nd, 4th …
  frame ahead is prepared, and the exact frame and the next three come first, so that wherever
  the scroll stops, its frame is the one most likely to be ready.
*/

export type Cam = { frame: number; dir: 1 | -1; speed: number };
type Item = Ready & { seen: boolean };

/** how far ahead of the camera compressed frames are fetched, at most */
const FETCH_AHEAD = 200;
const CORES = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;

export class FrameSource {
  readonly size: { w: number; h: number };
  private blobs = new Map<number, Blob>();
  private asked = new Set<number>();
  private loading = 0;
  private ready = new Map<number, Item>();
  private decoding = new Set<number>();
  private cam: Cam = { frame: 0, dir: 1, speed: 0 };
  private decodeMs = 30;
  private dead = false;
  private readonly decoders = Math.max(2, Math.min(6, CORES - 1));
  private readonly budget: number;
  private readonly parallel = 8;

  constructor(
    private seq: Sequence,
    readonly tier: string,
    memoryMB: number,
    private stats: Stats,
    private onReady: (frame: number) => void,
  ) {
    this.size = seq.tiers[tier];
    this.budget = Math.max(8, Math.min(48, Math.floor((memoryMB * 1e6) / (this.size.w * this.size.h * 4))));
  }

  update(cam: Cam) {
    this.cam = cam;
    this.fetchMore();
    this.plan();
  }

  /** the exact frame, if ready */
  get(frame: number): Ready | null {
    const it = this.ready.get(frame);
    if (it) it.seen = true;
    return it ?? null;
  }

  /** the ready frame between a and b (both included) closest to b */
  between(a: number, b: number): Ready | null {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    let best: Item | null = null;
    for (const it of this.ready.values()) {
      if (it.frame < lo || it.frame > hi) continue;
      if (!best || Math.abs(it.frame - b) < Math.abs(best.frame - b)) best = it;
    }
    if (best) best.seen = true;
    return best;
  }

  /** the ready frame closest to `frame` (only before the first picture is on screen) */
  nearest(frame: number): Ready | null {
    let best: Item | null = null;
    for (const it of this.ready.values()) if (!best || Math.abs(it.frame - frame) < Math.abs(best.frame - frame)) best = it;
    if (best) best.seen = true;
    return best;
  }

  memoryBytes() {
    let compressed = 0;
    for (const b of this.blobs.values()) compressed += b.size;
    return compressed + this.ready.size * this.size.w * this.size.h * 4;
  }

  destroy() {
    this.dead = true;
    for (const it of this.ready.values()) it.bitmap.close();
    this.ready.clear();
    this.blobs.clear();
  }

  /* —— bytes: the frame under the camera, the ones just ahead, a coarse grid for long jumps, then a run —— */

  private nextToFetch(): number | null {
    const { frame, dir, speed } = this.cam;
    const last = this.seq.count - 1;
    const ok = (i: number) => i >= 0 && i <= last && !this.asked.has(i);
    if (ok(frame)) return frame;
    for (let d = 1; d <= 12; d++) {
      if (ok(frame + d * dir)) return frame + d * dir;
      if (d <= 4 && ok(frame - d * dir)) return frame - d * dir;
    }
    for (const level of [64, 16]) {
      const c = Math.round(frame / level) * level;
      for (let d = 0; d <= last; d += level) for (const i of [c + d * dir, c - d * dir]) if (ok(i)) return i;
    }
    const ahead = 90 + Math.min(speed * 0.6, FETCH_AHEAD - 90);
    for (let d = 13; d <= ahead; d++) {
      if (ok(frame + d * dir)) return frame + d * dir;
      if (d <= 36 && ok(frame - d * dir)) return frame - d * dir;
    }
    return null;
  }

  private fetchMore() {
    while (!this.dead && this.loading < this.parallel) {
      const i = this.nextToFetch();
      if (i === null) break;
      this.asked.add(i);
      this.loading++;
      fetch(this.seq.url(this.tier, i))
        .then((r) => (r.ok ? r.blob() : null))
        .then(
          (b) => b,
          () => null,
        )
        .then((blob) => {
          this.loading--;
          if (this.dead) return;
          if (blob) {
            this.blobs.set(i, blob);
            this.stats.downloaded(blob.size);
            this.plan();
          } else this.asked.delete(i);
          this.fetchMore();
        });
    }
    // compressed frames far from the camera are let go (the grid stays, for jumps). Always further
    // than the fetch window, or the same frames would be downloaded again and again
    if (this.blobs.size > 300) {
      for (const i of this.blobs.keys()) {
        if (i % 16 !== 0 && Math.abs(i - this.cam.frame) > FETCH_AHEAD + 50) {
          this.blobs.delete(i);
          this.asked.delete(i);
        }
      }
    }
  }

  /* —— decoding ahead —— */

  private stride(): number {
    const perSecond = (this.decoders / this.decodeMs) * 1000 * 0.8;
    const need = this.cam.speed / perSecond;
    for (const s of [1, 2, 4, 8, 16]) if (need <= s) return s;
    return 32;
  }

  private plan() {
    if (this.dead) return;
    const { frame, dir, speed } = this.cam;
    const s = this.stride();
    const ahead = Math.floor(this.budget * 0.72) * s;
    const behind = Math.floor(this.budget * 0.16) * s;
    const lo = frame - (dir > 0 ? behind : ahead);
    const hi = frame + (dir > 0 ? ahead : behind);
    for (const it of this.ready.values()) if (it.frame < lo - s || it.frame > hi + s) this.free(it);
    // the frame under the scroll never waits for the decoders to free up: it has a lane of its own
    if (!this.ready.has(frame) && !this.decoding.has(frame) && this.blobs.has(frame) && this.decoding.size <= this.decoders) this.decode(frame, this.blobs.get(frame)!);
    if (this.decoding.size >= this.decoders) return;
    // the exact frame and the next three first: where the scroll stops, its frame should already be here
    const want: number[] = [frame, frame + dir, frame + 2 * dir, frame + 3 * dir];
    const lead = (speed * this.decodeMs) / 1000;
    const base = Math.round((frame + dir * lead) / s) * s;
    want.push(base);
    for (let d = s; d <= ahead; d += s) {
      want.push(base + d * dir);
      if (d <= behind) want.push(base - d * dir);
    }
    // at rest, the neighbours on both sides, so the first movement either way is already there
    if (speed === 0) for (let d = 1; d <= 6; d++) want.push(frame + d, frame - d);
    for (const i of want) {
      if (this.decoding.size >= this.decoders) return;
      if (i < 0 || i >= this.seq.count || this.ready.has(i) || this.decoding.has(i)) continue;
      const blob = this.blobs.get(i);
      if (blob) this.decode(i, blob);
    }
  }

  private decode(i: number, blob: Blob) {
    const began = performance.now();
    this.decoding.add(i);
    createImageBitmap(blob).then(
      (bm) => {
        this.decoding.delete(i);
        if (this.dead) return bm.close();
        const ms = performance.now() - began;
        this.decodeMs += (ms - this.decodeMs) * 0.2;
        this.stats.decodeTook(ms);
        if (!this.store(i, bm)) this.stats.dropped++;
        this.plan();
      },
      () => {
        this.decoding.delete(i);
      },
    );
  }

  private store(i: number, bm: ImageBitmap): boolean {
    const far = (f: number) => Math.abs(f - this.cam.frame);
    while (this.ready.size >= this.budget) {
      let worst: Item | null = null;
      for (const it of this.ready.values()) if (!worst || far(it.frame) > far(worst.frame)) worst = it;
      if (!worst || far(worst.frame) <= far(i)) {
        bm.close();
        return false;
      }
      this.free(worst);
    }
    this.ready.set(i, { frame: i, w: this.size.w, h: this.size.h, bitmap: bm, seen: false });
    this.onReady(i);
    return true;
  }

  private free(it: Item) {
    if (!it.seen) this.stats.dropped++;
    it.bitmap.close();
    this.ready.delete(it.frame);
  }
}
