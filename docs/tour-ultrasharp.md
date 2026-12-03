# Recorregut UltraSharp: diagnòstic, tres motors i resultats

**Decisió (3/12/2026): aprovat el motor A — Canvas 2D UltraSharp en mode Directe.** Ara és el motor de la
portada a `feature/tour-ultrasharp`, convertit en el paquet `packages/skytop-ultrasharp`. Els motors B i C,
el comparador `/lab/tour` i el vídeo del recorregut són a la branca `experiment/tour-engines-abc`.
Aquest document recull l'estudi que va portar a la decisió.

## 1. Per què es veia borrós

El motor de producció (`src/components/tour/engine.ts`) prioritza la posició sobre la nitidesa.
Cada fotograma existeix també a 768 × 432 («proxy»). Quan el fotograma complet del punt exacte no
està descodificat, `pick()` mostra el proxy ampliat a tota la pantalla en lloc d'un fotograma
nítid veí. Un AVIF de 2560 × 1440 triga desenes de mil·lisegons a descodificar-se a la CPU; en
moviment la càmera passa pels fotogrames més de pressa del que es descodifiquen, i el proxy surt
sovint. `?tourtier=hd` ho empitjora: els fotogrames són més grans i triguen més.

Mesurat amb el mateix scroll (percentatge dels refrescos en moviment amb un proxy en pantalla):

| Motor de producció | lent | normal | ràpid | enrere | enrere ràpid |
|---|---|---|---|---|---|
| `?tourtier=hd` (2560) | 18 % | 10 % | 29 % | 14 % | 51 % |
| per defecte (1920) | 0 % | 0 % | 4 % | 0 % | 18 % |
| mòbil per defecte | 0 % | 5 % | 7 % | 0 % | 15 % |

El proxy conserva una desena part del detall (variància del laplacià a 2560 × 1440: 13 contra 122
a l'entrada; 19 contra 248 a l'escala). Les altres dues causes són menors: sense `tourtier` les
màquines que no es consideren «fortes» es mouen a 1920 (un 70 % del detall de 2560) i només passen
a 2560 en repòs; i al mòbil el fotograma fa 864 × 1536, menys que la pantalla d'un iPhone.

## 2. Qualitat real del material original

| | Vídeo 1 | Vídeo 2 |
|---|---|---|
| Format | HEVC Main 10, 3838 × 2160, 24 fps | igual |
| Bitrate | 35,9 Mb/s | 34,0 Mb/s |
| Fotogrames clau | 1 de 361 | 1 de 194 |

- **No hi ha detall real de 4K.** Reduir a 1440p i tornar a ampliar dona pràcticament la mateixa
  imatge (SSIM 0,973–0,979). A 4K la nitidesa per píxel és un terç de la que té a 1440p: el
  material està generat o ampliat per sobre del seu detall real.
- **Sí que n'hi ha per sobre de 1080p.** Passar per 1080p perd un 23–25 % de detall respecte de
  1440p. La resolució útil és 1440p.
- És vídeo generat amb IA: textures suaus i detall fi inventat. Aquest és el sostre de qualitat:
  cap motor pot mostrar més detall del que hi ha.
- Amb un sol fotograma clau, el vídeo original no es pot recórrer tal com és: cal recodificar-lo.
- La conversió no és el problema: l'AVIF 2560 conserva el 98 % del detall de l'original a 1440p.
  El 1920 en conserva el 70 %; el proxy, l'11 %.

Comparatives al 100 % (original · AVIF 2560 · AVIF 1920 ampliat · proxy ampliat):
`docs/tour-ultrasharp/font-entrada.jpg`, `font-menjador.jpg`, `font-escala.jpg`, `font-cuina.jpg`.

## 3. Formats

Mateixos 64 fotogrames a 2560 × 1440, contra l'original reduït amb Lanczos:

| Format | KB per fotograma | SSIM |
|---|---|---|
| AVIF actual (q56, 4:2:0) | 172 | 0,982 |
| H.264, clau cada 8, CRF 16 | 147 | 0,990 |
| H.264, tot fotogrames clau, CRF 17 | 266 | 0,985 |
| VP9, clau cada 8 | 102 | 0,990 |
| AV1, clau cada 8 | 119 | 0,990 |

El vídeo de GOP curt és més fidel que l'AVIF actual, pesa menys i el descodifica el maquinari de
vídeo del dispositiu. No s'ha generat res a 4K en imatges (no hi ha detall que ho justifiqui i la
descodificació seria massa lenta); el motor C sí que té una variant 4K per poder-la jutjar.

