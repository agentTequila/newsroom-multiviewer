# Newsroom Multiviewer v2 — Design

**Date:** 2027-01-01
**Status:** Scope and approach approved in conversation; this written design needs the user's approval before planning starts.
**Supersedes:** `2026-12-31-newsroom-multiviewer-design.md` (v1, LAN server) for the shipped product. v1 remains in git history.

## 1. Intent and why

v1 proved the wall works for a Bangladeshi TV newsroom, but it needs a PC on the office LAN and only covers channels that were live on the day the catalogue was built. v2 turns the same idea into a **public, free, zero-setup live TV wall** that anyone can open, with Bangladesh as its home base and coverage for other countries too. It is also a portfolio piece: a fast, clean site built with an AI agent, live on a free Cloudflare Pages URL.

The visitor should get a useful, playing wall in one click. The first screen is a picker with four choices — **Local News**, **World News**, **Business**, **Sports** — plus **Open my last wall** if this browser already has one. Picking a category finds the highest-ranked channels that are live right now and builds a **Focus** wall: one large channel with smaller monitors around it. No signup, no installation, no channel hunting.

Everything personal stays in the visitor's browser: the wall, saved walls, favourites, custom links, and settings. The only server-side piece is one stateless Cloudflare Pages Function that answers "what is this channel showing live right now?", "which country is this request from?", and "which channel owns this video?". It stores nothing.

### Why this instead of multiview.world

- **It works with live streams as they really behave.** Broadcaster streams end and restart with new video IDs; multiview.world-style fixed links leave a dead tile. Ours follows the channel and swaps in the new stream, by default, with a visible switch to turn that off and manual **Resync** / **Resync all** when you want control.
- **You get a wall in one click, for your country and topic.** Local / World / Business / Sports presets fill a Focus wall with the top channels that are live right now, rather than showing an empty grid or a generic list.
- **It has Bangladeshi coverage and a country-aware catalogue.** English + Bangla search, country and category filters, official channels including ones that are offline at the moment (they come alive by themselves).
- **It is clean video, not YouTube in a box.** No YouTube controls, title, Share, "Watch on YouTube" or "More videos" overlay on any tile; our controls only appear on hover or selection, and an ended or paused player is covered or torn down immediately.
- **It gives you real wall features without an account.** Focus layouts with any tile promotable to the big screen, grids up to 16, drag to assign and swap, exclusive Listen with a volume slider, keyboard shortcuts, favourites, private saved walls, shareable wall links and a one-file backup.
- **Free and public.** Static files on Cloudflare Pages, one tiny function on the free tier, no database, no tracking, no data leaving the browser. Private repository, public site.

## 2. Goals, non-goals, anti-goals

### Goals

- Cloudflare Pages static site with no build step for the browser (plain HTML/CSS/ES modules), one stateless Pages Function under `/api/*`.
- First-run picker with Local News / World News / Business / Sports, country detection and manual country selection, and **Open my last wall** when a local wall exists.
- Preset build: top currently-live channels in the category, arranged as **Focus 4** (four channels), with clear notices for fallbacks and offline fillers.
- Catalogue of official YouTube channels with `country`, `categories`, per-category `rank`, optional Bangla name/aliases and logo. Enough verified coverage to make all four presets and country filtering genuinely useful.
- Wall layouts: grids 1, 2, 4, 6, 9, 12, 16 and Focus 4, 6, 9; up to 16 retained slots; any tile can be made the focus; hidden layouts keep assignments.
- Clean self-healing live tiles: auto-update toggle (on by default), per-tile Resync, Resync all, visible offline/error/retry states, no YouTube overlay ever visible.
- Wall interactions: assign from sidebar, drag a channel to a tile, drag tiles to swap, make focus, Listen exclusively, volume slider, solo expand, fullscreen, keyboard shortcuts and `?` help sheet.
- Sidebar: search (English + Bangla + aliases), category and country filters, pinned favourites, logos, live/offline dots, custom links, My Walls, Share, Backup.
- Local-only data in `localStorage`: current wall, My Walls (named layouts), custom links, favourites, auto-update, volume, home country. JSON backup export/import; manual wall share link.
- Responsive enough to use on a phone/tablet: picker, wall, sidebar drawer, Focus layouts, touch-friendly tap-to-assign; drag/swap is a desktop pointer enhancement.
- Works locally with `npm install` → `npm run dev` (Wrangler Pages dev) and tests with `npm test`; deployed automatically by Cloudflare Pages from the repo.

### Non-goals (v2)

- No accounts, login, profiles, PINs, roles, or server-side storage of any user data.
- No live-synced shared walls, no monitoring of what other people watch, no chat.
- No cable, IPTV, HLS, or non-YouTube sources.
- No recording, re-broadcasting, downloading, proxying video, or ad removal.
- No YouTube Data API key, OAuth, or paid services.
- No native apps, browser extension, or server to maintain.
- No LAN server in the shipped v2 app (the same frontend can be served by a Node adapter later; see §3).

### Anti-goals (would make v2 a failure)

- A grid of fixed video links that dies whenever a stream restarts.
- YouTube chrome, "Share", "More videos", or a paused end screen showing on tiles.
- A first visit that leaves the user staring at an empty grid or a channel list with no guidance.
- Automatic sync or sharing of walls, selections, audio, or history between devices.
- A feature that only works after the visitor creates an account or installs something.
- Heavy frameworks or build tooling that slows the site or makes the repo hard to run.

## 3. Constraints and external realities

