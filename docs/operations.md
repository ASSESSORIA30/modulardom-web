# Operació: què està apagat i com s'encén

Tot el que toca dades reals està **desactivat per defecte**. S'activa amb variables d'entorn al
servidor (Vercel → Settings → Environment Variables), mai amb codi que arribi al navegador.

| Variable | Què fa | Per defecte |
|---|---|---|
| `CRM_TARIFF_URL` | Adreça JSON de la tarifa publicada pel CRM (`…/api/configurador/tarifa`). El servidor la llegeix; el navegador mai. | buida: no es calcula res |
| `PRICING_PUBLIC` | `true` perquè el configurador mostri el pressupost orientatiu i es pugui descarregar. Cal també la tarifa. | apagat |
| `CRM_LEAD_URL` | Endpoint del CRM que rep els leads (vegeu `crm-integration.md`). | buida |
| `CRM_LEAD_SECRET` | Secret compartit per signar cada lead (HMAC-SHA256). | buit |
| `CRM_LEADS_ENABLED` | `true` per enviar leads de debò. Calen les dues anteriors. | apagat |
| `CRM_PROTECTION_BYPASS` | Només per a proves contra una previsualització del CRM protegida per Vercel (capçalera `x-vercel-protection-bypass`). | buit |
| `FORMSPREE_URL` | Formulari de Formspree que envia per correu cada sol·licitud a ModularDom. El servidor hi envia; el navegador mai. `off` l'apaga. | `https://formspree.io/f/mkopwkyo` |
| `ADMIN_TOKEN` | Token per a `/api/admin/tariff`. Sense ell, la ruta respon 404. | buit |
| `SITE_URL` | Adreça pública (canonical, sitemap, dades estructurades). | la de Vercel |
| `SITE_INDEXABLE` | `true` només a producció: treu el `noindex` i obre `robots.txt`. | apagat |

Interruptors de contingut (no secrets) a `src/content/site.ts`: reclam de preu, logotip, WhatsApp,
àrea de clients, imatge de tancament.

## Preus: on són i on no

- La tarifa viu al CRM (Administració › Tarifes) i només hi tenen accés els usuaris de direcció.
  Aquesta web **no en té cap còpia**: ni al repositori, ni a `public/`, ni al JavaScript del client.
- `POST /api/quote` calcula al servidor i retorna només un import per concepte, l'IVA i el total.
  No retorna preus unitaris, imports abans de descompte ni percentatges (`src/server/quote.ts`).
- Administració de tarifes: es fa al CRM. `/api/admin/tariff` (amb `ADMIN_TOKEN`) només permet
  comprovar quina tarifa fa servir la web i forçar que la torni a llegir; no retorna preus.
- Proves: `npm test` (31 proves; inclou la paritat amb el motor original de ModularDom).

## Límits de peticions i antispam

- Cada formulari porta un camp trampa i un temps mínim d'ompliment; només s'accepten peticions
  des de les pàgines de la mateixa web.
- `src/server/rate-limit.ts` limita per adreça dins de cada instància del servidor (atura un
  script insistent).
- El límit **durador** dels formularis és al CRM, a la seva base de dades: per visitant (la web
  hi envia un pseudònim de l'adreça, mai l'adreça), per servidor i global. No cal cap servei
  de pagament. `/api/quote` no recull dades personals i només té el
  límit per instància; si mai se n'abusa, s'hi pot afegir una regla al Firewall de Vercel.

## Descàrrega del pressupost

Calen les tres coses alhora: tarifa publicada (`CRM_TARIFF_URL`), `PRICING_PUBLIC=true` i la recepció
de leads activa. Si en falta cap, el botó no lliura cap PDF i el visitant veu que no s'ha enviat res.
A producció, a més, cal la política de privacitat publicada (vegeu a sota). Les rutes del CRM
(`/api/web/quotes`, `/pdf`, `/recover`, `/visit`) es dedueixen de `CRM_LEAD_URL`: no hi ha cap variable nova.

## Correu de les sol·licituds (Formspree)

Cada formulari (`/api/lead`: informació, pressupost, visita, MINERAL) s'envia a dos canals: el CRM i
un correu a ModularDom a través de Formspree. La sol·licitud es dona per rebuda quan almenys un dels
dos l'ha acceptada; si cap ho fa, el visitant veu que no s'ha enviat. Una repetició no s'envia dues
vegades. La descàrrega del pressupost continua necessitant el CRM (hi desa el PDF i l'historial).

Formspree és un encarregat de tractament més (rep nom, correu i telèfon): ha de constar a la política
de privacitat, i passa pel mateix interruptor (`PRIVACY_POLICY.published`). Al panell de Formspree, el reCAPTCHA del formulari ha
d'estar desactivat (l'enviament és de servidor a servidor; l'antispam ja el fa la web).

## Privacitat

`PRIVACY_POLICY.published` és `true` des del 2 de desembre de 2026, per decisió de ModularDom:
producció ja pot enviar formularis al CRM i a Formspree. Posar-lo a `false` torna a tancar els dos
canals alhora. La política (`src/content/legal.ts`) anomena Vercel, Supabase i Formspree com a
proveïdors.

## Recursos pendents del client

Logotip vectorial · fotografies d'obres reals · models MINERAL ·
validació dels textos legals i dels tractaments efectius abans de l'activació a producció.
