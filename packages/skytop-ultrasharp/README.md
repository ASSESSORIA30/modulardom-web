# SkyTop UltraSharp Engine

A frame sequence on a `<canvas>`, tied exactly to the scroll, always at full resolution.
No framework, no dependencies. Works in React, Next.js, Vite and plain JavaScript or TypeScript.

Approved behaviour (ModularDom, December 2026), "A · Canvas 2D UltraSharp, direct":

- **Direct.** The frame is the scroll position, read every refresh. No spring, no easing, no inertia of its own.
- **Sharp.** Only full-resolution frames are drawn. No low-resolution stand-ins.
- **Strict.** While scrolling, the picture only advances towards the scroll's frame: never past it, never back.
  When the scroll stops, only the exact frame may replace the picture: zero changes after a stop when that
  frame was ready, one at most when it arrived late.
- **Predictive.** The exact frame and the next three are decoded first (off the main thread), then a run ahead
  of the camera; faster scrolling prepares every 2nd, 4th … frame. Decoded frames stay within a memory budget.

## Install

Until it has its own repository, copy the package (or its `dist/` build) into the project:

```bash
cd packages/skytop-ultrasharp && npx tsc -p tsconfig.json   # writes dist/ (ES2020 modules + .d.ts)
```

TypeScript projects can import `src/` directly (an alias `@skytop/ultrasharp` → `src/index.ts`);
JavaScript projects use `dist/`.

## Prepare the frames

One image per frame, in one or more sizes (`tiers`). Landscape sizes for desktop, portrait sizes (cut
round the subject) for phones. AVIF or WebP. Never larger than the real detail of the source: upscaling
adds weight and decode time, not sharpness. The ModularDom script (`scripts/build-tour.mjs`) shows one
way: ffmpeg crops and scales with Lanczos, sharp encodes AVIF.

## Describe the tour

```ts
import type { Sequence } from '@skytop/ultrasharp';

const sequence: Sequence = {
  count: 550,
  tiers: { hd: { w: 2560, h: 1440 }, md: { w: 1920, h: 1080 }, sp: { w: 1216, h: 2160 }, sm: { w: 864, h: 1536 } },
  url: (tier, frame) => `/tour/${tier}/${String(frame + 1).padStart(4, '0')}.avif`,
  // optional: each frame's place on the scroll, 0 → 1 (speed along the scroll); default: even
  map: [/* … */],
  // optional: framing when the screen crops the picture, [frame, 0 → 1] keys
  focus: { x: [[0, 0.36], [90, 0.43]], y: [[0, 0.5]] },
};
```

## Run it

Plain JavaScript / Vite (the engine reads the scroll itself):

```js
import { UltraSharpEngine, bindScroll, canRun, stopProgress } from '@skytop/ultrasharp';

if (await canRun('avif')) {
  const engine = new UltraSharpEngine({ canvas, sequence, quality: 1440, onFirstFrame: () => poster.remove() });
  bindScroll(engine, { track, onProgress: (p) => texts.forEach((t, i) => t.style.setProperty('--p', stopProgress(p, stops[i]))) });
} else showStills(); // reduced motion, no canvas or no AVIF: the accessible alternative
```

React:

```tsx
import { useUltraSharp } from '@skytop/ultrasharp/react';
const { canvas, track, progress } = useUltraSharp({ sequence });
```

With your own scroll loop (GSAP ScrollTrigger, Lenis …): every refresh call `engine.setProgress(p)` then
`engine.step()`. If the page smooths the wheel (Lenis), turn that smoothing off while the tour is on screen,
or the picture inherits a second inertia.

## Options

| Option | Default | |
|---|---|---|
| `quality` | 1440 | tallest landscape size used on desktop |
| `pickTier(screen, tiers, quality)` | `chooseTier` | choose the size yourself |
| `memoryMB` | 160–400 by device | budget for decoded frames |
| `maxDpr` | 3 | cap on canvas pixel density |
| `onFirstFrame` | — | the first frame is on screen (fade the poster out) |

`chooseTier`: desktop (landscape canvas ≥ 1024 px) → the tallest landscape size ≤ `quality`; elsewhere →
the smallest size that fills the canvas's device pixels without enlarging the picture (portrait sizes for
portrait canvases); data saver, slow line or ≤ 2 GB → the smallest.

Stops: `stopProgress(p, stop)`, `currentStop(p, stops)`, `stopsFromFrames(stops, engine.progressOf)`.
Accessibility: `prefersReducedMotion()`, `supportsFormat()`, `canRun()` → show stills instead.

## Test it

- Unit tests: `npx vitest run --root packages/skytop-ultrasharp` (frame rules, mapping, size choice, stops).
- Motion test against any page that exposes the engine (e.g. on `?usdebug`):
  `node testing/residual.mjs "<url>" --global=<name> --device=desktop|mobile` — residual changes after the
  scroll stops, after the hand stops, scroll→picture lag, decode time, memory, downloads. Needs Playwright.
  Without a GPU (CI, containers) numbers are pessimistic.

`engine.stats` holds the same counters live.