Recorregut sencer en vídeo (`public/tourv/`): H.264 1080p 50 MB · 1440p 71 MB · 4K 96 MB ·
vertical 1216 × 2160 39 MB; VP9 1440p 55 MB · vertical 27 MB. Les imatges actuals: 2560 77 MB.

## 4. Els tres motors

Tots tres comparteixen la càmera i la coreografia de producció, i una regla: **mai un fotograma de
baixa resolució ampliat**. Si l'exacte no hi és, es manté el nítid més proper.
Arquitectura i reutilització: `docs/scrolltour.md`.

- **A · Canvas 2D UltraSharp.** Les imatges actuals, sense proxies, més descodificadors en paral·lel,
  més memòria i precàrrega al voltant de la càmera.
- **B · WebGL2 UltraSharp.** El mateix, amb cada fotograma copiat a una textura de la GPU (un fons
  fix de textures reutilitzades) i dibuixat amb un shader sense filtres. WebGL2 directe: Three.js
  no hi aportaria res, només pes.
- **C · WebGL2 + WebCodecs.** El recorregut com a vídeo H.264 amb un fotograma clau cada 8 i sense
  fotogrames B. El scroll no reprodueix el vídeo: demana un fotograma i es descodifica el seu GOP.
  En salts llargs es descodifiquen només els fotogrames clau del camí. Al mòbil fa servir un
  vídeo vertical de 1216 × 2160 (les imatges verticals fan 864 × 1536).
  Si no hi ha WebCodecs o cap còdec compatible, baixa a B; sense WebGL2, a A.

## 5. Resultats (entorn de proves SENSE GPU)

Chromium sense GPU: WebGL per programari (SwiftShader), vídeo descodificat per programari, 4 nuclis.
**Aquests números no validen el rendiment de B ni de C en un Mac o un iPhone**: allà la còpia a
textura i la descodificació de vídeo les fa el maquinari. Sí que validen que funcionen, que cap
motor nou mostra proxies i quin és el comportament quan la descodificació no dona l'abast.

Percentatge de refrescos en moviment amb el fotograma **exacte** en pantalla (la resta, un veí
nítid; mai un proxy), 1440 × 900, qualitat 1440p:

| | lent | normal | ràpid | enrere | enrere ràpid | descodificació |
|---|---|---|---|---|---|---|
| Producció (hd) | 39 % (+18 % proxy) | 42 % (+10 %) | 28 % (+29 %) | 41 % (+14 %) | 23 % (+51 %) | 107 ms |
| A | 95 % | 77 % | 62 % | 88 % | 31 % | 79 ms |
| B | 89 % | 55 % | 30 % | 60 % | 18 % | 82 ms |
| C (programari) | 100 % | 25 % | 8 % | 73 % | 11 % | 106 ms |

A 1080p: A manté el fotograma exacte el 94–100 % (68 % enrere ràpid); C per programari, 60 % a
velocitat normal. Mòbil emulat (390 × 844): A 71–100 %; C per programari 20–89 %.
C a 4K per programari no és viable (175 ms per fotograma).

Altres mesures: primer fotograma 150–220 ms en local; CLS 0,000–0,001; bloqueig del fil principal
0–21 ms (6,7 s amb C a 4K per programari). Memòria estimada: A 209 MB, B 549 MB, C 615 MB a 1440p.

Captures: `docs/tour-ultrasharp/motors-en-moviment.jpg` i `motors-en-repos.jpg`
(producció · A / B · C).

## 6. Què falta comprovar en maquinari real

- B i C en un Mac amb Safari i Chrome i en un iPhone: FPS, descodificació per maquinari de l'H.264
  de 2560 × 1440 i del vertical de 1216 × 2160, i memòria de GPU.
