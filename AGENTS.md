# Trippo — notes for AI coding agents

Shared instructions for **any** AI agent working on this repo (Claude Code, Antigravity, etc.).
`CLAUDE.md` just imports this file, so keep everything here — one source of truth.

## What this is
Trippo (https://trippo.top) is an offline-first travel-planner PWA. Plain HTML/CSS/vanilla JS
ES modules — **no build step, no bundler, no npm dependencies** for the site itself.

- `index.html` — single page, all markup and modals
- `js/` — ES modules: `app.js` (entry/boot), `state.js` (shared state + safe storage),
  `planner.js`, `places.js` (Daily: `buildDayStops()` keeps the hotel locked as each day's base, an airport/station first on day 1 is the arrival), `places-autocomplete.js`, `maps.js` (Leaflet + tile providers),
  `wishlist.js`, `bookings.js` (Trip.com / Booking / Google Flights deep links),
  `travel-payouts.js`, `tools.js`, `weather.js`, `settings.js`, `collab.js` ("Plan with Friends"),
  `db.js` (Supabase auth), `sync.js` (offline-first cloud sync), `ai.js` (AI assistant/copilot;
  copilot chats saved per trip on-device), `ai-plans.js` (saved AI plans, max 24, + compare),
  `day-planner.js` ("Plan my days" in a stop's Planner sheet: an editor for that city's days — rename with Photon place search, retime, swipe to remove; Save rewrites only changed days, never hotels/stations),
  `day-trips.js` (Daily tab "Day trips": Gemini + Search ideas, cached per city; can insert a 1-night stop),
  `budget-estimator.js` (per-stop cost estimates in the Trip Budget modal), `budget-tracker.js`
  (expenses tagged by stop/category, who paid, settle up, booking prices → `bk_*` expenses),
  `travel-profile.js` (AI travel profile used by every AI prompt), `booking-import.js` (Gemini reads a pasted
  confirmation / screenshot / PDF and fills a stay or travel-leg form for review), `trip-checkup.js` (quick checks +
  Gemini review, book-ahead .ics, before-you-go list), `today.js` (Day view / Today: now-next, running late,
  rainy-day swaps, driver cards, home Today card), `fare-watch.js` (home "Flight prices" card: real fares
  for each upcoming trip's first flight leg, checked every 12 h, drop alerts),
  `memberships.js` (loyalty numbers in Settings, matched to flights by airline code and stays by hotel brand, copy chip),
  `travel-days.js` (every leg with its date, "Leave by" for flights/trains on the Day view, the trip calendar .ics with
  check-in and leave-by alerts; country per stop from Photon reverse, cached, decides international), `trip-docs.js` (boarding passes / PDFs on a flight, stay or trip; IndexedDB on the
  device only, not synced or backed up),
  `explore-layers.js` (map Layers: Sights from OpenStreetMap/Overpass, Famous nearby from Wikipedia, AI Neighborhoods
  fetched for the whole trip at once, Metro & tram per city, High-speed rail, Thrift & vintage shops from the
  shopping-bag button on the Daily and Wishlist maps; caches in IndexedDB, not localStorage)
- `styles/main.css`, `styles/components.css`
- `sw.js` — service worker with a static-asset cache list
- `data/highspeed-rail.json` — the Route map's High-speed rail layer (OSM railway=rail + highspeed=yes, simplified);
  rebuild with `node data/build-highspeed-rail.js` (slow: ~60 Overpass queries, busy servers are retried/split)
- `worker/` — separate Cloudflare Worker (Gemini-backed "Edge AI"), deployed with wrangler
- `tests/` — standalone Node scripts that drive Chrome via CDP; not a test framework

## Commands
Node comes from a system install if present, otherwise Antigravity's bundled
`C:\Users\Jacob\AppData\Roaming\Antigravity\bin\agy-node.cmd`. The `.cmd`/`.ps1` launchers pick automatically.

- Local dev server: `node dev-server.js` → http://127.0.0.1:8080/
- Tests: `node tests/run-all.js` (core suite, needs the dev server), `--all` for every test; see `tests/README.md`
- Browser tests save screenshots to `tests/artifacts/` (gitignored)
- Deploy: `node deploy-to-github.js` — runs `git add .`, commits, pushes `main`; GitHub Pages serves it in ~30s

## Releasing a change (version bump)
The version string appears in several places and they must match, or users get stale cached files:
- `js/app.js` → `CURRENT_VERSION`
- `sw.js` → `CACHE_NAME = 'trippo-cache-vX.Y.Z'`
- `index.html` → the "My Trips vX.Y.Z" header badge and every `?v=X.Y.Z` query string
  (the `<title>` is the search-result title and deliberately has no version)
- `js/tools.js` → `trippoVersion` (share export) and `version` (full backup)
Bump all of them together (`tests/test-transpacific-and-locking.js` checks they match) for any user-visible change. If you add a new JS/CSS/image file the app
needs offline, add it to `STATIC_ASSETS` in `sw.js`.

## Cloud sync (offline-first)
- localStorage is the source of truth; js/sync.js uploads changed/deleted items (content-hash diff vs
  `trippo_sync_v1`) after saves, on start/sign-in, on foreground and when back online.
- Full objects go in a `data` jsonb column; schema lives in `supabase/full-sync-migration.sql` (run manually
  in the Supabase SQL editor). Code falls back to the legacy columns if it hasn't been run.
- Test: `node tests/test-offline-sync.js` (fake in-memory backend, no account needed).
- Every new JS module must also be listed in `STATIC_ASSETS` in `sw.js` or offline cold starts break.
- The Supabase project is on the free plan, which pauses it after a week of low activity (its URL then stops
  resolving, so sign-in, sync, Plan with Friends and crash reports all fail). `.github/workflows/supabase-keepalive.yml`
  pings it twice a day; if that workflow starts failing, resume the project in the Supabase dashboard.
- Weekly encrypted backups: `.github/workflows/cloud-backup.yml` + `supabase/cloud-backup.sql`; the
  private key is only on the owner's PC. See `backup/README.md`. Never commit a private key.

## Affiliate links (Travelpayouts, as of Oct 2026)
- IDs: account / marker **785709**, Trippo project / trs **581802** (the tp-em.com script uses the project ID).
  Links before v2.4.47 wrongly used 581802 as the marker. All partner links go through `partnerLink()` in
  js/travel-payouts.js (tp.media, fresh click each time); campaign_id/p per program are in `PARTNER_PROGRAMS`.
- Wired: Aviasales, Klook, Tiqets (tour cards + place tickets), Airalo, Yesim, Saily (eSIM), QEEQ (car card),
  Kiwitaxi (transfer card), WeGoTrip (audio tours card); Localrent is in `PARTNER_PROGRAMS` but unused. Also joined
  but not wired: GetRentacar, Economybookings, KKday, Go City and others. Small airports (LFT, BTR, LCH, AEX) show
  sidebar deals from nearby hubs (`NEARBY_HUBS`).
- **Not joined:** GetYourGuide, DiscoverCars, Omio, Booking.com, Trip.com. Travelpayouts locks them until
  trippo.top has ~3 months of steady traffic, so links to them currently earn nothing. The DiscoverCars
  `a_aid=` and Omio `cmp=` parameters in the app are not real tracking.
- Proper links come from each program's "Generate links" tool in the Travelpayouts dashboard.
- The `tp-em.com` tracking script only loads on booking/flight screens (`loadPartnerTracking()` in
  js/state.js) because it gets full page access; keep it that way.
- The account has no payout method yet; only the owner can add it.
- To add a program: generate a link in Travelpayouts, switch on "Full link" in its ⋮ menu, copy campaign_id and p
  into `PARTNER_PROGRAMS`.
- Real flight prices: the Travelpayouts API has no CORS and needs a secret token, so it goes through the worker
  (`GET /flight-prices`, `/flight-deals`, token in the `TP_TOKEN` wrangler secret). Live since v2.4.48 at
  https://trippo-ai-worker.trippo-ai-worker.workers.dev (`FLIGHT_PRICES_URL` in js/travel-payouts.js; empty = AI
  estimates only). Redeploy the worker with `npx.cmd wrangler@4 deploy` in `worker/` (PowerShell blocks `npx.ps1`).
  The data is cached searches: exact days are often empty (the app retries the month) and small airports like LFT
  have almost none. See worker/README.md.

## Rules
- **Never commit secrets.** `.env`, `site-credentials-and-services.csv`, `SITE_MANAGEMENT_DIRECTORY.md`,
  the Telegram bot (`telegram-bridge.js`, `bot-controls/`, `scripts/`) are gitignored on purpose.
  Because deploy does `git add .`, check `git status` before deploying if you created new files.
- Don't deploy unless the user asks. Deploying = publishing to the live site.
- Keep it dependency-free vanilla JS; CDN libraries (Leaflet etc.) are loaded in `index.html`.
- UI icons are line icons from an inline SVG sprite at the top of `index.html` (Tabler Icons, MIT).
  Use `icon('name')` from `js/state.js` in JS, or `<svg class="ico"><use href="#i-name"/></svg>` in HTML.
  Don't add emoji to buttons/badges; to add an icon, append its `<symbol id="i-name">` to the sprite.
  Emoji are still fine for content: place categories, sample trips, weather, chat text.
- Don't delete `google493bf46685196747.html` — it keeps Google Search Console ownership verified.
  `robots.txt`, `sitemap.xml` and `og-image.jpg` are also served on purpose.
- Check mobile layout (iPhone safe areas) for UI changes — most users are on phones.
- Search-as-you-type boxes use `searchOSM()` in js/state.js (Photon, works in mainland China). Never call
  nominatim.openstreetmap.org on every keystroke — its usage policy forbids it; one-off lookups are fine.
- Adding a stop mid-route goes through `insertStop()` in js/planner.js (places, round-trip legs and a booked
  leg follow along); new cities go before the trip's flight home (`endsAtHome()`).

## Working with two AI tools
The user switches between Claude Code and Antigravity on this same folder. Git is the handoff:
commit (or at least don't leave half-finished edits) before switching, and don't have both
agents edit at the same time. Read `git log -5` / `git status` at the start of a session to see
what the other tool did.
