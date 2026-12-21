# ModularDom web

Corporate website for ModularDom (Next.js). Project-level skills live in `.claude/skills/`; sources and pinned commits are in `skills-lock.json`.

## Token budget rules

- **Load only the skills the task needs.** Never invoke several overlapping skills "just in case". Pick by task:
  - New page/section visual design: `design-taste-frontend` (primary) **or** `frontend-design`, not both.
  - React/Next.js code, data fetching, performance: `vercel-react-best-practices`.
  - `animate`, `review-animations`, `apple-design`, `emil-design-eng`, `mobile-native` and `break-ui` live in `.claude/skill-library/` and load on demand through the `design-motion` index skill.
  - Building motion: `animate`. Reviewing motion: `review-animations`. Gesture/spring/material feel: `apple-design`.
  - Component polish and interaction details: `emil-design-eng`.
  - Mobile behaviour (100vh, tap states, notch, PWA): `mobile-native`.
  - Edge-case stress test of a component: `break-ui`.
  - Browser checks and screenshots: `webapp-testing`.
  - Marketing copy (headlines, CTAs, section text): `taste-copywriting`.
  - Workflow discipline (registry-managed, see `.skytop-skills/README.md`): `writing-plans` for multi-step work, `test-driven-development` for engine/server rules, `verification-before-completion` before claiming done, `requesting-code-review` / `receiving-code-review` around PRs. Load one at a time, only when the step needs it.
- **design-taste-frontend is large (~1,600 files).** Read its `SKILL.md`, then only the specific `references/*.md` or `assets/<folder>/` it points to for the current step. Never list, grep or read `assets/` wholesale (icons, photos and objects are thousands of files).
- **No bulk reads.** Search with targeted Grep/Glob before opening files; read files in ranges when they are long. Do not read `node_modules/`, `.next/`, lockfiles or generated output.
- **Don't repeat checks.** Don't re-run builds, tests, installs or file reads whose result is already known and unaffected by later changes. Re-verify only after a relevant edit.
- **Delegate wide searches** to a subagent only when they would otherwise pull many files into context.
- Keep answers and reports short; no restating of file contents already shown.

## Project map

- Home = scroll-driven tour + editorial sections. Tour: `src/components/tour/` (`Tour.tsx` choreography, `media.ts` sequence) on the SkyTop UltraSharp engine in `packages/skytop-ultrasharp/` (alias `@skytop/ultrasharp`). 3D house: `src/components/house3d/` (plain three.js, lazy chunk; `?house3d=hq` pins quality for screenshots). Sections: `src/components/sections/`. Every form: `src/components/ui/LeadForm.tsx`. Copy CAT/ES, page list and localized slugs (`NAV`, `href()`): `src/content/i18n.ts`. Client-pending switches: `src/content/site.ts`.
- Server only (`src/server/`, `src/app/api/`): tariff (read from the CRM, never shipped to the browser), public quote DTO, lead validation + signed delivery, PDF dossier, rate limit, env. Budget engine: `src/lib/configurator/engine.ts` (ported from ModularDom's own; import it only from server code and tests). Ops and integration contract: `docs/operations.md`, `docs/crm-integration.md`.
- `public/tour/` (2,200 generated AVIF in four sizes), `public/stills/` and the root `*.mp4` sources are binary: never list or read them. Rebuild with `npm run tour` (see README); `src/content/tour.json` and `stills.json` are generated too.
- Verify with `npm test` (engine parity + server rules), `npm run build`, and a Playwright run against `next start` (WebGL needs `--use-angle=swiftshader --enable-unsafe-swiftshader`). After a build, no tariff key (e.g. `construccio_m2`) may appear under `.next/static`.
- Branches: `main` = V1; `redesign/cinematic-v2…v4` earlier versions (v4 approved look); `redesign/cinematic-v5` = commercial build (awaiting client approval; do not merge, do not enable integrations).
- No invented data: no prices, tariffs, projects, models, certifications or deadlines. Company facts come only from www.modulardom.com (`COMPANY` in `site.ts`); its "proyectos realizados" look like renders and are NOT used as built work. Concept images are labelled as such. Forms must never claim a request was sent unless the server confirmed delivery.

## Conventions

- Registry-managed skills are listed in `.skytop-skills.lock.json`; never edit them, upgrade through skytop-agent-skills and check with `python3 .skytop-skills/verify.py`.
- Do not edit files under `.claude/skills/` or `.claude/skill-library/` by hand; update them with `npx skills add <source> --skill <name> -a claude-code -y` (this also refreshes `skills-lock.json`). A skill of the `design-motion` index comes back into `.claude/skills/`: move it back with skytop-agent-skills `tools/skill_library.py apply` (`python3 -I .skytop-skills/library.py check` fails until then).
- Default branch: `main`.