- Que Safari accepti `VideoFrame` com a font de textura i el format AVCC amb `description`
  (és el camí estàndard; aquí només s'ha pogut provar a Chromium).
- El panell de diagnòstic diu si el vídeo es descodifica per «maquinari» o «programari».

## 7. Evolució a 3D real (no implementada)

Lusion renderitza geometria 3D en temps real: cada fotograma es dibuixa a la resolució de la
pantalla, per això és nítid en qualsevol moviment. Un recorregut gravat no ho pot igualar del tot:
el seu sostre és el detall del vídeo. Per arribar-hi caldria la casa en 3D (Blender → GLB, textures
PBR, il·luminació precalculada, càmera lligada al scroll amb Three.js). Demana el model
arquitectònic o modelar la casa de nou, i setmanes de feina; a canvi dona nitidesa a qualsevol
resolució, llibertat de càmera i un pes molt menor. Gaussian Splatting no és adequat aquí: necessita
moltes fotografies o un vídeo real de l'espai, i el material és generat.

## 8. Moviment residual i mode DIRECT SCROLL

**Símptoma:** en deixar de fer scroll, la imatge s'atura i després encara avança 1–3 fotogrames.

**Causes, confirmades:** (1) Lenis (`lerp 0.135`) continua movent la pàgina uns 350 ms després de
l'últim gest de la roda; (2) la càmera la segueix amb una molla (`OMEGA` 30 roda / 17 tàctil), una
segona inèrcia encara més lenta; (3) amb el fotograma exacte encara sense descodificar, es mostra un
veí i se substitueix en arribar, de vegades passant per fotogrames intermedis, i la regla «el més
proper» podia mostrar-ne un per davant del scroll i tornar enrere.

**Comportaments** (selector a la pàgina de proves, `?motion=direct|soft|current`, motors A, B i C):

| | Pàgina | Càmera | Fotograma mostrat |
|---|---|---|---|
| **Directe** | scroll natiu dins del recorregut (Lenis no suavitza la roda; el trackpad i el dit conserven la seva inèrcia pròpia) | fotograma = posició del scroll, llegida a cada refresc | només avança cap al del scroll, mai el sobrepassa ni torna enrere; amb el scroll aturat, només l'exacte (un sol canvi com a màxim) |
| **Suau** | igual | seguiment amortit que s'estabilitza en uns 50 ms | igual |
| **Actual** | Lenis + molla | com fins ara | el més proper |

A més, en Directe i Suau el fotograma exacte i els tres següents en el sentit del moviment es
descodifiquen abans que res; al motor C, el GOP de l'exacte es descodifica només fins a ell.
Fora del recorregut, Lenis i totes les animacions de la web continuen igual.

**Mesures** (12 gestos amb aturades d'1,1 s, endavant i enrere; entorn sense GPU). «Aturades amb
residual»: aturades del scroll després de les quals la imatge encara ha canviat.

| Escriptori, 1440p | Aturades amb residual | Canvis màx. per aturada | Fotograma exacte en moviment | Retard mitjà |
|---|---|---|---|---|
| Producció | 10 de 11 (i 11 de 11 després del gest, fins a 8 fotogrames i 870 ms) | 2 | 28 % | 1,3 fotogrames |
| A · Actual | 9 de 11 (gest: fins a 8 fotogrames, 480 ms) | 1 | 39 % | 0,96 |
| A · Suau | 3 de 12 | 1 | 75 % | 0,34 |
| **A · Directe** | **0 de 12** | **0** | **99 %** | **0,02** |
| B · Directe | 4 de 12 (1 de 12 a 1080p) | 1 | 86 % (98 % a 1080p) | 0,97 |
| C · Directe | 5 de 12 (3 de 12 a 1080p) | 1 | 75 % (90 % a 1080p) | 1,6 |

| Mòbil emulat, gestos tàctils | Aturades amb residual | Canvis màx. |
|---|---|---|
| Producció | 12 de 12 | 6 |
| **A · Directe** | **2 de 12** | **1** (67 ms) |
| C · Directe | 11 de 12 | 1 (descodificació de vídeo per programari) |

Al mòbil, «després del gest» inclou la inèrcia pròpia del dit (la pàgina continua lliscant i la imatge
amb ella): és el comportament natiu i es respecta.

En Directe el residual de B i C ja no és el lliscament de 2–8 fotogrames sinó, com a molt, **un sol
canvi**, i només quan el descodificador no ha arribat a temps. Aquí passa perquè la GPU i el vídeo van
per programari; amb maquinari s'ha de comprovar al Mac i a l'iPhone amb el panell («Aturades del
scroll amb moviment residual»).

## 9. Versió candidata (motor A Directe a la portada)

- Escriptori: 2560 × 1440 (referència 1440p). Mòbil: 1216 × 2160 en pantalles denses (retall vertical a
  l'alçada completa de l'original, sense ampliar) i 864 × 1536 en la resta, o amb poca memòria o estalvi de dades.
- Sense proxies ni vídeo: fora `public/tour/xs`, `xp` i `public/tourv`.
- Prova de moviment (`packages/skytop-ultrasharp/testing/residual.mjs`, portada amb `?tourdebug=1`, sense GPU):
  escriptori 2–3 de 12 aturades amb un sol canvi tardà (≤ 100 ms), fotograma exacte el 91–92 % del temps en
  moviment, retard 0,2 fotogrames; mòbil (tàctil) 4 de 12 amb un sol canvi (≤ 70 ms), 72 %. Cap aturada
  amb més d'un canvi: per construcció, amb el scroll aturat només pot aparèixer el fotograma exacte, i només
  canvia si encara no estava descodificat.
