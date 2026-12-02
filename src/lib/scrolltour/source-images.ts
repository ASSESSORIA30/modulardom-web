import { TexturePool } from './present';
import type { TourStats } from './stats';
import type { Camera, FrameSource, Ready, TourMedia } from './types';

/*
  Stills as the source (engines A and B): one compressed picture per frame, decoded ahead of the
  camera into bitmaps (A) or straight into GPU textures (B).

  There are no low-resolution stand-ins. What is prepared is always the full picture; when the
  camera travels faster than the decoders, every 2nd, 4th … frame is prepared instead, so what is
  on screen is a sharp frame a few frames from the exact one, never a soft one in the exact place.
  The exact frame replaces it as soon as it is decoded, and always when the camera rests.
*/

const CORES = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;

type Item = Ready & { seen: boolean };

export class ImageSource implements FrameSource {
  label: string;
  size: { w: number; h: number };
  private blobs = new Map<number, Blob>();
  private asked = new Set<number>();
  private loading = 0;
  private ready = new Map<number, Item>();
  private decoding = new Set<number>();
  private cam: Camera = { frame: 0, goal: 0, dir: 1, speed: 0 };
  private decodeMs = 30;
  private dead = false;
  private pool: TexturePool | null = null;
  private readonly decoders = Math.max(2, Math.min(6, CORES - 1));
  private readonly budget: number;
  private readonly parallel = 8;

  constructor(
    private media: TourMedia,
    private tier: string,
    readonly portrait: boolean,
    private stats: TourStats,
    private onReady: (frame: number) => void,
    gl: WebGL2RenderingContext | null,
  ) {
    this.size = media.images.tiers[tier];
    this.label = `AVIF ${this.size.w}×${this.size.h}`;
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
    const mb = portrait ? 220 : mem >= 8 ? 520 : mem >= 4 ? 320 : 180;
    this.budget = Math.max(10, Math.min(48, Math.floor((mb * 1e6) / (this.size.w * this.size.h * 4))));
    if (gl) this.pool = new TexturePool(gl, this.size.w, this.size.h, this.budget + 2);
  }

  update(cam: Camera) {
    this.cam = cam;
    this.fetchMore();
    this.plan();
  }

  nearest(frame: number): Ready | null {
    let best: Item | null = null;
    let bd = Infinity;
    for (const it of this.ready.values()) {
      const d = Math.abs(it.frame - frame);
      if (d < bd) {
        bd = d;
        best = it;
      }
    }
    if (best) best.seen = true;
    return best;
  }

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

  memoryBytes() {
    let compressed = 0;
    for (const b of this.blobs.values()) compressed += b.size;
    return compressed + (this.pool ? this.pool.bytes : this.ready.size * this.size.w * this.size.h * 4);
  }

  destroy() {
    this.dead = true;
    for (const it of this.ready.values()) this.free(it, true);
    this.ready.clear();
    this.blobs.clear();
    this.pool?.destroy();
  }

  /* —— bytes: the frame under the camera, a coarse grid for long jumps, then a run round the camera —— */

  private nextToFetch(): number | null {
    const { frame, goal, dir, speed } = this.cam;
    const last = this.media.count - 1;
    const ok = (i: number) => i >= 0 && i <= last && !this.asked.has(i);
    if (ok(frame)) return frame;
    if (ok(goal)) return goal;
    // close to the camera first, then the grid, then the rest of the run
    const near = 12;
    for (let d = 1; d <= near; d++) {
      if (ok(frame + d * dir)) return frame + d * dir;
      if (d <= 4 && ok(frame - d * dir)) return frame - d * dir;
    }
    for (const level of [64, 16]) {
      const c = Math.round(frame / level) * level;
      for (let d = 0; d <= last; d += level) for (const i of [c + d * dir, c - d * dir]) if (ok(i)) return i;
    }
    const ahead = 90 + Math.min(speed * 0.6, 140);
    for (let d = near + 1; d <= ahead; d++) {
      if (ok(frame + d * dir)) return frame + d * dir;
      if (d <= 36 && ok(frame - d * dir)) return frame - d * dir;
    }
    return null;
  }