- **YouTube embeds.** A broadcaster must allow embedding; if not, player errors 101/150 show "This stream can't be embedded" and stop automatic retries (manual Resync can try again). Every player starts muted because browsers block unmuted autoplay. Ads inside the stream are controlled by YouTube and may appear; we do not block them. `controls=0`, `rel=0`, `iv_load_policy=3`, `fs=0`, `disablekb=1` are used, but YouTube can still draw overlays when paused or ended, so the UI must cover/tear down those states (§7.3).
- **Live lookup is scraping.** The live video ID comes from `https://www.youtube.com/channel/<id>/live?hl=en` (or `/<handle>/live?hl=en`), parsed for a watch canonical plus `"isLive":true`; offline channels return the channel page. This is undocumented and can change. Parsing stays isolated and unit-tested with saved fixtures. A channel whose lookup is unreliable can still be a custom fixed-video link.
- **Cloudflare Workers free limits:** 100,000 Function requests/day, **10 ms CPU per invocation**, 50 subrequests per invocation, 6 simultaneous outgoing connections. Fetch wait time does not count as CPU, but parsing many HTML pages in one invocation could exceed 10 ms. Therefore `/api/live` resolves **one source per request**; there is no batch endpoint. Preset lookups and sidebar status checks run on the client with bounded concurrency. Function requests also count for Pages Functions; static asset requests do not.
- **Cloudflare egress vs YouTube is unverified from this machine.** The lookup works from Node here, but the production Function must be smoke-tested from Cloudflare's edge. GitHub CLI is already authenticated in this environment (account `agentTequila`), so the agent can create the private repo and push with the user's confirmation. Cloudflare is **not** authenticated. The first vertical slice (Function + minimal picker page) is verified locally through Wrangler Pages dev. If Wrangler's temporary deployment (`wrangler deploy --temporary`) works for a minimal resolver probe, use that for an early Cloudflare-edge egress check; otherwise the **user** connects Cloudflare Pages to the repo and the deployed `/api/live` is checked before building the rest of the wall. If YouTube blocks Cloudflare egress, stop and return to the user with the fallback options (all-static `embed/live_stream` or another free proxy host); do not silently ship a broken lookup. Subsequent pushes deploy automatically.
- **Who verifies what.** The implementing agent has a Chromium browser tool with live internet and YouTube playback (used for v1 verification) and runs all browser and catalogue checks itself. The agent can create/push the private GitHub repo using the existing `gh` login once the user approves that account; the Cloudflare Pages project is created by the user (or the agent if the user supplies Cloudflare login).
- **Geo detection is coarse.** Cloudflare gives country only through the Function's `request.cf.country`; no GPS or browser location permission is requested. Local dev has no country. Unknown values return `null`; the user can always choose a country manually.
- **Public site, private repo.** A private GitHub repo does not make the Pages site private; anyone with the URL can use it. No secrets or environment variables are required.
- **Browser storage.** `localStorage` is per browser and origin, typically around 5 MB. Data can be lost by clearing site data; Export backup is the recovery path. Storage failures must not break the current session.
- **Video weight.** Each YouTube player is heavy. Presets open four tiles; 12/16 tiles are opt-in. Players for hidden slots are destroyed and recreated when the layout grows.
- **No build step for browser code.** Plain ES modules. Node ≥ 20 for tests, Wrangler as a dev dependency for local Pages preview. `npm install` must not be needed to view the deployed site.

## 4. Approaches considered

1. **Extend the v1 Node/Express LAN server.** It already resolves live streams and stores shared custom links. Rejected as the v2 delivery: a public site needs an always-on host with HTTPS/port 443, which costs money or a PC on the air; shared links and logged-in walls also conflict with the approved local-only, no-account model. The pure resolver and YouTube parser are reused; the Express app is removed from the active tree.
2. **All-static site using `embed/live_stream?channel=…`.** No server at all. Rejected: legacy auto-live embed is unreliable for multi-stream channels, cannot resolve arbitrary `@handle`/channel links, gives no live/offline badges or reliable current video ID, and cannot identify which live channels to put in a preset. Kept only as a production-emergency fallback if the Function is blocked.
3. **Cloudflare Pages + one stateless Pages Function, local-only data (chosen).** Static HTML/CSS/ES modules on Pages; one Function for `live`, `geo`, and `video-channel` lookups; static JSON catalogue; all user state in the browser. Free, no database, no accounts, deploy on push, easy portfolio demo. Trade-offs: relies on Cloudflare and YouTube; bound by free CPU/request limits; Function must be smoke-tested on a deployed preview.
4. **Cloudflare Pages + a shared backend (KV/D1 + auth).** Would enable synced team walls, but adds accounts, privacy questions and cost/complexity the user explicitly removed. Rejected.

The user picked approach 3 and the feature shape in §2.

## 5. Architecture

```text
Browser (static HTML/CSS/ES modules + YouTube IFrame API)
  ├─ GET /data/channels.json             static catalogue (Pages)
  ├─ GET /api/geo                        country from request.cf.country
  ├─ POST /api/live                      resolve one YouTube source -> live / offline / error
  ├─ POST /api/video-channel             identify the channel that owns a video
  └─ localStorage                        wall, My Walls, custom links, favourites, settings
        │
        ▼
Cloudflare Pages
  ├─ static files from public/
  └─ Functions (functions/api/[[path]].js, thin adapter)
        ├─ shared parser + resolver (public/lib/)  ──► youtube.com (server-side fetch)
        └─ Cache API (in-function result cache)     no storage, no database, no secrets
```

- The Function never reads or writes user data. It only validates YouTube source shapes and fetches YouTube; no SSRF surface (URLs are built from validated IDs/handles only).
- No CORS headers are added; the client is same-origin. `/api/*` returns JSON and rejects other methods with 405.
- The browser entry point is `public/index.html`. Static assets live under `public/`; the catalogue is `public/data/channels.json`.
- Shared code that both browser and Function/tests use lives under `public/lib/`, because Pages only serves files from `public/`. The Function imports from there and Wrangler bundles it.
- `wrangler.toml` sets `compatibility_date`, `pages_build_output_dir = "public"`, and the project name. Cloudflare Pages build command is empty; output directory is `public`; `/functions` at repo root is auto-detected. Local preview is Wrangler Pages dev (`npm run dev`). No environment variables.

### 5.1 Files (planned)

```text
wrangler.toml
package.json                       scripts: dev, test, verify-catalog; devDependency: wrangler
functions/api/[[path]].js          Pages Function adapter: production deps + routing
public/index.html
public/styles.css
public/app.js                      boot, picker/wall screens, rendering, events, dialogs
public/player.js                   YouTube IFrame wrapper (volume, play, no controls)
public/tiles.js                    per-tile lifecycle: resolve, mount, clean cover, retry, resync
public/lib/youtube.js              URL parsing, live-page parsing, source validation/key
public/lib/resolver.js             resolve one source: cache adapter, TTLs, stale-on-error, force cooldown
public/lib/api.js                  pure API handler (geo, live, video-channel) for tests
public/lib/catalog.js              pure search/filter/sort + preset candidate selection
public/lib/state.js                pure wall layouts, reducer, snapshots, My Walls, custom/favourites
public/lib/storage.js              load/sanitize/migrate localStorage, backup export/import
public/lib/share.js                wall share-link encode/decode/validation
public/lib/status.js               status cache TTL/dedupe + bounded concurrency
public/data/channels.json          catalogue
scripts/verify-catalog.js          schema check + live YouTube channel verification report
test/*.test.js                     node --test suites
README.md                          usage, local dev, Cloudflare deploy, catalogue maintenance
```

Removed from the active tree: `server.js`, `src/app.js`, `src/catalog.js`, `src/errors.js`, `src/resolver.js` (replaced by `public/lib/resolver.js`), `src/youtube.js` (moved to `public/lib/youtube.js`), old server tests that only covered Express/custom-file storage, Express dependency, `start-multiviewer.bat`, v1 `data/` files (catalogue moves to `public/data/channels.json`). v1 stays in git history. v1 `public/tiles.js`, `state.js`, `app.js`, `styles.css`, `index.html` are rewritten; `player.js` is extended.

## 6. Catalogue

### 6.1 File format

`public/data/channels.json`:

