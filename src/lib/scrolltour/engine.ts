import { Canvas2DPresenter, WebGLPresenter, createGl, gpuName } from './present';
import { ImageSource } from './source-images';
import { VideoSource, pickVariant, type VideoManifest } from './source-video';
import { TourStats } from './stats';
import type { Camera, EngineKind, FrameSource, Motion, Presenter, Quality, TourEngineLike, TourMedia } from './types';

/*
  ScrollTourEngine — the camera, and the rule for what is on screen.

  Camera   The scroll sets a target; the camera follows it as a critically damped spring (the same
           one as the production engine, so the choreography is identical).
  Picture  Only full-resolution frames are ever drawn. Each refresh shows the ready frame closest
           to the camera: almost always the exact one; when the camera outruns the decoders, a
           sharp neighbour, replaced by the exact frame as soon as it is decoded.
  Engines  'canvas'    stills decoded to bitmaps, drawn with Canvas 2D            (A)
           'webgl'     stills decoded to GPU textures, drawn with WebGL2           (B)
           'webcodecs' short-GOP video decoded with WebCodecs to GPU textures      (C)
           Each falls back to the one before it when the browser lacks what it needs, or when it
           fails while running.
*/

const OMEGA = { wheel: 30, touch: 17 };
/** 'soft': settles in about 50 ms, the same for wheel and touch */
const OMEGA_SOFT = 75;
const NAMES: Record<EngineKind, string> = { canvas: 'A · Canvas 2D', webgl: 'B · WebGL2', webcodecs: 'C · WebGL2 + WebCodecs' };

export type EngineOptions = {
  kind: EngineKind;
  quality: Quality;
  onFirstFrame: () => void;
  /**
   * false keeps the chosen engine even when it performs badly (the comparison page wants that).
   * By default the video engine steps down to stills when its decoder cannot follow a scroll.
   */
  adaptive?: boolean;
  /** how the camera follows the scroll (default 'spring', the original behaviour) */
  motion?: Motion;
};

export class ScrollTourEngine implements TourEngineLike {
  p = 0;
  frame = 0;
  shown = -1;
  shownProxy = false;
  tier = '';
  readonly stats = new TourStats();
  private v = 0;
  private target = 0;
  private omega = OMEGA.wheel;
  private dir: 1 | -1 = 1;
  private speed = 0;
  private source: FrameSource | null = null;
  private presenter: Presenter | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private dirty = true;
  private first = false;
  private dead = false;
  private drawnKey = '';
  private readonly born = performance.now();
  private last = 0;
  private portrait = false;
  private hidden = false;
  private readonly motion: Motion;
  /** the scroll's frame has not changed since the previous refresh */
  private still = false;
  private lastGoal = -1;
  private readonly onVisibility = () => {
    this.hidden = document.hidden;
  };

  constructor(
    private canvas: HTMLCanvasElement,
    private media: TourMedia,
    private opts: EngineOptions,
  ) {
    this.motion = opts.motion ?? 'spring';
    this.stats.requested = NAMES[opts.kind];
    this.portrait = this.isPortrait();
    document.addEventListener('visibilitychange', this.onVisibility);
    void this.start(opts.kind);
  }

