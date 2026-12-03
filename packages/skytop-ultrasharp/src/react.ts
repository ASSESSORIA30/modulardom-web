import { useEffect, useRef, useState } from 'react';
import { UltraSharpEngine } from './engine';
import { bindScroll } from './scroll';
import type { EngineOptions } from './types';

/**
 * React: the engine on a canvas, driven by a track's scroll.
 *
 *   const { canvas, track, progress } = useUltraSharp({ sequence })
 *   <section ref={track} style={{ height: '600vh' }}>
 *     <div style={{ position: 'sticky', top: 0, height: '100vh' }}><canvas ref={canvas} style={{ width: '100%', height: '100%' }} /></div>
 *   </section>
 *
 * `progress` is React state (updated at most once per refresh, only when it changes by 1/1000):
 * for per-frame animation of texts, prefer `onProgress`.
 */
export function useUltraSharp(o: Omit<EngineOptions, 'canvas'> & { enabled?: boolean; onProgress?: (p: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const track = useRef<HTMLElement>(null);
  const engine = useRef<UltraSharpEngine | null>(null);
  const [progress, setProgress] = useState(0);
  const latest = useRef(o);
  latest.current = o;
  useEffect(() => {
    if (o.enabled === false || !canvas.current || !track.current) return;
    const e = new UltraSharpEngine({ ...latest.current, canvas: canvas.current, onFirstFrame: () => latest.current.onFirstFrame?.() });
    engine.current = e;
    let shown = -1;
    const bound = bindScroll(e, {
      track: track.current,
      onProgress: (p) => {
        latest.current.onProgress?.(p);
        const r = Math.round(p * 1000);
        if (r !== shown) setProgress((shown = r) / 1000);
      },
    });
    return () => {
      bound.destroy();
      e.destroy();
      engine.current = null;
    };
    // the sequence is fixed for the life of the component; change `key` to start another
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.enabled]);
  return { canvas, track, engine, progress };
}
