# Motor del recorregut

El recorregut de la portada funciona amb el **SkyTop UltraSharp Engine** (`packages/skytop-ultrasharp/`,
importat com a `@skytop/ultrasharp`), mode directe. Documentació, opcions i proves: el seu `README.md`.

- Contingut de ModularDom: `src/components/tour/media.ts` (seqüència, mides, mapa de velocitat, enquadrament)
  i `src/content/tour.ts` (parades i textos).
- Coreografia (textos, barra de progrés, sortida): `src/components/tour/Tour.tsx`, amb GSAP ScrollTrigger.
  Mentre el recorregut és en pantalla, Lenis no suavitza la roda.
- Fotogrames: `npm run tour` (`scripts/build-tour.mjs`): hd 2560×1440, md 1920×1080, sp 1216×2160 i sm 864×1536.

Els motors experimentals B (WebGL2) i C (WebCodecs), el comparador i el vídeo del recorregut es conserven a la
branca `experiment/tour-engines-abc`.
