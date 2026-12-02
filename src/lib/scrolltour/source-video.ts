import { TexturePool } from './present';
import type { TourStats } from './stats';
import type { Camera, FrameSource, Quality, Ready, TourMedia } from './types';

/*
  Video as the source (engine C): the tour as short-GOP video, decoded with WebCodecs.

  The scroll does not play the video: it names a frame, and that frame is decoded. A key frame
  every GOP frames and no B-frames means any frame is at most GOP-1 decodes from a key frame, in
  either direction. Work is done a whole GOP at a time (a few milliseconds each on a hardware
  decoder) and every decoded picture is copied into a GPU texture straight away, so the decoder's
  own buffers are returned at once and the GPU holds a fixed number of frames round the camera.

  When the camera is thrown across the tour, only the key frames along the way are decoded: the
  picture stays sharp and steps every GOP frames until the camera slows, then fills in.
*/

export type VideoManifest = {
  count: number;
  fps: number;
  gop: number;
  segment: number;
  variants: Record<string, { codec: string; description: string | null; w: number; h: number; portrait: boolean; sizes: number[] }>;
};
type Variant = VideoManifest['variants'][string] & { name: string; hardware: boolean };

type Item = Ready & { seen: boolean };
/** a GOP to decode: whole, its key frame only, or from its key frame up to one frame (`upTo`) */
type Job = { gop: number; keyOnly: boolean; upTo?: number };

const hasWebCodecs = () => typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function';

