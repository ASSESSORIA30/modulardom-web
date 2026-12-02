# scrolltour — motor reutilitzable de recorreguts amb scroll

`src/lib/scrolltour/` no sap res de ModularDom. Rep la descripció d'un recorregut (`TourMedia`) i
dos números, la posició del scroll i el temps; mostra sempre un fotograma a resolució completa.
Serveix igual per a una casa, un hotel, un restaurant o un producte.

## Peces

| Fitxer | Què fa |
|---|---|
| `types.ts` | `TourMedia` (el recorregut), `FrameSource`, `Presenter`, `TourEngineLike` |
| `engine.ts` | `ScrollTourEngine`: la càmera (molla amortida), la regla «només fotogrames nítids», la tria de motor i les alternatives automàtiques; `capabilities()` |
| `source-images.ts` | Fotogrames com a imatges (AVIF/WebP): descàrrega al voltant de la càmera, descodificació anticipada, memòria acotada |
| `source-video.ts` | Fotogrames com a vídeo de GOP curt, descodificat amb WebCodecs GOP a GOP |
| `present.ts` | Dibuix amb Canvas 2D o WebGL2 (un triangle, sense filtres) i el fons fix de textures |
| `stats.ts` | Comptadors: què hi ha en pantalla a cada refresc, descodificació, memòria, xarxa |

Tres motors, de la mateixa font de fotogrames a la pantalla:

| | Font | Dibuix | Cal |
|---|---|---|---|
| A `canvas` | imatges → `ImageBitmap` | Canvas 2D | `createImageBitmap` |
| B `webgl` | imatges → textures | WebGL2 | WebGL2 |
| C `webcodecs` | vídeo → textures | WebGL2 | WebGL2 + WebCodecs + un còdec del recorregut |

C baixa a B i B baixa a A quan falta alguna cosa, i C passa a B si el descodificador falla en marxa.

## Posar-hi un altre recorregut

1. **Fotogrames.** Una imatge per fotograma en una o més mides (`scripts/build-tour.mjs` ho fa
   des de vídeos: retalla, escala amb Lanczos, AVIF). Per al motor C, a més,
   `node scripts/build-tour-video.mjs`: H.264 (i VP9) amb un fotograma clau cada 8, sense
   fotogrames B, en fitxers de 16 fotogrames i un `manifest.json` amb la mida de cada un.
2. **Descripció.** Un objecte `TourMedia`:

   ```ts
   const media: TourMedia = {
     count: 550,                       // fotogrames
     map: [...],                       // opcional: lloc de cada fotograma al llarg del moviment (0 → 1)
     focus: [[0, 0.36], [90, 0.43]],   // opcional: on és el subjecte, per a pantalles que retallen
     images: {
       tiers: { hd: { w: 2560, h: 1440 }, md: { w: 1920, h: 1080 }, sm: { w: 864, h: 1536 } },
       url: (tier, frame) => `/tour/${tier}/${String(frame + 1).padStart(4, '0')}.avif`,
       pick: (quality, portrait) => (portrait ? 'sm' : quality >= 1440 ? 'hd' : 'md'),
     },
     video: {                          // opcional: sense això, el motor C baixa a B
       manifestUrl: '/tourv/manifest.json',
       segmentUrl: (variant, segment) => `/tourv/${variant}/${String(segment).padStart(3, '0')}.bin`,
     },
   };
   ```

   El de ModularDom és `src/components/tour/media.ts`.
3. **Motor.** `new ScrollTourEngine(canvas, media, { kind, quality, onFirstFrame })`, i a cada
   refresc `engine.setTarget(p)` (posició del scroll, 0 → 1) i `engine.step(dt)`.
   `engine.resize()` quan canvia la mida; `engine.destroy()` en sortir.
4. **Parades i textos.** No són del motor: la pàgina llegeix `engine.p` / `engine.frame` i hi
   lliga els seus textos (a ModularDom, `Tour.tsx` amb GSAP ScrollTrigger i `STATIONS`).

## Regles que el motor fa complir

- Mai es dibuixa una imatge de menys resolució ampliada. Si l'exacta encara no està
  descodificada, es manté la nítida més propera i se substitueix tan bon punt hi és.
- La GPU té un nombre fix de textures (un fons reutilitzat), mai tot el recorregut.
- El canvas té tants píxels com la pantalla (fins a DPR 3), però no més dels que té la imatge.
- No hi ha filtres, interpolació entre fotogrames ni correccions de color: la imatge tal com és.
- Amb la pestanya amagada no es fa res.
