'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dictionary, Locale } from '@/content/i18n';
import { ScrollTourEngine, capabilities } from '@/lib/scrolltour/engine';
import type { TourStats } from '@/lib/scrolltour/stats';
import type { EngineKind, Motion, Quality, TourEngineLike } from '@/lib/scrolltour/types';
import { MODULARDOM_TOUR } from './media';
import { Tour } from './Tour';

/*
  The same tour, the same choreography, a choice of frame engine. Only this page has the selector
  and the diagnostics panel; the public site knows nothing of either.

  ?engine=a|b|c|actual   ?q=1080|1440|2160   ?motion=direct|soft|current   ?diag=1
  Changing a control reloads the page, so every engine starts from an empty GPU and an empty cache.
*/

const ENGINES: { id: string; kind: EngineKind | null; name: string }[] = [
  { id: 'a', kind: 'canvas', name: 'A · Canvas 2D UltraSharp' },
  { id: 'b', kind: 'webgl', name: 'B · WebGL2 UltraSharp' },
  { id: 'c', kind: 'webcodecs', name: 'C · WebGL2 + WebCodecs' },
  { id: 'actual', kind: null, name: 'Actual (producció)' },
];
const QUALITIES: Quality[] = [1080, 1440, 2160];
/** how the picture follows the scroll (engines A, B and C) */
const MOTIONS: { id: string; motion: Motion; name: string; native: boolean }[] = [
  { id: 'direct', motion: 'direct', name: 'Directe', native: true },
  { id: 'soft', motion: 'soft', name: 'Suau', native: true },
  { id: 'current', motion: 'spring', name: 'Actual', native: false },
];
type WithStats = TourEngineLike & { stats: TourStats };
type Caps = Awaited<ReturnType<typeof capabilities>>;

const pct = (v: number) => `${(v * 100).toFixed(1)} %`;
const mb = (b: number) => `${(b / 1e6).toFixed(0)} MB`;