/** the best variant this browser can decode at (or below) the wanted quality, hardware first */
export async function pickVariant(m: VideoManifest, quality: Quality, portrait: boolean): Promise<Variant | null> {
  if (!hasWebCodecs()) return null;
  const all = Object.entries(m.variants)
    .filter(([, v]) => v.portrait === portrait)
    .map(([name, v]) => ({ name, ...v }));
  // nearest to the wanted height first (never above it unless nothing else exists), H.264 before VP9
  const want = portrait ? 2160 : quality;
  all.sort((a, b) => {
    const over = (h: number) => (h > want ? 1 : 0);
    return over(a.h) - over(b.h) || Math.abs(a.h - want) - Math.abs(b.h - want) || (a.codec.startsWith('avc1') ? 0 : 1) - (b.codec.startsWith('avc1') ? 0 : 1);
  });
  for (const hw of ['prefer-hardware', 'no-preference'] as const) {
    for (const v of all) {
      try {
        const s = await VideoDecoder.isConfigSupported({ codec: v.codec, codedWidth: v.w, codedHeight: v.h, hardwareAcceleration: hw, ...(v.description ? { description: bytes(v.description) } : {}) });
        if (s.supported) return { ...v, hardware: hw === 'prefer-hardware' };
      } catch {
        /* an unknown codec string: try the next */
      }
    }
  }
  return null;
}

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export class VideoSource implements FrameSource {
  label: string;
  size: { w: number; h: number };
  readonly portrait: boolean;
  private segs = new Map<number, ArrayBuffer>();
  private segAsked = new Set<number>();
  private segLoading = 0;
  /** where each frame starts inside its segment */
  private offsets: number[] = [];
  private ready = new Map<number, Item>();
  private pool: TexturePool;
  private decoder: VideoDecoder | null = null;
  private job: Job | null = null;
  private jobBegan = 0;
  private jobFrames = 0;
  private cam: Camera = { frame: 0, goal: 0, dir: 1, speed: 0 };
  private dead = false;
  private gopMs = 40;
  private failed = false;
  private fullGops = 0;
  private readonly cap: number;

  constructor(
    private media: TourMedia,
    private m: VideoManifest,
    private v: Variant,
    private gl: WebGL2RenderingContext,
    private stats: TourStats,
    private onReady: (frame: number) => void,
    private onFail: () => void,
    /** called once if decoding turns out too slow to follow a scroll (a software decoder on a big picture) */
    private onSlow: (() => void) | null = null,
  ) {
    this.size = { w: v.w, h: v.h };
    this.portrait = v.portrait;
    this.label = `${v.codec.startsWith('avc1') ? 'H.264' : v.codec.startsWith('vp09') ? 'VP9' : v.codec} ${v.w}×${v.h}, ${v.hardware ? 'maquinari' : 'programari'}`;
    let o = 0;
    v.sizes.forEach((s, i) => {
      if (i % m.segment === 0) o = 0;
      this.offsets.push(o);
      o += s;
    });
    // a fixed number of frames on the GPU: 4 GOPs on a desktop, fewer where the pictures are huge or memory is short
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
    const mb = v.portrait ? 300 : mem >= 8 ? 640 : 360;
    this.cap = Math.max(m.gop * 2 + 2, Math.min(m.gop * 5, Math.floor((mb * 1e6) / (v.w * v.h * 4))));
    this.pool = new TexturePool(gl, v.w, v.h, this.cap);
    this.open();
  }

  private open() {
    const v = this.v;
    this.decoder = new VideoDecoder({
      output: (frame) => this.output(frame),
      error: () => {
        // a decoder that gives up (lost device, unsupported stream) hands the tour to the next engine
        this.failed = true;
        this.onFail();
      },
    });
    this.decoder.configure({
      codec: v.codec, codedWidth: v.w, codedHeight: v.h, optimizeForLatency: true,
      hardwareAcceleration: v.hardware ? 'prefer-hardware' : 'no-preference',
      ...(v.description ? { description: bytes(v.description) } : {}),
    });
  }

  update(cam: Camera) {
    this.cam = cam;
    this.fetchMore();
    this.schedule();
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
    let n = this.pool.bytes;
    for (const s of this.segs.values()) n += s.byteLength;
    return n;
  }

  destroy() {
    this.dead = true;
    try {
      this.decoder?.close();
    } catch {
      /* already closed */
    }
    for (const it of this.ready.values()) if (it.texture) this.gl.deleteTexture(it.texture);
    this.ready.clear();
    this.pool.destroy();
    this.segs.clear();
  }

  /* —— bytes: the segments under the camera, where it is going, and the next ones on the way —— */

  private segOf = (frame: number) => Math.floor(frame / this.m.segment);

  private fetchMore() {
    const { frame, goal, dir } = this.cam;
    const lastSeg = this.segOf(this.m.count - 1);
    const want = [this.segOf(frame), this.segOf(goal), this.segOf(frame) + dir, this.segOf(frame) + 2 * dir, this.segOf(frame) - dir, this.segOf(frame) + 3 * dir];
    // on a long jump, the segments along the way, nearest first
    for (let s = this.segOf(frame); s !== this.segOf(goal); s += Math.sign(goal - frame)) want.push(s);
    for (const s of want) {
      if (this.dead || this.segLoading >= 3) break;
      if (s < 0 || s > lastSeg || this.segAsked.has(s)) continue;
      this.segAsked.add(s);
      this.segLoading++;
      fetch(this.media.video!.segmentUrl(this.v.name, s))
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then(
          (b) => b,
          () => null,
        )
        .then((buf) => {
          this.segLoading--;
          if (this.dead) return;
          if (buf) {
            this.segs.set(s, buf);
            this.stats.downloaded(buf.byteLength);
            this.schedule();
          } else this.segAsked.delete(s);
          this.fetchMore();
        });
    }
    // compressed segments far from the camera are let go
    if (this.segs.size > 14) {
      for (const s of this.segs.keys()) {
        if (Math.abs(s - this.segOf(frame)) > 6 && Math.abs(s - this.segOf(goal)) > 1) {
          this.segs.delete(s);
          this.segAsked.delete(s);
        }
      }
    }
  }

  /* —— decoding: one GOP (or one key frame) at a time, chosen afresh each time —— */

  private gopDone(g: number, keyOnly: boolean) {
    const start = g * this.m.gop;
    if (keyOnly) return this.ready.has(start);
    for (let i = start; i < Math.min(start + this.m.gop, this.m.count); i++) if (!this.ready.has(i)) return false;
    return true;
  }

  private nextJob(): Job | null {
    const { frame, goal, dir, speed } = this.cam;
    const G = this.m.gop;
    const gopOf = (f: number) => Math.floor(f / G);
    const lastGop = gopOf(this.m.count - 1);
    const here = gopOf(frame);
    const there = gopOf(goal);
    const out: Job[] = [];
    // strict (direct scroll): the frame under the scroll first, decoding only as far as it — on a stop,
    // that is the one picture that must arrive, and it arrives in half a GOP on average
    if (this.cam.strict && !this.ready.has(frame) && this.segs.has(this.segOf(frame))) return { gop: here, keyOnly: false, upTo: frame };
    // how many GOPs the camera crosses while one is being decoded
    const pace = (speed / G) * (this.gopMs / 1000);
    if (pace < 0.8) {
      out.push({ gop: here, keyOnly: false }, { gop: here + dir, keyOnly: false });
      if (there !== here) out.push({ gop: there, keyOnly: false });
      out.push({ gop: here + 2 * dir, keyOnly: false }, { gop: here - dir, keyOnly: false });
    } else {
      // outrun: key frames along the way first (sharp, every GOP frames), the destination in full
      const span = Math.abs(there - here);
      const step = Math.max(1, Math.ceil(pace));
      for (let d = 0; d <= Math.min(span, 12 * step); d += step) out.push({ gop: here + d * dir, keyOnly: true });
      out.push({ gop: there, keyOnly: false }, { gop: here + Math.ceil(pace) * dir, keyOnly: false });
    }
    for (const j of out) {
      if (j.gop < 0 || j.gop > lastGop) continue;
      if (this.gopDone(j.gop, j.keyOnly)) continue;
      if (!this.segs.has(this.segOf(j.gop * G))) continue;
      return j;
    }
    return null;
  }

  private schedule() {
    if (this.dead || this.failed || this.job || !this.decoder || this.decoder.state !== 'configured') return;
    const job = this.nextJob();
    if (!job) return;
    this.job = job;
    this.jobBegan = performance.now();
    this.jobFrames = 0;
    const G = this.m.gop;
    const start = job.gop * G;
    const end = job.keyOnly ? start + 1 : job.upTo !== undefined ? job.upTo + 1 : Math.min(start + G, this.m.count);
    const seg = this.segs.get(this.segOf(start))!;
    try {
      for (let i = start; i < end; i++) {
        this.decoder.decode(
          new EncodedVideoChunk({ type: i === start ? 'key' : 'delta', timestamp: i * 1000, data: new Uint8Array(seg, this.offsets[i], this.v.sizes[i]) }),
        );
      }
    } catch {
      this.failed = true;
      this.onFail();
      return;
    }
    // flushing makes the decoder hand over every picture of the GOP now; the next GOP starts on a key frame anyway
    this.decoder.flush().then(
      () => {
        if (this.dead) return;
        const ms = performance.now() - this.jobBegan;
        if (this.jobFrames) {
          if (!job.keyOnly) {
            this.gopMs += (ms - this.gopMs) * 0.3;
            // three whole GOPs in, and each frame still costs more than two screen refreshes: this device is not decoding in hardware
            if (++this.fullGops === 3 && this.gopMs / this.m.gop > 34 && this.onSlow) {
              const tell = this.onSlow;
              this.onSlow = null;
              tell();
            }
          }
          this.stats.decodeTook(ms, this.jobFrames);
        }
        this.job = null;
        this.schedule();
      },
      () => {
        this.job = null;
      },
    );
  }

  private output(frame: VideoFrame) {
    const i = Math.round(frame.timestamp / 1000);
    this.jobFrames++;
    if (this.dead || this.ready.has(i)) return frame.close();
    const { frame: cam, goal } = this.cam;
    const far = (f: number) => Math.min(Math.abs(f - cam), Math.abs(f - goal));
    let tex = this.pool.take();
    while (!tex) {
      let worst: Item | null = null;
      for (const it of this.ready.values()) if (!worst || far(it.frame) > far(worst.frame)) worst = it;
      if (!worst || far(worst.frame) <= far(i)) {
        this.stats.dropped++;
        return frame.close();
      }
      if (!worst.seen) this.stats.dropped++;
      this.ready.delete(worst.frame);
      tex = worst.texture!;
    }
    try {
      this.pool.fill(tex, frame);
    } catch {
      this.pool.give(tex);
      frame.close();
      this.failed = true;
      this.onFail();
      return;
    }
    frame.close();
    this.ready.set(i, { frame: i, w: this.v.w, h: this.v.h, portrait: this.portrait, texture: tex, seen: false });
    this.onReady(i);
  }
}
