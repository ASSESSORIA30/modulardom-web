import type { UltraSharpEngine } from './engine';

/*
  The simplest way to drive the engine, with no animation library: a tall element (the "track")
  whose scroll through the viewport is the tour. The canvas usually sits in a sticky child of it.

    track top at the top of the viewport      → progress 0
    track bottom at the bottom of the viewport → progress 1

  Pages that already have a scroll library (GSAP ScrollTrigger, Lenis …) can skip this and call
  engine.setProgress(p) and engine.step() from their own loop instead.
*/

export type BindOptions = {
  /** the element whose scroll is the tour */
  track: HTMLElement;
  /** scroll distance of the tour in px (default: track height − viewport height) */
  length?: () => number;
  /** called every refresh with the tour progress (use it for stops and texts) */
  onProgress?: (p: number) => void;
};

export function bindScroll(engine: UltraSharpEngine, o: BindOptions): { destroy: () => void } {
  let raf = 0;
  let dead = false;
  const input = () => engine.setInput();
  const progress = () => {
    const r = o.track.getBoundingClientRect();
    const len = o.length ? o.length() : r.height - window.innerHeight;
    return len > 0 ? Math.min(1, Math.max(0, -r.top / len)) : 0;
  };
  const loop = () => {
    if (dead) return;
    // read where the page is now, every refresh: no scroll event can be older than this
    const p = progress();
    engine.setProgress(p);
    engine.step();
    o.onProgress?.(p);
    raf = requestAnimationFrame(loop);
  };
  engine.snap(progress());
  raf = requestAnimationFrame(loop);
  const ro = new ResizeObserver(() => engine.resize());
  ro.observe(o.track);
  window.addEventListener('wheel', input, { passive: true });
  window.addEventListener('touchmove', input, { passive: true });
  return {
    destroy() {
      dead = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('wheel', input);
      window.removeEventListener('touchmove', input);
    },
  };
}