export function TourLab({ dict, lang }: { dict: Dictionary; lang: Locale }) {
  const [cfg, setCfg] = useState<{ engine: string; q: Quality; motion: string; diag: boolean } | null>(null);
  const [caps, setCaps] = useState<Caps | null>(null);
  const [, refresh] = useState(0);
  const live = useRef<WithStats | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const engine = ENGINES.some((e) => e.id === p.get('engine')) ? p.get('engine')! : 'c';
    const q = (QUALITIES.find((x) => String(x) === p.get('q')) ?? 1440) as Quality;
    const motion = MOTIONS.some((m) => m.id === p.get('motion')) ? p.get('motion')! : 'direct';
    setCfg({ engine, q, motion, diag: p.get('diag') !== '0' });
    capabilities(MODULARDOM_TOUR, q).then(setCaps);
  }, []);
  useEffect(() => {
    if (!cfg?.diag) return;
    const t = window.setInterval(() => refresh((n) => n + 1), 250);
    return () => window.clearInterval(t);
  }, [cfg?.diag]);

  const go = (patch: Partial<{ engine: string; q: Quality; motion: string; diag: boolean }>) => {
    const next = { ...cfg!, ...patch };
    const p = new URLSearchParams(location.search);
    p.set('engine', next.engine);
    p.set('q', String(next.q));
    p.set('motion', next.motion);
    p.set('diag', next.diag ? '1' : '0');
    if (next.engine === 'actual') p.set('tourtier', next.q >= 1440 ? 'hd' : 'md');
    else p.delete('tourtier');
    location.search = p.toString();
  };

  const kind = ENGINES.find((e) => e.id === cfg?.engine)?.kind ?? null;
  const quality = cfg?.q ?? 1440;
  // the production engine keeps its own behaviour: the selector applies to A, B and C
  const feel = kind ? (MOTIONS.find((m) => m.id === cfg?.motion) ?? MOTIONS[0]) : MOTIONS[2];
  const make = useCallback(
    (canvas: HTMLCanvasElement, onFirstFrame: () => void) => {
      const e = new ScrollTourEngine(canvas, MODULARDOM_TOUR, { kind: kind!, quality, onFirstFrame, adaptive: false, motion: feel.motion });
      live.current = e;
      (window as unknown as { __tour: unknown }).__tour = e;
      return e;
    },
    [kind, quality, feel.motion],
  );
  // the production engine exposes itself with ?tourdebug; pick its counters up from there
  useEffect(() => {
    if (cfg?.engine !== 'actual') return;
    if (!location.search.includes('tourdebug')) {
      const p = new URLSearchParams(location.search);
      p.set('tourdebug', '1');
      location.search = p.toString();
      return;
    }
    const t = window.setInterval(() => {
      const e = (window as unknown as { __tour?: WithStats }).__tour;
      if (e?.stats) live.current = e;
    }, 300);
    return () => window.clearInterval(t);
  }, [cfg?.engine]);

  const s = live.current?.stats;
  const rows = useMemo(() => {
    if (!s) return [];
    const sh = s.shares();
    return [
      ['Motor actiu', s.engine + (s.fallback ? ` (demanat: ${s.requested}; ${s.fallback})` : '')],
      ['Font', s.source],
      ['Resolució efectiva', `${s.canvas.w}×${s.canvas.h} px · DPR ${s.canvas.dpr}`],
      ['FPS · mínim en moviment', `${s.fps.toFixed(0)} · ${s.fpsLow ? s.fpsLow.toFixed(0) : '—'}`],
      ['Refrescos llargs en moviment', String(s.longFrames)],
      ['Temps de renderització', `${s.renderMs.toFixed(2)} ms`],
      ['Temps de descodificació', `${s.decodeMs.toFixed(1)} ms/fotograma`],
      ['Fotograma actual · objectiu · en pantalla', `${s.frame} · ${s.goal} · ${s.shown}`],
      ['Comportament', feel.name + (feel.native ? ' (scroll natiu al recorregut)' : ' (Lenis + molla)')],
      ['En moviment: exactes · veí nítid · provisionals', `${pct(sh.exact)} · ${pct(sh.held)} · ${pct(sh.proxy)}`],
      ['Retard scroll → imatge: mitjà · màxim (fotogrames)', `${sh.meanLag.toFixed(2)} · ${s.lagMax}`],
      ['Aturades del scroll amb moviment residual', `${s.rest.withResidual} de ${s.rest.stops} · ${s.rest.frames} canvis · màx ${s.rest.maxFrames} (${s.rest.maxMs.toFixed(0)} ms)`],
      ['Aturades del gest amb moviment residual', `${s.gesture.withResidual} de ${s.gesture.stops} · màx ${s.gesture.maxFrames} canvis (${s.gesture.maxMs.toFixed(0)} ms)`],
      ['Descodificats · descartats', `${s.decoded} · ${s.dropped}`],
      ['Memòria estimada', mb(s.memoryBytes)],
      ['Recursos descarregats', `${s.requests} · ${mb(s.bytes)}`],
      ['Primer fotograma', `${s.firstFrameMs.toFixed(0)} ms`],
      ['GPU', s.gpu || caps?.gpu || '—'],
      ['Capacitat detectada', caps ? `WebGL2 ${caps.webgl2 ? 'sí' : 'no'} · WebCodecs ${caps.webcodecs ? 'sí' : 'no'} · vídeo ${caps.video ?? 'cap'}` : '…'],
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, s?.refreshes, caps]);

  if (!cfg) return <main className="min-h-[100svh] bg-ink" />;
  const chip = (on: boolean) => `min-h-9 border px-3 text-[0.8125rem] font-medium ${on ? 'border-paper bg-paper text-ink' : 'border-paper/40 text-paper hover:border-paper'}`;
  return (
    <>
      <main id="contingut" className="relative z-10 bg-ink">
        <Tour key={`${cfg.engine}-${cfg.q}-${feel.id}`} dict={dict} lang={lang} engine={kind ? make : undefined} nativeScroll={feel.native} />
        <section className="wrap py-24 text-paper/80" data-theme="dark">
          <p className="max-w-[60ch] text-[0.9375rem]">Final del recorregut de prova. Torna enrere amb el scroll per comprovar el moviment en sentit contrari.</p>
        </section>
      </main>
      <div className="fixed bottom-3 left-3 z-[60] flex max-w-[calc(100vw-1.5rem)] flex-wrap items-center gap-2 bg-ink/85 p-2 text-paper backdrop-blur" data-testid="lab-controls">
        {ENGINES.map((e) => (
          <button key={e.id} type="button" className={chip(cfg.engine === e.id)} onClick={() => go({ engine: e.id })} data-engine={e.id}>
            {e.name}
          </button>
        ))}
        <span className="mx-1 text-paper/40">|</span>
        {MOTIONS.map((m) => (
          <button key={m.id} type="button" className={chip(cfg.motion === m.id)} onClick={() => go({ motion: m.id })} disabled={!kind} data-motion={m.id}>
            {m.name}
          </button>
        ))}
        <span className="mx-1 text-paper/40">|</span>
        {QUALITIES.map((q) => (
          <button key={q} type="button" className={chip(cfg.q === q)} onClick={() => go({ q })}>
            {q === 2160 ? '4K' : `${q}p`}
          </button>
        ))}
        <button type="button" className={chip(cfg.diag)} onClick={() => go({ diag: !cfg.diag })}>
          Diagnòstic
        </button>
      </div>
      {cfg.diag && (
        <dl className="fixed right-3 top-20 z-[60] w-[min(26rem,calc(100vw-1.5rem))] bg-ink/85 p-3 font-mono text-[0.6875rem] leading-snug text-paper backdrop-blur" data-testid="lab-diag">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 border-b border-paper/10 py-0.5">
              <dt className="text-paper/60">{k}</dt>
              <dd className="text-right">{v}</dd>
            </div>
          ))}
          {!rows.length && <p>Esperant el motor…</p>}
        </dl>
      )}
    </>
  );
}