```json
{
  "version": 2,
  "channels": [
    {
      "id": "somoy-tv",
      "name": "Somoy TV",
      "nameBn": "সময় টিভি",
      "aliases": ["Somoy", "Shomoy", "সময়"],
      "country": "BD",
      "categories": ["news"],
      "ranks": { "news": 1 },
      "logo": "https://yt3.googleusercontent.com/...",
      "source": { "type": "youtubeChannel", "channelId": "UCxHoBXkY88Tb8z1Ssj6CWsQ" }
    }
  ]
}
```

Rules, enforced by unit tests and `verify-catalog`:

- Fixed categories: `news` (domestic/general news aimed at its home country), `world` (international rolling news), `business`, `sports`. A channel may have several categories. Entertainment-only channels are not carried over unless they fit one of these.
- `country` is the broadcaster's home country as ISO 3166-1 alpha-2 uppercase (for a pan-regional service, the country it is based in/registered in). Channel names come from the broadcaster; `nameBn` is required for every `country: "BD"` entry and optional otherwise. `aliases` are optional extra search terms, including Bangla transliterations/spellings.
- `categories` is a non-empty array of the fixed values. `ranks` has exactly one positive integer per category in `categories` (1 = highest priority, lower first). Ties sort by `name` then `id`.
- `id` is a stable lowercase slug, unique, and never starts with `custom-`. `source` for built-in entries is always `{ "type": "youtubeChannel", "channelId": "UC…" }`; official channel ID verified from the broadcaster's own site/social links or YouTube handle. No fan, re-upload, or aggregator channels.
- `logo` is an optional `https://` image URL (official channel avatar). If absent or it fails to load, the UI uses a monogram; no broken image.
- Catalogue entries are official channels, **including channels currently offline**; live status is not a stored field. Channels known to block embedding are left out.
- Counts are verified at validation time, not assumed: at least **15** Bangladeshi `news` channels; at least **10** countries (including Bangladesh) with at least **3** `news` channels each; at least **12** `world` channels; at least **8** `business` channels; at least **8** `sports` channels; at least **70** channels total. These are minimums for official, embeddable channels; if a category cannot reach them without unofficial channels, stop and tell the user rather than padding the list.
- At launch, run `npm run verify-catalog` and confirm each preset has at least 4 channels that are live right now, so every preset card fills a Focus 4 with live video. This is a launch check, not a permanent test invariant, because channels go live/offline over time.

### 6.2 Verification script

`npm run verify-catalog` reads the catalogue, repeats the schema/count checks without network, then for each channel fetches its `/live` page from Node (concurrency 4). It prints per-channel live/offline/unrecognised status grouped by category/country, warns on non-200 logo URLs, and exits 1 if any entry's channel cannot be recognised as that channel ID or if schema checks fail. Offline channels are not failures. It is a maintenance tool, not part of `npm test` or the Cloudflare build.

### 6.3 Search, filters, and sidebar ordering

- Search input matches built-in `name`, `nameBn`, and `aliases` (and custom link names), using trimmed NFC-normalised case-insensitive substring matching.
- Category chips: All, News, World, Business, Sports. Country select: All countries plus every country present in the catalogue, sorted by display name (`Intl.DisplayNames` with English fallback to the code). Text search, category, and country combine with AND. If a search has no matches under active filters, show "No matches with current filters — Clear filters".
- **Favourites** are a pinned group at the top of the sidebar: channels starred by this browser, filtered only by the text search (always reachable regardless of category/country chips). They are excluded from the list below to avoid duplicates. Starring is available on every built-in row.
- Remaining built-in rows are sorted by the selected category's rank when a category chip is active, otherwise by the channel's best (minimum) rank, then name, then id. Rows show a logo (or monogram fallback), name, Bangla name as secondary text when present, a live/offline/unknown status dot, an on-wall marker, and the star.
- **Custom** section stays below built-ins (filtered only by the text search, not category/country), with "＋ Add link" always visible. Custom rows also have a delete button (confirm first).
- Live/offline dots are filled lazily only for rows that are visible in the viewport or in the favourites group, with at most 3 lookups in flight and at most 12 automatic lookups per render pass. Results populate the shared client status cache; unknown is a hollow dot. There is no full-catalogue sweep. Status cache TTLs mirror the resolver (live 3 min, offline 60 s, error 20 s).

## 7. Presets and first screen

### 7.1 Picker screen

A fresh visit, or clicking the brand/Home from the wall, shows the picker in the in-memory `picker` screen (`screen` is not persisted):

```text
┌──────────────────────────────────────────────────────────┐
│  NEWSROOM MULTIVIEWER                                    │
│                                                          │
│  Live TV walls, ready in one click.                      │
│  Pick a topic. We find what is live now and build a wall.│
│                                                          │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐      │
│  │ Local News   │ │ World News   │ │ Business     │      │
│  │ for [Bangladesh ▾] │ │ Top live global news │ │ Top live business │
│  └──────────────┘ └──────────────┘ └──────────────┘      │
│  ┌──────────────┐                                        │
│  │ Sports       │  [ Open my last wall ]  (if one exists)│
│  └──────────────┘                                        │
│  Walls and links stay in this browser. [Import backup]   │
└──────────────────────────────────────────────────────────┘
```

- Local card includes the **country selector** (covered countries only; defaults to the detected country if covered, else the saved `homeCountry` override if set). Choosing a country persists `homeCountry`.
- All four cards are keyboard-reachable buttons with title + one-line description. While building, the picked card shows "Finding live channels…" and further picks are ignored until done.
- **Open my last wall** appears when the stored current wall has any assigned channel. Clicking it enters the wall. A fresh wall is not built automatically without a pick.
- If the `#w=` shared-wall hash is present, a shared-wall banner/card appears above the cards instead of auto-opening it (§11).
- Footer: "Walls and links stay in this browser." plus **Import backup**. Export is available inside the wall's Backup dialog.
- Catalogue load failure: picker shows "Couldn't load channels — Retry"; Open my last wall (if present) and Import backup still work. Geo failure is silent: no detected country; Local prompts for a country.

### 7.2 Preset definitions and lookup

Presets are built-in only (custom links never enter presets):

| Preset | Matching channels |
|---|---|
| Local News | `country === homeCountry` AND `categories` includes `news` |
| World News | `categories` includes `world` |
| Business | `categories` includes `business` |
| Sports | `categories` includes `sports` |

- Determine `homeCountry`: saved `homeCountry` override if set; otherwise the detected country only if it has local `news` channels in the catalogue; otherwise `null` (but keep the detected code in memory to show coverage messaging).
- If Local is picked with no usable home country: if a country was detected but is not covered, build **World News** instead with the notice "No local channels for <country> yet — showing World News instead." If there is no detected country and no override, focus the country selector and show "Choose a country for Local News" instead of building.
- Candidate list = matched channels sorted by `ranks[category]` ascending, then name, then id. Check at most the **first 16** candidates, in rank order, with client-side concurrency 3–4, stopping once **4 live** results are known. Results from lookups that finish after the stop are ignored for selection.
- Wall = **Focus 4** always (4 slots). Chosen live channels go first in rank order (slot 0 = highest-ranked live channel = the focus). If fewer than 4 live channels exist, fill remaining slots with the highest-ranked remaining candidates from the checked batch (offline or lookup-error) in rank order; any still-empty slots stay as "Select a channel" placeholders. All preset tiles start muted, selected slot 0.
- If **zero live** channels were found for a category:
  - Local falls back to World News with the notice "No local channels are live right now — showing World News instead." (World is still allowed to return its own offline fillers if it also has zero live.)
  - World / Business / Sports build the wall from their top-ranked offline/error candidates and show a notice "No <category> channels are live right now — they'll start automatically when live." (with auto-update on).