  private isPortrait() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    return !!w && !!h && w / h <= 0.68;
  }

  /** build the wanted engine, or the best one this browser can run */
  private async start(kind: EngineKind, reason = ''): Promise<void> {
    if (this.dead) return;
    const { media, stats, opts } = this;
    const onReady = (frame: number) => {
      if (Math.abs(frame - this.frame) <= 12 || !this.first) this.dirty = true;
    };
    if (kind !== 'canvas' && !this.gl) {
      this.gl = createGl(this.canvas);
      if (!this.gl) return this.start('canvas', 'aquest navegador no té WebGL2');
      stats.gpu = gpuName(this.gl);
      this.canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    }
    if (kind === 'webcodecs') {
      let variant = null;
      let manifest: VideoManifest | null = null;
      if (media.video) {
        try {
          manifest = (await (await fetch(media.video.manifestUrl)).json()) as VideoManifest;
          variant = await pickVariant(manifest, opts.quality, this.portrait);
        } catch {
          /* no manifest: fall through */
        }
      }
      if (this.dead) return;
      if (!manifest || !variant) return this.start('webgl', typeof VideoDecoder === 'function' ? 'cap còdec del recorregut és descodificable aquí' : 'aquest navegador no té WebCodecs');
      this.source = new VideoSource(media, manifest, variant, this.gl!, stats, onReady, () => this.failover('el descodificador de vídeo ha fallat'),
        opts.adaptive === false ? null : () => this.failover('el vídeo es descodifica per programari i no segueix el scroll'));
    } else {
      const tier = media.images.pick(opts.quality, this.portrait);
      this.source = new ImageSource(media, tier, this.portrait, stats, onReady, kind === 'webgl' ? this.gl : null);
    }
    this.presenter = kind === 'canvas' ? new Canvas2DPresenter(this.canvas) : new WebGLPresenter(this.canvas, this.gl!);
    stats.engine = NAMES[kind];
    stats.fallback = reason;
    stats.source = this.source.label;
    stats.renderer = this.presenter.name;
    this.tier = this.source.label;
    this.resize();
    this.source.update(this.camera());
  }

  /** an engine that stops working while running hands over to WebGL stills, which need nothing special */
  private failover(reason: string) {
    if (this.dead) return;
    this.source?.destroy();
    this.presenter?.destroy();
    this.source = null;
    this.presenter = null;
    this.drawnKey = '';
    void this.start('webgl', reason);
  }

  private camera(): Camera {
    return { frame: this.frame, goal: this.frameAt(this.target), dir: this.dir, speed: this.speed, strict: this.motion !== 'spring' };
  }

  /** frame shown at tour progress p (0 → 1) */
  frameAt(p: number): number {
    const { map, count } = this.media;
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

  private focusAt(frame: number): number {
    const k = this.media.focus;
    if (!k?.length) return 0.5;
    if (frame <= k[0][0]) return k[0][1];
    for (let i = 1; i < k.length; i++) {
      if (frame <= k[i][0]) return k[i - 1][1] + ((k[i][1] - k[i - 1][1]) * (frame - k[i - 1][0])) / (k[i][0] - k[i - 1][0]);
    }
    return k[k.length - 1][1];
  }

  setInput(kind: 'wheel' | 'touch') {
    this.omega = OMEGA[kind];
    this.stats.input(performance.now());
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    // a phone turned on its side, or a window dragged narrow, needs the other set of pictures: start again
    if (this.source && this.isPortrait() !== this.portrait) {
      this.portrait = this.isPortrait();
      const kind = this.stats.engine === NAMES.canvas ? 'canvas' : this.opts.kind === 'canvas' ? 'webgl' : this.opts.kind;
      this.source.destroy();
      this.presenter?.destroy();
      this.source = null;
      this.presenter = null;
      void this.start(kind);
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const src = this.source?.size;
    // every device pixel the screen has, but never more canvas pixels than the picture can fill
    const scale = src ? Math.min(dpr, Math.max(src.w / w, src.h / h, 1)) : dpr;
    const cw = Math.round(w * scale);
    const ch = Math.round(h * scale);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    this.stats.canvas = { w: cw, h: ch, dpr: window.devicePixelRatio || 1 };
    this.drawnKey = '';
    this.dirty = true;
  }

  setTarget(p: number) {
    this.target = Math.min(1, Math.max(0, p));
  }

  snap(p: number) {
    this.setTarget(p);
    this.p = this.target;
    this.v = 0;
    this.frame = this.frameAt(this.p);
    this.dirty = true;
  }

  step(dt: number) {
    if (this.dead || this.hidden) return;
    const now = performance.now();
    const from = this.p;
    if (this.motion === 'direct') {
      // the picture is where the scroll is: nothing in between
      this.v = this.p !== this.target ? (this.target - this.p) / Math.max(dt, 0.004) : 0;
      this.p = this.target;
    } else {
      const d = this.p - this.target;
      if (d !== 0 || this.v !== 0) {
        // critically damped spring, integrated exactly: stable at any frame rate
        const w = this.motion === 'soft' ? OMEGA_SOFT : this.omega;
        const e = Math.exp(-w * dt);
        const c = this.v + w * d;
        this.p = this.target + (d + c * dt) * e;
        this.v = (this.v - w * c * dt) * e;
        if (Math.abs(this.p - this.target) < 0.00003 && Math.abs(this.v) < 0.0005) {
          this.p = this.target;
          this.v = 0;
        }
      }
    }
    const moving = this.p !== from || this.v !== 0;
    if (this.v !== 0) this.dir = this.v > 0 ? 1 : -1;
    const f = this.frameAt(this.p);
    if (f !== this.frame) {
      this.speed += (Math.abs(f - this.frame) / Math.max(dt, 0.004) - this.speed) * 0.3;
      this.frame = f;
      this.dirty = true;
    } else if (!moving && this.speed !== 0) {
      this.speed = 0;
      this.dirty = true;
    }
    const goal = this.frameAt(this.target);
    this.still = goal === this.lastGoal && !moving;
    this.lastGoal = goal;
    this.stats.goalIs(goal, now);
    this.stats.tick(now, this.last ? now - this.last : 16.7, moving);
    this.last = now;
    this.stats.frame = this.frame;
    this.stats.goal = goal;
    if (!this.source || !this.presenter) return;
    this.source.update(this.camera());
    if (this.dirty) this.draw(now);
    // every refresh while the scroll or the camera moves: how far the picture is from where the scroll says
    if ((moving || this.stats.scrolling(now)) && this.shown >= 0) {
      this.stats.showed(this.shown === goal ? 'exact' : 'held', true, Math.abs(this.shown - goal));
    }
  }

  /**
   * Which ready frame to show.
   *   spring  the ready frame closest to the camera (the original rule)
   *   direct, soft
   *     moving  a frame between the one on screen and the camera's, closest to the camera's: the
   *             picture only ever advances towards the scroll, never overshoots, never steps back
   *             because an older frame finished decoding late
   *     still   only the exact frame: if it is not ready yet, the picture waits for it and then
   *             changes once, instead of creeping through the frames in between
   */
  private choose() {
    const src = this.source!;
    if (this.motion === 'spring' || this.shown < 0) return src.nearest(this.frame);
    if (this.frame === this.shown) return null;
    if (this.still) return src.between(this.frame, this.frame);
    return src.between(this.shown, this.frame);
  }

  private draw(now: number) {
    const got = this.choose();
    // keep asking until the exact frame is what is on screen
    this.dirty = this.shown !== this.frame;
    if (!got) return; // nothing better than what is on screen (or, before the first frame, the poster)
    this.dirty = got.frame !== this.frame;
    const key = `${got.frame}|${this.canvas.width}x${this.canvas.height}`;
    if (key === this.drawnKey) return;
    this.drawnKey = key;
    const t0 = performance.now();
    this.presenter!.draw(got, this.focusAt(got.frame));
    this.stats.renderTook(performance.now() - t0);
    if (got.frame !== this.shown && this.shown >= 0) this.stats.shownChanged(now);
    this.shown = got.frame;
    this.stats.shown = got.frame;
    this.stats.memoryBytes = this.source!.memoryBytes();
    if (!this.first) {
      this.first = true;
      this.stats.firstFrameMs = performance.now() - this.born;
      this.opts.onFirstFrame();
    }
  }

  destroy() {
    this.dead = true;
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.source?.destroy();
    this.presenter?.destroy();
  }
}

/** what this browser can run, for the test page and for choosing an engine automatically */
export async function capabilities(media: TourMedia, quality: Quality = 1440): Promise<{ webgl2: boolean; webcodecs: boolean; video: string | null; gpu: string; best: EngineKind }> {
  const c = document.createElement('canvas');
  const gl = createGl(c);
  const gpu = gl ? gpuName(gl) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  let video: string | null = null;
  if (gl && media.video && typeof VideoDecoder === 'function') {
    try {
      const m = (await (await fetch(media.video.manifestUrl)).json()) as VideoManifest;
      const v = await pickVariant(m, quality, innerWidth / innerHeight <= 0.68);
      if (v) video = `${v.name} (${v.hardware ? 'maquinari' : 'programari'})`;
    } catch {
      /* no manifest */
    }
  }
  return { webgl2: !!gl, webcodecs: typeof VideoDecoder === 'function', video, gpu, best: video ? 'webcodecs' : gl ? 'webgl' : 'canvas' };
}
