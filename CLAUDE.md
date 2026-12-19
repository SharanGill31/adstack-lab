@AGENTS.md

# AdStack Lab

AdStack Lab is a demo publisher ad stack. It shows a TCF v2.2 CMP, Prebid.js and Google Publisher Tag (GPT) working together, with lazy loading, viewable refresh, key-value targeting, zero layout shift and a debug panel. It is built for a client network of 80–90 news sites. Some of those sites run Prebid + GAM, some run GPT only, and some use custom wrappers. So the ad core is vendor-agnostic, and adding a site or a slot is a config change only.

The demo has two fictional publications in one codebase:

| Site id        | Name             | Mode         | Notes                          |
|----------------|------------------|--------------|--------------------------------|
| `daily-ledger` | The Daily Ledger | `prebid+gpt` | news, with an Elections section |
| `pitchside`    | Pitchside        | `gpt-only`   | sports                         |

Routes: `/` (publication list), `/[site]` (front page), `/[site]/[slug]` (server-rendered article).

Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full design: interfaces, load and route-change sequences, refresh and lazy rules, known limitations and milestones.

## Stack

- Next.js 16 App Router, with `cacheComponents` and `partialPrefetching` on. **Read `node_modules/next/dist/docs/` before writing Next code**; see AGENTS.md. Route `params` are Promises. A route you navigate away from stays mounted but hidden in `<Activity>`: its effects are cleaned up and its DOM remains. `app/[site]/layout.tsx` sets `ensureStatic = 'navigation'`: pages must stay fully static (no `cookies()`, `headers()` or server `searchParams`). Both `[site]` pages export `instant = false`, because they read `params` directly for content lookup.
- React 19, TypeScript (strict), Tailwind CSS 4.
- `prebid.js` **11.39.0** (exact pin), `@iabtechlabtcf/core` + `@iabtechlabtcf/cmpapi` (exact pins), `web-vitals`.
- Vitest (jsdom) for unit tests, Playwright for E2E.

## Architecture rules (non-negotiable)

1. `src/ads/core` and `src/ads/features` are framework-agnostic TypeScript. They contain **no React and no direct vendor globals** (`googletag`, `pbjs`, `__tcfapi`). Browser APIs such as IntersectionObserver, timers and visibility are reached through the injected `AdEnv`. ESLint enforces this (`eslint.config.mjs`), including `src/ads/config`.
2. Vendors sit behind the interfaces in `src/ads/core/types.ts`: `AdServer` (GPT), `HeaderBidder` (Prebid) and `ConsentProvider` (CMP). Each implementation lives in its own folder under `src/ads/providers/<vendor>/` or `src/ads/consent/<cmp>/`. Only those folders may touch vendor globals or import vendor packages. `src/ads/runtime.ts` is the composition root: the only module that creates concrete providers.
3. Slots, bidders and sites are **data** in `src/ads/config`, validated by `config/validate.ts`. Adding a slot or a publication must be a config change only.
4. The site mode (`"prebid+gpt"` | `"gpt-only"`) is resolved once, in the runtime, by passing `headerBidder` or `null` to the AdManager. Core must never branch on the mode string.
5. The typed event bus in `src/ads/core/events.ts` is the **only** way the debug panel learns what happened.
6. `src/ads/react` is a thin layer: `AdProvider` (one AdManager per page view, handles route changes), `AdSlot` (reserved container), `ConsentBanner` and `AdDebugPanel`. Keep logic out of it.
7. Pages stay server components. Ad code is client-only, and Prebid is loaded with dynamic `import()`.
8. **No ad request of any kind before the reader decides on consent.** That covers vendor scripts too.
9. **Zero layout shift.** Every slot reserves its largest height for the current breakpoint, in server-rendered CSS, before any script loads.
10. Keep it simple: no state library, and no abstractions beyond these interfaces.

## Commands

| Command              | What it does |
|----------------------|--------------|
| `npm run dev`        | dev server (http://localhost:3000) |
| `npm run build`      | production build |
| `npm run lint`       | ESLint |
| `npm run typecheck`  | `next typegen && tsc --noEmit` |
| `npm test`           | Vitest unit tests (`npm run test:watch` to watch) |
| `npm run test:e2e`   | Playwright E2E (desktop + mobile Chromium); builds and starts the app on port 3100 |
| `npm run gvl:update` | refresh `public/gvl/vendor-list.json` from the official GVL (only the vendors in `consent/iab-tcf/vendors.json`) |
| `npm run check`      | lint + typecheck + unit tests: run before every commit |

Demo URL flags: `?adsdebug=1` shows the debug panel. `?adsmock=1` injects mocked Prebid bids through the debugging module, and the panel labels them MOCKED.

## Coding conventions

- TypeScript strict. No `any`; use `unknown` and narrow it. Export types from `core/types.ts` and don't redeclare them.
- File names are kebab-case for TS modules and PascalCase for React components. Use named exports, with no default exports outside `src/app`.
- Keep functions pure where possible. Rules such as `canRefresh` and `buildPageTargeting` are pure functions with unit tests. Inject time, timers and observers through `AdEnv`; never call `Date.now()` or `window` directly in core or features.
- Provider methods must not throw into core. They log by emitting an `error` event and degrade, for example an empty auction result on Prebid failure or timeout.
- Every async step in `AdManager` checks a `destroyed` guard so late results from a previous page view are ignored.
- Mock content lives in `src/content` (typed data + accessors in `index.ts`); site chrome components in `src/components`.
- Tailwind for page chrome. Ad-slot reserved heights use the `.ad-slot` rules in `globals.css`, driven by CSS custom properties, because the slot heights come from config.
- Unit tests sit next to the code as `*.test.ts`, and use the fakes in `src/ads/testing/fakes.ts`. E2E specs go in `e2e/`, and E2E uses `?adsmock=1` for deterministic bids.

## Workflow

- Use npm 11.21.3 (the `packageManager` field; `npx npm@11.21.3 install`) when changing dependencies: an older npm writes a lockfile that `npm ci` on CI rejects.
- Work on branch `feat/adstack-lab`, one milestone per commit (see `docs/ARCHITECTURE.md` § Milestones).
- **Run tests and lint before every commit:** `npm run check`, plus `npm run test:e2e` when a change touches pages or ad behaviour. Don't commit on red.
- Keep `docs/ARCHITECTURE.md` in sync when an interface, sequence or decision changes.