- Lookup errors are treated as "not live" for selection; chosen error fillers show the tile's normal error state and retry according to auto-update.
- Preset building updates the shared status cache with each result. Presets replace the current wall (first visit has none; picking again from the picker after a wall exists asks "Replace the wall on screen? Saved My Walls are not affected." before building).
- A preset wall is not automatically added to My Walls. The user can save it there.

`buildPreset` (in `public/lib/catalog.js`) is pure except for an injected `checkLive(source)` function, so early stopping, ordering, fillers, cap, and local-to-world fallback are unit-tested.

## 8. Wall, layouts, and interaction

### 8.1 Layouts

Layout ids are strings; slots are always indices 0–15. Visible slot count comes from the layout definition. Hidden slot assignments are kept in state; their controllers/players are destroyed.

| id | UI label | Group | Slots | Grid | Areas / notes |
|---|---|---|---|---|---|
| `grid-1` | 1 | Grid | 1 | 1×1 | slot 0 |
| `grid-2` | 2 | Grid | 2 | 2×1 | side by side |
| `grid-4` | 2×2 | Grid | 4 | 2×2 | reading order |
| `grid-6` | 3×2 | Grid | 6 | 3×2 | reading order |
| `grid-9` | 3×3 | Grid | 9 | 3×3 | reading order |
| `grid-12` | 4×3 | Grid | 12 | 4×3 | reading order |
| `grid-16` | 4×4 | Grid | 16 | 4×4 | reading order |
| `focus-4` | Focus 4 | Focus | 4 | 4×3 | slot 0: cols 1–3, rows 1–3 (big left); slots 1–3: col 4, rows 1, 2, 3 |
| `focus-6` | Focus 6 | Focus | 6 | 3×3 | slot 0: cols 1–2, rows 1–2; slot 1: col 3 row 1; slot 2: col 3 row 2; slots 3–5: cols 1–3 row 3 |
| `focus-9` | Focus 9 | Focus | 9 | 4×3 | slot 0: cols 1–2, rows 1–2; slots 1–4: cols 3–4 rows 1–2 (left-to-right, top-to-bottom); slots 5–8: cols 1–4 row 3 |

- On a 16:9 wall, Focus 4's big tile and its three side tiles are each ~4:3; Focus 6's focus and side tiles are ~16:9; Focus 9's are ~4:3. This is why Focus 4 is "big left + three stacked right", not the rough earlier sketch.
- On narrow screens, CSS media queries rearrange Focus 4 to focus full width on top with three small tiles in a row beneath, and Focus 6 to focus full width on top with remaining tiles below; slot 0 remains the focus. Builder handles exact breakpoints/CSS.
- Header layout control: a single button showing the current label (e.g. "Focus 4 ▾") opens a popover with two groups, Grid (mini pictograms) and Focus. Picking a layout switches immediately. The popover closes on pick, outside click, or Esc.
- Layout switch keeps all 16 slot assignments. It clamps `selected` into the visible range, clears `expanded` and `unmuted` if they point to a now-hidden slot, and creates/destroys tile controllers accordingly. Expanded/selected changes do not alter hidden slots.

### 8.2 Focus promotion and swaps

- **Make focus** is available on any assigned tile when the current layout is Focus 4/6/9, or Grid 4/6/9 (selected tile action button or `F`):
  - Focus layout: swap the chosen slot's assignment with slot 0.
  - Grid layout: switch to the matching `focus-4`/`focus-6`/`focus-9` and swap the chosen slot with slot 0. (Grid 1/2/12/16 have no matching focus layout, so the action is hidden/ignored.)
- **Swap** (drag tile A onto tile B): exchange assignments; empty target/source is allowed, so dragging onto an empty tile moves the channel. Dropping on the same tile is a no-op.
- Both swaps carry `selected`, `unmuted`, and `expanded` with the channel at the swapped positions (e.g., if the unmuted tile is swapped, audio follows that channel to its new position). If two empty/non-empty slots swap, these follow positions inside the exchanged pair; `unmuted`/`expanded` only point at assigned slots.
- **Assign from sidebar**: click a row to put that channel in the selected tile (replacing what was there). Clicking the already-assigned channel on the selected tile resyncs that tile instead. Assigning a channel clears `unmuted` if the replaced slot was unmuted.
- **Drag from sidebar**: drag a channel row onto any visible tile to assign it there (also selects that tile). Dropping the already-assigned channel on its tile resyncs.
- **Drag tiles**: desktop pointer drag swaps as above. Touch devices use tap-to-select/tap-to-assign and the Make focus button; tile swapping is not required on touch.
- Drag highlights valid targets; Esc cancels a drag. Drag uses pointer events/HTML5 drag-and-drop at builder discretion, with a visible drag ghost or highlight.

### 8.3 Wall controls and overlay

- Tile states (cover over the iframe, own status text): `placeholder` ("Select a channel"), `resolving` ("Checking live stream…"), `loading` ("Connecting…"), `playing` (cover hidden), `offline` ("Channel is offline — retrying" / with auto-update off "Channel is offline — Resync"), `error` ("Couldn't check live stream — retrying" / off "Couldn't load this stream — Resync"), `problem` ("Stream problem — retrying" / off "Stream stopped — Resync"), `ended` for fixed videos ("Stream ended"), `unavailable` ("This stream can't be embedded"). Retry suffixes reflect whether auto-update is on.
- **Overlay controls** (our DOM, never YouTube chrome) appear on hover or when the tile is selected; on touch they show for the selected tile. They include channel name and compact actions: Listen (and volume slider when unmuted), Resync, Make focus (when available), Expand, Remove. Buttons have aria-labels/tooltips. The overlay is hidden when an empty tile is selected? Empty tiles show the placeholder and are selectable by clicking.
- **Listen / volume**: clicking Listen unmutes that tile and mutes all others; clicking Listen on the already-unmuted tile mutes it. One tile at most. Removing/replacing the unmuted tile clears `unmuted`. The volume slider (0–100, default 100) appears for the unmuted tile, applies to it, and is stored globally as `volume` (future unmuted tiles use it). Volume is persisted; `unmuted` is persisted with the current wall and restored when reopening it after a click.
- **Expand (solo)**: action button or double-click makes one assigned tile fill the wall area (others hidden via CSS, still mounted); toggling again, Esc, or switching layout restores the grid. Expanded state is persisted with the current wall.
- **Fullscreen**: header button toggles browser fullscreen on the app root. Esc exits fullscreen natively first; the expansion shortcut applies only when not in fullscreen? Implementation may let the browser handle Esc for fullscreen; no custom conflict required.
- **Sidebar collapse**: header button toggles; persisted in `ui.collapsed`. On narrow screens the sidebar is an overlay drawer instead of a column, closed by default after a pick; choosing a channel closes it on phones.
- **No YouTube overlays**: see §9.
- **Header**: brand/Home (return to picker), layout button, sidebar toggle, fullscreen. Wall scrolls? Wall fits viewport height; page body does not scroll in wall view. On phone, header stays compact.

