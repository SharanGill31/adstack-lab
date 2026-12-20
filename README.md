# AdStack Lab

## Live demo

**https://adstack-lab.vercel.app**

Add `?adsdebug=1` to a publication URL to open the ad debug panel, and `?adsmock=1` to use mocked Prebid bids ([try both](https://adstack-lab.vercel.app/daily-ledger?adsdebug=1&adsmock=1)).

## Overview

A demo publisher ad stack: a TCF v2.2 consent manager, Prebid.js header bidding and Google Publisher Tag (GPT) working together on two fictional news sites. It is built with Next.js 16, React 19 and strict TypeScript.

| Site | Path | Mode |
|------|------|------|
| The Daily Ledger | `/daily-ledger` | Prebid + GPT |
| Pitchside | `/pitchside` | GPT only |

Both sites run the same ad code. The mode, slots, bidders and targeting are config.

## What it shows

- **Consent first.** No ad script or ad request goes out before the reader chooses. After "Reject all", bidders are blocked and GPT makes limited-ads requests.
- **Header bidding.** A Prebid auction runs before each ad request, with custom price buckets and a price floor, and the winning bid reaches GPT as `hb_*` key-values.
- **Lazy loading.** A slot runs its auction at one distance from the viewport and requests its ad at a closer one.
- **Viewable refresh.** A slot refreshes with a new auction only after 30 seconds, while it is in view in a visible tab, and at most 5 times.
- **Zero layout shift.** Every slot's height is reserved in server-rendered CSS.
- **Debug panel.** Consent, bids, targeting, slot activity and live LCP, CLS and INP.

## Run it

You need Node.js 24, the version CI uses, and npm. Turn off any ad blocker for `localhost`, or no ads will load.

```bash
npm ci
npm run dev
```

Open http://localhost:3000. If `npm ci` complains about the lockfile, use the npm version the project pins: `npx npm@11.21.3 ci`.

### URL flags

| Flag | Effect |
|------|--------|
| `?adsdebug=1` | Opens the ad debug panel |
| `?adsmock=1` | Replaces live bids with mocked ones, labelled MOCKED in the panel |

The flags are read when the first page of a publication loads, and stay on until a full page load. To change them, edit the URL and reload.

### A quick tour

1. Open [`/daily-ledger/northmere-council-election-date-set?adsdebug=1&adsmock=1`](http://localhost:3000/daily-ledger/northmere-council-election-date-set?adsdebug=1&adsmock=1). The panel says `awaiting-consent`, and the Network tab shows no ad requests.
2. Choose **Accept all**. Each slot shows its auction, the winning bid and the key-values sent to GPT. The page targeting includes `campaign_group=elections`, which comes from the site's config.
3. Scroll down. The lazy slots run their auctions and load as you approach them.
4. Keep the last ad in view for 30 seconds. It refreshes, and its targeting gains `refresh=1`.
5. Choose **Privacy settings** in the footer, then **Reject all**. The bidder shows as `blocked-consent`.
6. Open [`/pitchside?adsdebug=1`](http://localhost:3000/pitchside?adsdebug=1). The slots load with no auctions.

## How it is organised

| Folder in `src/ads` | Contents |
|---------------------|----------|
| `core/` | `AdManager`, the event bus, and the `AdServer`, `HeaderBidder` and `ConsentProvider` interfaces |
| `features/` | Lazy loading, refresh, targeting, batching, breakpoints and the debug panel's state |
| `config/` | Sites, slots, bidders and breakpoints, validated when they load |
| `providers/`, `consent/` | GPT, Prebid and the consent manager: the only code that touches vendor libraries |
| `react/` | A thin layer: `AdProvider`, `AdSlot`, `ConsentBanner` and `AdDebugPanel` |

`core` and `features` contain no React and no vendor globals, and ESLint enforces it. [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) has the full design: interfaces, sequences, decisions and trade-offs.

### Common changes

- **Add a slot:** add it to `config/slots.ts`, then add its id and ad unit path to each site in `config/sites.ts`. Place it in a page with `<AdSlot>`.
- **Switch a site's mode:** change `mode` in `config/sites.ts`. `prebid+gpt` also needs a `prebid` block.
- **Add a publication:** add its ad setup to `config/sites.ts` and its articles to `src/content`.
- **Use another wrapper or ad server:** implement `HeaderBidder` or `AdServer` in `providers/`, and create it in `runtime.ts`.

A mistake in the config fails the build and the tests, with every error listed.

## Checks

| Command | What it does |
|---------|--------------|
| `npm run check` | Lint, typecheck and unit tests |
| `npm run test:e2e` | Builds the app and runs Playwright on desktop and mobile Chromium |

Before the first E2E run, install the browser with `npx playwright install chromium`. The E2E tests load real ads from Google's test network, so they need internet access. CI runs every check on each push to `main` and `feat/**`, and on pull requests.

## Limits of the demo

- **Winning bids are not rendered.** Google's public test network has no Prebid line items, so GPT shows Google's test ads whichever bid wins. The panel and the E2E tests show that the bid reached GPT.
- **The consent manager is not registered with the IAB.** It uses a placeholder CMP id, and production needs a registered CMP.
- **Live AppNexus test bids are not guaranteed.** Use `?adsmock=1` for predictable ones.

The [full list](docs/ARCHITECTURE.md#11-known-limitations) is in the architecture doc.