  private fetchMore() {
    while (!this.dead && this.loading < this.parallel) {
      const i = this.nextToFetch();
      if (i === null) return;
      this.asked.add(i);
      this.loading++;
      fetch(this.media.images.url(this.tier, i))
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
    // compressed frames far behind are let go (the grid stays, for jumps)
    if (this.blobs.size > 260) {
      for (const i of this.blobs.keys()) {
        if (i % 16 !== 0 && Math.abs(i - this.cam.frame) > 170 && Math.abs(i - this.cam.goal) > 40) {
          this.blobs.delete(i);
          this.asked.delete(i);
        }
      }
    }
  }

  /* —— decoding ahead —— */

  /** every how many frames to prepare, given the camera's speed and how fast this device decodes */
  private stride(): number {
    const perSecond = (this.decoders / this.decodeMs) * 1000 * 0.8;
    const need = this.cam.speed / perSecond;
    for (const s of [1, 2, 4, 8, 16]) if (need <= s) return s;
    return 32;
  }

  private plan() {
    if (this.dead) return;
    const { frame, goal, dir, speed } = this.cam;
    const s = this.stride();
    const ahead = Math.floor(this.budget * 0.72) * s;
    const behind = Math.floor(this.budget * 0.16) * s;
    const lo = frame - (dir > 0 ? behind : ahead);
    const hi = frame + (dir > 0 ? ahead : behind);
    // let go of what the camera has left behind, never of where it is heading
    for (const it of this.ready.values()) {
      if ((it.frame < lo - s || it.frame > hi + s) && Math.abs(it.frame - goal) > Math.max(s, 6)) this.free(it);
    }
    if (this.decoding.size >= this.decoders) return;
    const want: number[] = [];
    // strict (direct scroll): the exact frame and the next few in the direction of travel come first,
    // so that when the scroll stops the frame under it is already there
    if (this.cam.strict) want.push(frame, frame + dir, frame + 2 * dir, frame + 3 * dir);
    else if (s === 1 || speed === 0) want.push(frame);
    // aim a little ahead: by the time a frame is decoded the camera has moved on
    const lead = Math.min((speed * this.decodeMs) / 1000, Math.abs(goal - frame));
    const base = Math.round((frame + dir * lead) / s) * s;
    want.push(base, goal);
    for (let d = s; d <= ahead; d += s) {
      want.push(base + d * dir);
      if (d <= behind) want.push(base - d * dir);
    }
    // at rest, fill the neighbours in so the first movement in either direction is already there
    if (speed === 0) for (let d = 1; d <= 6; d++) want.push(frame + d, frame - d);
    for (const i of want) {
      if (this.decoding.size >= this.decoders) return;
      if (i < 0 || i >= this.media.count || this.ready.has(i) || this.decoding.has(i)) continue;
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

  /** keep a decoded frame, making room by dropping the one furthest from the camera if need be */
  private store(i: number, bm: ImageBitmap): boolean {
    const { frame, goal } = this.cam;
    const far = (f: number) => Math.min(Math.abs(f - frame), Math.abs(f - goal));
    while (this.ready.size >= this.budget) {
      let worst: Item | null = null;
      for (const it of this.ready.values()) if (!worst || far(it.frame) > far(worst.frame)) worst = it;
      if (!worst || far(worst.frame) <= far(i)) {
        bm.close();
        return false;
      }
      this.free(worst);
    }
    const item: Item = { frame: i, w: this.size.w, h: this.size.h, portrait: this.portrait, seen: false };
    if (this.pool) {
      const tex = this.pool.take();
      if (!tex) {
        bm.close();
        return false;
      }
      this.pool.fill(tex, bm);
      bm.close();
      item.texture = tex;
    } else item.bitmap = bm;
    this.ready.set(i, item);
    this.onReady(i);
    return true;
  }

  private free(it: Item, final = false) {
    if (!it.seen && !final) this.stats.dropped++;
    it.bitmap?.close();
    if (it.texture) this.pool?.give(it.texture);
    this.ready.delete(it.frame);
  }
}