### 8.4 Keyboard shortcuts

Shortcuts are ignored while focus is in an input/textarea/select/contenteditable or a modal dialog is open (Esc still closes the dialog/popover). Arrow navigation selects the nearest tile center in that direction among visible tiles (layout-position based).

| Key | Action |
|---|---|
| Arrow keys | Select neighbouring tile in that direction |
| `M` | Toggle Listen (mute/unmute) on selected assigned tile |
| `E` | Expand/collapse selected assigned tile |
| `F` | Make selected assigned tile focus (when Make focus is available) |
| `R` | Resync selected assigned tile |
| `Shift+R` | Resync all visible assigned tiles |
| `U` | Toggle auto-update |
| `B` | Toggle sidebar |
| `?` | Open shortcut help sheet |
| `Esc` | Close help/dialog/popover; cancel drag; collapse expanded tile |

The `?` sheet lists these shortcuts and reassures that shortcuts pause while typing.

## 9. Clean playback and the live engine

### 9.1 Player wrapper (`player.js`)

- Loads the YouTube IFrame Player API once (same as v1).
- `createPlayer(host, { videoId, onReady, onError, onStateChange })` with `playerVars`: `autoplay: 1, mute: 1, controls: 0, rel: 0, playsinline: 1, iv_load_policy: 3, fs: 0, disablekb: 1, modestbranding: 1, origin: location.origin`. On ready: mute, play. Methods: `mute()`, `unmute()`, `setVolume(0–100)`, `play()`, `destroy()`. Changing live video or remounting always destroys and creates on a fresh element.
- No share, watch-later, or YouTube controls are exposed.
- Ads remain YouTube's; we do not try to bypass them.

### 9.2 Cover and shield: no Share / More videos on the grid

- Every tile has a transparent **shield** layer above the iframe for pointer events, so hovering/clicking never reaches YouTube (no hover title, no click-to-pause, no click-through). Tile selection uses the tile wrapper; our overlay buttons sit above the shield.
- A **cover** layer sits above the iframe whenever the tile is not in player state `PLAYING` (and whenever the state is `resolving`, `loading`, `offline`, `problem`, etc.), showing our own status. It hides only when the player reports `PLAYING`.
- `ENDED`: immediately destroy the player, show the cover, and run the problem flow; never leave YouTube's end screen ("More videos") visible.
- `PAUSED` while the page is visible: show the cover, call `play()` once; if it has not returned to `PLAYING` within 2 seconds, treat as a player problem. We never call pause ourselves.
- When the page becomes hidden, browser-imposed pausing is ignored; when it becomes visible again, call `play()` on mounted tiles whose cover is showing (muted playback is allowed to resume).
- If the player is not `PLAYING` (ads may count as playing, buffering counts as not playing), the cover stays. Thus YouTube's paused/ended suggestions, title bar, Share, and More videos are never seen.

### 9.3 Live resolution and controller behaviour

- Assignment starts in `resolving`, calls `/api/live` for the snapshot source. `youtubeVideo` sources resolve instantly to their video ID without a network call; channel sources ask the Function.
- Mount flow, guards against stale async flows, timers cleared on reassign/destroy, and player error mapping follow the proven v1 controller design (run token + flow sequence).
- **Auto-update ON (default):**
  - Mounted tile re-resolves every 2 min (non-forced).
  - Same video ID: nothing changes. Different live video ID: destroy old player, show cover, mount new one; once playing, show a transient "Stream restarted — updated HH:MM" label for a few seconds.
  - Offline: remove player, show offline state, retry every 60 s.
  - Lookup error with player mounted: keep playing and retry in 60 s. No player: error state, retry every 60 s.
  - Player error or ENDED (non-embed): add video ID to the tile's `badIds`, destroy player, force-resolve after 5 s. If resolver returns a bad ID, show problem state and recheck forced every 30 s until a different live ID appears. API force requests are rate-limited server-side (30 s cooldown per source); the client handles that transparently.
  - Embedding blocked (101/150): remove player, show "This stream can't be embedded", stop automatic timers. Manual Resync clears the block flag and retries once/again; auto-update does not loop it.
  - Player PAUSED recovery per §9.2 counts as a player problem if it does not resume.
- **Auto-update OFF:** assignment still resolves once (needed to get a video ID). No polling, no automatic retries after offline/error/ENDED/PAUSED; the cover shows the "Resync" variants. Embedding-blocked stays terminal. Manual Resync (tile), Resync all, or turning auto-update back ON retries.
- **Turning auto-update ON** re-arms timers and immediately runs a non-forced resolve for each visibly assigned tile, so stalls that happened while off are picked up.
- **Manual Resync (tile):** clears the tile's failure flags (bad IDs, embed-blocked), resets to `resolving`, and force-resolves its source, remounting even if the video ID is the same. **Resync all:** does this for every visible assigned tile.
- **Fixed videos (`youtubeVideo`)**: auto-update never changes them. ENDED shows "Stream ended" and stops; embedding blocked shows "This stream can't be embedded"; other player errors show "Stream problem" and stop (no automatic loop). Manual Resync tries the same video once again. This is why custom video links can be converted to channel-following links at add time (§10.1).
- Tab visibility: when the page becomes visible again, visible assigned tiles whose last resolve is older than 30 s are re-resolved (non-forced) if auto-update is on, in addition to resuming players.
- All timers are cleared when a tile is unmounted, destroyed, or reassigned.

## 10. Sidebar, custom links, favourites

### 10.1 Custom links (local to this browser)

- "＋ Add link" opens a dialog: **Name** (required, trimmed 1–60 chars), **YouTube link** (required; parsed by shared `parseYouTubeInput`: video URL, `/live/ID`, `youtu.be`, channel URL, `/@handle`, `/c/…`, `/user/…`).
- Channel links (including `@handle`) are stored as channel sources and follow the channel's live stream automatically, like catalogue channels.
- For a **video link**, the dialog shows a checkbox **"Follow this channel's live stream"** (checked by default). If checked, on Add the client calls `POST /api/video-channel` with `{ videoId }`:
  - If the Function identifies the channel (`author_url` from YouTube oEmbed, parsed into channel ID/handle), the custom link is stored with that channel source, so it self-heals.
  - If it cannot identify one (or the call fails), the link is stored as a fixed video source and a notice says "Added as a fixed video — couldn't find its channel to auto-follow." (The user may remove and re-add, or uncheck to avoid the lookup.)
  - If unchecked, it is stored immediately as a fixed video source with no network call.
- Stored custom record: `{ "id": "custom-<8 hex>", "name": "<user name>", "source": <valid source> }`. IDs are generated in the browser and unique within the list. Duplicate links/names are allowed. Max 100 custom links; beyond that, Add shows "Custom link limit reached (100)."
- Deleting a custom link (confirm) removes it from `custom` and purges assignments referencing its id from the current wall and every saved My Wall (with placeholders left empty); its saved-wall snapshots are removed so it cannot resurrect. Custom rows are on the wall only while assigned or saved. Wall snapshot matching after a catalog/custom refresh updates the snapshot; unknown snapshots are kept (self-contained) rather than cleared.
- Custom links and names never leave this browser unless included in Export backup or a shared wall link.

### 10.2 Favourites

- Star toggle on each built-in row; stored as `favorites: [channelId]` (max 200, only known catalogue ids are shown). Pinned group as in §6.3.

## 11. Local data, My Walls, backup, sharing

### 11.1 Stored schema (`localStorage` key `newsroom-multiviewer/v2`)

```json
{
  "version": 2,
  "current": {
    "layout": "focus-4",
    "slots": [null],
    "selected": 0,
    "expanded": null,
    "unmuted": null
  },
  "walls": [
    { "id": "wall-1a2b3c4d", "name": "Morning Shift", "savedAt": 1767225600000,
      "wall": { "layout": "grid-6", "slots": [] } }
  ],
  "custom": [ { "id": "custom-1a2b3c4d", "name": "My channel", "source": { "type": "youtubeChannel", "handle": "@example" } } ],
  "favorites": ["somoy-tv"],
  "autoUpdate": true,
  "volume": 100,
  "homeCountry": "BD",
  "ui": { "collapsed": false }
}
```

- `slots` is always 16 entries: `null` or a self-contained snapshot `{ channelId, source, name, nameBn }`. `nameBn` is string or null. Sources are validated shapes (`youtubeChannel` with channelId or handle, `youtubeVideo` with 11-char ID). Snapshot names are capped at 80 chars when sanitising. Built-in snapshots use catalogue ids; custom use `custom-…`; shared walls may carry other ids and still play.
- `current` is the live wall, auto-saved on every change. `walls` holds up to 30 named snapshots of `{ layout, slots }` only (no selection/audio). `walls[].wall.slots` is 16 entries. `walls` names trimmed 1–60 chars, compared case-insensitively for overwrite. IDs are random.
- `selected` is an integer `0..slots-1`; `expanded` and `unmuted` are null or the index of a visible assigned slot. `collapsed` is a UI preference outside My Walls.
- `autoUpdate` boolean default true; `volume` integer 0–100 default 100; `homeCountry` valid ISO2 or null; `favorites` known ids in catalogue order-independent; `custom` max 100.
- **Persistence**: every state change triggers a safe `localStorage.setItem`; if storage throws (disabled/full), the app keeps working in memory and shows a one-time toast that changes won't be saved.
- **Hydration**: on boot, current wall and walls draw immediately from snapshots; when catalogue/custom list is available, matching snapshots refresh name/source from the fresh entry (catalogue for built-ins, local custom list for custom ids). Unknown snapshots stay. Opening a My Wall hydrates against current data the same way, resets `selected` to 0 (or first assigned slot if 0 is empty? keep 0), `expanded`/`unmuted` to null; enters wall view.
- **v1 migration**: if v2 storage is missing but `newsroom-multiviewer/v1` parses, convert layout numbers `1→grid-1, 2→grid-2, 4→grid-4, 6→grid-6, 9→grid-9`, copy the 9 snapshots into the first 9 slots, keep selected/expanded/unmuted/collapsed where valid, set defaults for the rest, write v2. v1 server-side custom links are not recoverable. Invalid/corrupt storage is treated as absent (picker shown); nothing crashes.

### 11.2 My Walls

- Sidebar button **My Walls** opens a dialog: list of saved walls (name, layout label, channel count, saved date) with **Open** and **Delete** (confirm), and a form to save the current wall: name input + **Save current wall**. Saving with an existing name (case-insensitive) asks to overwrite; otherwise creates a new saved wall. Limit 30: at limit, a new name is refused with "Saved wall limit reached (30)" (overwriting an existing name still works).
- Opening a saved wall replaces the current wall and enters the wall view, with a confirmation "Open '<name>'? This replaces the wall on screen; your other saved walls are kept." (no confirmation if current wall has no assigned channels). Saved walls are private to this browser; nothing syncs.

### 11.3 Backup export / import

- **Export backup** downloads `newsroom-multiviewer-backup-YYYY-MM-DD.json` containing:
  `{ "app": "newsroom-multiviewer", "version": 2, "exportedAt": "<ISO>", "data": <entire stored schema> }`.
  It includes current wall, My Walls, custom links, favourites, auto-update, volume, home country, sidebar state and UI collapse.
- **Import backup** picks a `.json` file (max 1 MiB), parses and validates/sanitises through the same storage module. Invalid files show an inline error and change nothing. A valid file asks "Replace all local data with this backup?"; on confirm, it replaces storage and returns to the picker (current wall available via Open my last wall). No merge.
- Export is also accessible from the picker footer? Only Import is there; Export lives in the wall's Backup dialog (a fresh picker has no wall to export).
- Backup files never touch the Function or any server.

### 11.4 Copy wall link (manual sharing)

- Sidebar **Share** (or "Copy wall link") encodes only the current wall: layout and the 16 snapshots, with custom sources/names included so the recipient can play them without having them in their sidebar. Nothing else (My Walls, favourites, custom list, settings) is included.
- Format: `<origin><path>#w=<base64url(UTF-8 JSON)>` with compact payload `{ "v": 1, "layout": "...", "slots": [snapshot|null, ...] }`. Snapshot keys may be shortened for size as long as decode is versioned. Encoded hash capped at 16,000 characters; all fields validated on decode (layout id must exist; max 16 slots; valid source shapes; name lengths capped). If there are no assigned channels, the action is disabled.
- Clipboard failure falls back to a dialog with the link text selected for manual copy.
- Opening a link shows the shared-wall card on the picker with a summary (channel count + layout); it **never** auto-overwrites local data. **Open shared wall** confirms if the current wall has assigned channels, then replaces the current wall with the shared snapshots (selected 0, expanded/unmuted null), enters wall view, and removes the hash. **Dismiss** removes the hash. Invalid hashes are removed, with a notice "This wall link is invalid or incomplete." Shared walls are not added to My Walls or custom links; the user can save the wall locally.

## 12. Function API

All responses JSON. `Content-Type: application/json; charset=utf-8`. Request body limit 4 KB (413 if over), malformed JSON → 400. Unknown `/api/*` path → 404 `{ "error": "Not found" }`; wrong method → 405 `{ "error": "Method not allowed" }` with `Allow`. Unexpected exceptions → 500 `{ "error": "Internal error" }` without leaking details.

### 12.1 `GET /api/geo` → 200 `{ "country": "BD" | null }`

- Country from `request.cf.country` when it matches `/^[A-Z]{2}$/` and is not `XX`/`T1`; otherwise null. `Cache-Control: no-store`.
- Tests inject a country resolver; local Wrangler dev has no `cf`, so null.

### 12.2 `POST /api/live`

- Body `{ "source": <source>, "force"?: boolean }`. Validates `isValidSource(source)` (channelId `UC…`, handle `@…` or `/c|user/…`, or video ID); invalid → 400 `{ "error": "Invalid source" }`.
- Result: `{ "status": "live", "videoId": "…" }` (possibly `"stale": true`), `{ "status": "offline" }`, or `{ "status": "error", "message": "YouTube lookup failed" }`. Always 200 for a valid request, even when lookup fails.
- Resolver details (ported from v1):
  - Fetch `https://www.youtube.com/channel/<id>/live?hl=en` or `https://www.youtube.com/<handle>/live?hl=en` with desktop Chrome User-Agent, `Accept-Language: en-US,en;q=0.9`, redirects followed, 10 s timeout.
  - Live iff page has watch canonical and `"isLive":true`; channel page without watch canonical = offline; unrecognised/non-200/timeout = error.
  - TTLs: live 180 s, offline 60 s, error 20 s. On error, if a last-successful live video is less than 30 min old, return it as live with `stale: true` and cache as error for 20 s.
  - `force: true` bypasses TTL only if at least 30 s since the last forced lookup for that source; otherwise the cached entry is returned. Expired entries refresh normally.
  - Concurrent resolves for the same key inside one resolver instance share one in-flight fetch.
- Cache adapter: async `{ get(key), set(key, entry, ttlSeconds) }`, injected for tests. Production adapter uses `caches.default` under a synthetic same-origin cache key per source, storing `{ result, expiresAt, lastForcedAt, lastSuccess }` as JSON with `Cache-Control: public, max-age=1800` (stale window), so entries survive across requests and isolates per Cloudflare colo. Best-effort; correctness does not rely on cache hits.
- The Function resolves one source per invocation (CPU limit). `force` is passed through; no cookies/auth.

### 12.3 `POST /api/video-channel`

- Body `{ "videoId": "…" }`; invalid → 400. Returns 200 `{ "source": { "type": "youtubeChannel", "channelId" | "handle": "…" } | null }`.
- Implementation: fetch YouTube oEmbed `https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D<id>&format=json` (5 s timeout), parse `author_url` into a channel source via shared URL parsing. Recognisable `/channel/UC…` or `/@handle`/`/c/…`/`/user/…` → source; anything else, non-200, timeout, or error → `{ "source": null }` (client falls back to fixed video). Cache the result in the same edge cache adapter (30 min) to avoid repeated lookups. Verified locally: oEmbed for a live video returns `author_url: "https://www.youtube.com/@aljazeeraenglish"`.

### 12.4 Pages Function adapter

`functions/api/[[path]].js` is a thin adapter that implements the Pages Functions handler, builds production dependencies (fetch, edge cache adapter, country from `request.cf`), and delegates to `handleApi(request, deps)` in `public/lib/api.js`. All route logic lives in `public/lib/api.js` so Node tests can exercise it with fake resolver/identify/geo functions and a memory cache. An early build task smoke-tests the YouTube lookup through the adapter under Wrangler Pages dev. After that first vertical slice is locally green, the user pushes/connects Cloudflare Pages and the deployed `/api/live` is checked from Cloudflare's edge before the remaining wall features are built (§3, §13).

## 13. Testing and verification

- **Unit tests (`node --test`, no extra test dependencies):**
  - `youtube`: existing URL/live-page parsing cases plus oEmbed `author_url` → source parsing, malformed inputs.
  - `resolver`: fake fetch + memory async cache; live/offline/error, TTL expiry, stale-on-error window, force cooldown, in-flight sharing, handle lookup, `youtubeVideo` short-circuit.
  - `api`: route/method/404/405, body limits/JSON errors, `/api/geo` country validation, `/api/live` validation/result/force, `/api/video-channel` validation and success/null/error.
  - `catalog data`: schema invariants and minimum coverage counts from §6.1 (no network).
  - `catalog`: search (English/Bangla/alias/NFC), category + country filters, sort rules, favourites matching; `buildPreset` early stop at 4 live, concurrency cap, rank order, cap of 16, offline fillers, local fallbacks (no country, uncovered, zero live), lookup errors.
  - `state`: layout definitions/slot counts/areas, layout switch clamping and hidden slot retention, assign/remove/swap/make-focus (including grid→focus), selection/audio/expanded carry rules, favourites, custom add/delete + purge, save/overwrite/delete My Wall + limits, hydrate refresh with unknown snapshots kept, missing-custom purge on delete.
  - `storage`: load/sanitize valid + corrupt + hostile data, v1 migration, backup export/import round trip, invalid/oversize backup rejected, limits, name lengths, safe defaults.
  - `share`: encode/decode round trip incl. custom sources, invalid base64/JSON/layout/source rejected, size cap, no extra data leaked (My Walls/favourites/custom list absent).
  - `status`: TTL freshness, in-flight dedupe, concurrency bound.
  - No tests should depend on live YouTube; browser checks cover real playback.
- **`npm run verify-catalog`** (maintenance/launch): schema checks + every channel recognised as live or offline + logo warnings + per-category live counts; launch check requires 4 live in each preset at verification time. Not part of `npm test`.
- **Manual browser verification (Chromium via the browser tool, live YouTube):** add a task before completion covering at least:
  - Fresh storage shows picker; geo null → choose country; each preset builds Focus 4 with live channels where available; Local fallback notice for unsupported country; preset loading state; replace-wall confirmation.
  - Pick from every example layout group: grids up to 16 and Focus 4/6/9 render correct geometry; assignments survive shrinking/growing layouts; hidden players are destroyed.
  - Make focus from grid and focus, swap via drag (tile–tile and sidebar–tile), tap-to-assign, keyboard shortcuts incl. `?` sheet and suppression while typing in search/dialog.
  - Listen exclusivity, volume slider persists, expand/Esc/double-click, sidebar collapse, fullscreen, mobile viewport drawer and Focus arrangement.
  - Clean playback: no YouTube controls/title/Share/More videos visible; clicking/hovering a tile never reveals YouTube chrome; pausing via simulated state keeps cover; ended/error destroys player; bogus fixed video shows terminal state; offline channel shows offline and retries; Resync/Resync all work; auto-update off stops retries and on re-arms them. A stream restart/auto-heal can be evidenced with the test/stub or a real restarted live stream when available; document what was and wasn't observed.
  - Custom link add: handle channel auto-follows and plays when live; video link converts to channel via `/api/video-channel` and falls back to fixed with notice; offline custom shows offline; delete clears current + saved walls; XSS name `<img src=x onerror=alert(1)>` renders literally with no alert/image; invalid URL inline error; limit error.
  - Favourites pinned/excluded from main list; search English/Bangla/alias; category + country filters + Clear filters; live/offline dots populate lazily.
  - My Walls save/open/overwrite/delete + confirmation; reload returns to picker and Open my last wall restores layout/channels/audio; Export/Import round trip; Import invalid rejected; shared link preview doesn't overwrite until Open; invalid/tampered hash rejected; hash removed after open/dismiss.
  - Headers/CSP not broken, console clean, no 404s.
- **Deployment verification (first-deploy checkpoint):** after the Function + minimal picker slice passes locally, the agent can create/push the private GitHub repo with the existing `gh` login (user confirmation first); the user connects Cloudflare Pages (empty build command, output `public`) unless the agent has an authenticated Cloudflare session. If Wrangler's `--temporary` preview works for a tiny resolver probe, the edge egress check can happen even earlier without the user. The deployed `https://<project>.pages.dev` is checked: `/api/live` resolves a real live channel from Cloudflare's edge, `/api/geo` returns a country, and the minimal page loads. The build resumes only after this check passes; if YouTube blocks the Function from Cloudflare, stop and report per §3. Final deployment check after all features: the full app loads, a real stream plays, and later pushes deploy automatically.
- **Accessibility basics:** buttons/labels/aria-pressed where toggle, native `<dialog>`, focus visible, aria-live for tile status/toasts, reduced-motion respected for non-essential animations.

## 14. Deployment and documentation

- Repo: private GitHub repository (current local repo; no remote yet). GitHub CLI is authenticated as `agentTequila` in this environment; with the user's confirmation the agent creates the private repo and pushes at the first-deploy checkpoint (§13). Cloudflare is not authenticated, so the user connects the Pages project (or supplies Cloudflare access). Later pushes deploy automatically.
- Cloudflare Pages: Git integration on the repo; no framework preset, empty build command, output directory `public`; Pages Functions picked up from `functions/`. No environment variables. Assumed project subdomain: something like `newsroom-multiviewer.pages.dev` (availability checked at setup by the user); custom domain optional. Any push to the production branch deploys.
- README rewritten for v2: what it is and why it beats a static multiview, live URL placeholder, feature list, screenshots placeholders, quick start (`npm install`, `npm run dev`, `npm test`, `npm run verify-catalog`), Cloudflare Pages deployment steps, how to edit `public/data/channels.json` and run verification, architecture diagram, privacy (all personal data in browser; no cookies/analytics), limits (YouTube embed/ads, free tier, `localStorage`), how backup/share links work, and known limitations. A "portfolio notes" paragraph can describe the AI-agent build and architecture.
- README must be honest that the live lookup is an undocumented YouTube page parse and that production Cloudflare egress needs verification after deploy.

## 15. Calls I made (not decided by the user)

These are choices a sensible builder could settle; listed so the user can veto any while approving the design.

- **Preset result is always Focus 4 (4 channels)** on all screens, with responsive Focus 4 layout on phones; Focus 6/9 and grids are manual. Preset lookup checks at most 16 candidates, 4 live target, and fills remaining Focus 4 slots with top-ranked offline/error channels. Local falls back to World when no local channels are covered or none are live.
- **Fresh visit always starts at the picker**; the wall state is auto-saved as "last wall" and restored only through Open my last wall or an explicit preset/My Wall/shared wall action. Reload returns to the picker.
- **Focus geometry:** Focus 4 is big-left + 3 stacked-right (4×3 grid); Focus 6 and Focus 9 follow 3×3 and 4×3 arrangements. Slot 0 is always the focus; Make focus swaps with slot 0 and, from Grid 4/6/9, also switches to the matching Focus layout.
- **Single-source `/api/live`** (no batch endpoint) and no `force` batch; client concurrency 3–4; lazy bounded sidebar status checks to fit 10 ms CPU/free request limits.
- **Catalogue minimums:** ≥15 BD news, ≥10 countries with ≥3 news channels, ≥12 world, ≥8 business, ≥8 sports, ≥70 total; `news` = domestic, `world` = international; rankings per category; official channels, offline included; entertainment-only channels dropped.
- **Catalog coverage among BD channels** expands beyond v1's live-only file; ranks are editorial (lower first).
- **Custom video links default to channel auto-follow** via `/api/video-channel`; fallback fixed video with notice; fixed videos never auto-loop on end/error.
- **Auto-update OFF still resolves once** on assignment and does no automatic polling/retrying; manual Resync, Resync all, or re-enabling auto-update retries; turning ON immediately checks all visible assigned tiles (non-forced).
- **No unknown-snapshot clearing on hydration**; snapshots are self-contained, and deleting a custom link explicitly purges its references from current and saved walls. This lets shared walls carry custom sources.
- **Data limits:** 16 slots, 30 saved walls, 100 custom links, 200 favourites, 1 MiB backup file, 16,000-character share hash; name caps 60 (wall/custom) and 80 (snapshot names).
- **Share link and backup behavior:** share link shows a preview and never auto-overwrites; backup import replaces all local data after confirmation; My Walls open resets audio/selection/expansion.
- **Remove the Express server from the active v2 tree**; shared pure modules live under `public/lib/`; Wrangler is the only dev dependency.
- **Build/deploy split:** the implementing agent has the browser and network access for all local verification, and GitHub CLI is authenticated as `agentTequila`; with the user's confirmation the agent creates/pushes the private repo. Cloudflare is not authenticated: either a tiny Wrangler `--temporary` probe checks edge egress early, or the user connects Pages after the Function/picker slice. The production lookup is checked before continuing.
- **Dark theme only, English UI labels, Bangla channel names/aliases, country names from `Intl.DisplayNames`.** No light theme, no analytics.
- **No "Recent" list and no PIN/roles/sync**; favourites + search + saved walls cover quick access.
- **No attempt to block YouTube ads**; only YouTube's share/more-videos/controls overlays are prevented.

## 16. Left to the builder

- Visual styling, icon set, exact CSS/breakpoints, animations, empty/loading microcopy beyond the strings specified.
- Exact channel list, country/category/rank values, aliases, logo URLs; sourcing official channels until the §6.1 minimums and launch live check pass.
- Exact Wrangler CLI flags and `wrangler.toml` fields matching current Cloudflare Pages tooling; test file organisation beyond the modules listed.
- DOM event structure, drag implementation details, focus trap/ARIA specifics, and whether tile controllers are unit-tested through DOM shims or covered by browser checks.
- Copy for the README and picker hero/help text.

## 17. Size

One project: static frontend rebuild, shared resolver/API Function, catalogue research and verification, local storage/backup/share, tests, browser verification, deployment docs. Large enough for a multi-task implementation plan; no server runtime or database.
