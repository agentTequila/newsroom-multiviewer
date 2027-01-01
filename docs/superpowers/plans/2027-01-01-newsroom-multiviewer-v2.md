# Newsroom Multiviewer v2 Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox syntax. Spec: `docs/superpowers/specs/2027-01-01-newsroom-multiviewer-v2-design.md`.

**Goal:** Ship the public, free, zero-setup Live Picks + Focus wall on Cloudflare Pages with a self-healing live engine, clean video-only tiles, local-only data, and a Bangladesh-first world-ready catalogue.

**Architecture:** Static `public/` frontend (plain ES modules, no build step) + one stateless Pages Function `functions/api/[[path]].js` delegating to pure modules in `public/lib/`. Catalogue at `public/data/channels.json`. All user data in `localStorage`. Tests via `node --test`.

**Tech stack:** Node >= 20 ESM, `node:test`, YouTube IFrame API, Wrangler (dev only), Cloudflare Pages + Functions, `gh` CLI for the private repo.

## Global constraints

- No runtime npm dependencies, no browser build step, only devDependency `wrangler`.
- Never `innerHTML` with user/catalogue text; build DOM with `createElement`/`textContent`.
- Function: no storage of user data, no secrets, same-origin JSON, ≤ 4 KB request bodies.
- All personal data local; no accounts, analytics, cookies, or live sync.
- Categories: `news`, `world`, `business`, `sports` only. Built-in sources are official `youtubeChannel` entries.
- Auto-update default ON. Clean tiles: shield + cover; no YouTube chrome may remain visible when not PLAYING.
- Git: work on `feature/newsroom-multiviewer`; commit per task. Create private GitHub repo only when the deploy checkpoint is reached.

## Task 1 — Shared YouTube module + resolver + Function API

**Files:** `public/lib/youtube.js`, `public/lib/resolver.js`, `public/lib/api.js`, `functions/api/[[path]].js`, `test/youtube.test.js`, `test/resolver.test.js`, `test/api.test.js`, `wrangler.toml`, `package.json`.

**Interfaces:**

- `youtube.js`: `parseYouTubeInput(text)`, `parseLivePage(html)`, `parseOEmbedAuthor(authorUrl)`, `isValidSource(source)`, `normalizeSource(source)`, `sourceKey(source)`, `sameSource(a, b)`.
- `resolver.js`: `createResolver({ fetchImpl, now, ttl, staleMs, forceCooldownMs, fetchTimeoutMs, cache })`; `cache` is async `{ get(key), set(key, entry, ttlSeconds) }`, default in-memory. `resolve(source, { force })` → `{status:'live', videoId, stale?}` | `{status:'offline'}` | `{status:'error', message}`. `youtubeVideo` short-circuits. Live TTL 180 s, offline 60 s, error 20 s, stale window 30 min, force cooldown 30 s, fetch timeout 10 s. Cache entry `{ result, expiresAt, lastForcedAt, lastSuccess }`.
- `api.js`: `handleApi(request, deps)` with `deps = { resolver, identify, getCountry }`. Routes: `GET /api/geo` → `{country}`, `POST /api/live` → resolver result, `POST /api/video-channel` → `{source}`. 404 unknown, 405 wrong method + `Allow`, 400 bad JSON/source, 413 body > 4096 bytes, 500 generic. Always JSON `charset=utf-8`.
- `functions/api/[[path]].js`: `onRequest(context)` builds production deps (edge-cached resolver, oEmbed identify with 30-min Cache API cache, country from `request.cf.country`), delegates to `handleApi`.
- `wrangler.toml`: `name = "newsroom-multiviewer"`, `compatibility_date`, `pages_build_output_dir = "public"`.
- `package.json`: `"type":"module"`, scripts `dev` (wrangler pages dev), `test`, `verify-catalog`; devDependency `wrangler`; remove `express`.

**Tests:** port all v1 youtube/resolver cases into `test/youtube.test.js`/`test/resolver.test.js`, add oEmbed parsing and async-cache resolver cases, and API route/method/validation/country/oEmbed-identify tests with fakes.

## Task 2 — State, storage, share, status

**Files:** `public/lib/state.js`, `public/lib/storage.js`, `public/lib/share.js`, `public/lib/status.js`, `test/state.test.js`, `test/storage.test.js`, `test/share.test.js`, `test/status.test.js`.

**Interfaces:**

- `state.js` exports:
  - `MAX_SLOTS=16`, `LAYOUTS` (`{id,label,group,slots,cols,rows,areas}`), `LAYOUT_IDS`, `getLayout(id)`, `canMakeFocus(layoutId, slot)`.
  - Layout geometry: grids `grid-1/2/4/6/9/12/16`; `focus-4` 4×3 `"s0 s0 s0 s1" "s0 s0 s0 s2" "s0 s0 s0 s3"`; `focus-6` 3×3 `"s0 s0 s1" "s0 s0 s2" "s3 s4 s5"`; `focus-9` 4×3 `"s0 s0 s1 s2" "s0 s0 s3 s4" "s5 s6 s7 s8"`.
  - `emptyState()`, `emptyWall(layout='focus-4')`, `toSnapshot(entry)` → `{channelId, source, name, nameBn}`.
  - `sanitizeSnapshot`, `sanitizeWall` (layout valid, 16 slots, valid selected/expanded/unmuted), `newId(prefix)`.
  - `reduce(state, action)` for current wall and store: `select`, `assign`, `remove`, `swap`, `makeFocus`, `setLayout`, `toggleExpand`, `toggleMute`, `setVolume`, `toggleAutoUpdate`, `toggleCollapsed`, `setHomeCountry`, `toggleFavorite`, `addCustom`, `deleteCustom`, `hydrate` (`{catalog, custom}`; unknown snapshots kept), `saveWall` (`{name, id, now}`; overwrite case-insensitive, cap 30), `deleteWall`, `openWall`, `replaceWall`.
  - Swap/make-focus move `selected`, `unmuted`, `expanded` with the exchanged channels. Make-focus requires assigned visible slot and Focus 4/6/9 or Grid 4/6/9 (Grid switches to the matching Focus layout). Assign/remove clear audio/expansion pointing at that slot. `deleteCustom` purges its id from current and all saved walls.
- `storage.js`: `STORAGE_KEY='newsroom-multiviewer/v2'`, `V1_KEY`, `loadInitial(storage)`, `saveToStorage(storage, state)`, `serializeState`, `sanitizeState(value)`, `migrateV1(raw)`, `exportBackup(state, now)`, `importBackup(text)` → `{ok:true,state}` | `{ok:false,error}`. Limits: 16 slots, 30 walls, 100 custom links, 200 favourites, names 60 (wall/custom), snapshot names 80, backup 1 MiB. Invalid/corrupt v2 is absent.
- `share.js`: `encodeShare(wall)` → base64url compact `{v:1,l, s:[[channelId,name,nameBn,source]|null]}`; `decodeShare(hash)` → `{ok, wall}`/`{ok:false,error}`; hash length ≤ 16000; valid layout/sources/names; no extra data.
- `status.js`: `createStatusChecker({checkLive, now, concurrency=3, ttl})` → `{get, check, update, isFresh}`; source-keyed; live 180 s/offline 60 s/error 20 s; in-flight dedupe; concurrency limit; errors become `{status:'error'}`.

## Task 3 — Catalogue module and data

**Files:** `public/lib/catalog.js`, `public/data/channels.json`, `scripts/verify-catalog.js`, `test/catalog.test.js`, `test/catalog-data.test.js`.

**Interfaces (catalog.js):**

- `matchesQuery(entry, query)` (trimmed NFC case-insensitive; name, nameBn, aliases; custom names only), `sortByRank(channels, category)`, `buildSidebar(channels, {query, category, country, favorites})` → `{favorites, builtins}` (AND filters; favourites filtered by query only and excluded below; sort by category rank or best rank, then name, id), `customList(custom, query)`, `companies`-free `countries(channels)` → `[{code,name}]`, `countryName(code)`.
- `resolveHomeCountry({override, detected, channels})`.
- `buildPreset({preset, channels, homeCountry, countryLabel, checkLive, concurrency=4, cap=16, target=4, onResult})` → `{wall, notice, needsCountry?, liveCount, checkedCount, fallback?}`. Rules in spec §7.2: Local = `country===homeCountry` + `news`; World/Business/Sports by category; candidates by rank/name/id, check ≤ 16 with concurrency 4, stop at 4 live, ignore late results for selection; fill remaining with top-ranked non-live checked candidates; zero-live and uncovered-country fallbacks to World as specified; World/Business/Sports zero-live builds offline fillers with notice; lookup errors count as not live; wall = Focus 4, selected 0, audio/expanded null.

**Catalogue:** schema `{version:2, channels:[...]}` as spec §6.1. Each entry: `id,name,nameBn?,aliases?,country,categories,ranks,logo?,source:{type:'youtubeChannel',channelId}`. Verify every channel ID from YouTube, include official offline channels, drop entertainment-only entries. Minimums: ≥15 BD `news`; ≥10 countries (incl. BD) with ≥3 `news`; ≥12 `world`; ≥8 `business`; ≥8 `sports`; ≥70 total. `verify-catalog.js`: offline schema/count checks + network `/live` lookup (concurrency 4), prints live/offline/per-category live counts and fails on unrecognised IDs or schema failure; not part of `npm test`. `test/catalog-data.test.js` checks schema + minimums offline.

## Task 4 — Player and tile engine

**Files:** `public/player.js`, `public/tiles.js`.

- `player.js`: load API once; `createPlayer(hostEl, {videoId, onReady, onError, onStateChange})` with `controls:0, rel:0, modestbranding:1, playsinline:1, iv_load_policy:3, fs:0, disablekb:1, autoplay:1, mute:1`; methods `mute()`, `unmute()`, `setVolume(0..100)`, `play()`, `destroy()`.
- `tiles.js`: `createTile({ tileEl, playerHostEl, coverEl, statusEl, detailEl, flashEl, now, resolveSource, createPlayerImpl, getAutoUpdate, getDocumentHidden, durationMs? })` → `{ setChannel(snapshot|null), setAudio({unmuted, volume}), setAutoUpdate(on), resync(), destroy(), onVisibilityChange(visible), getStatus(), getVideoId(), refreshLabelsForAutoUpdate() }`. Implements spec §9.2–9.3: shield/cover via DOM classes `data-status`, resolving/loading/playing/offline/error/problem/ended/unavailable, 2-min live poll, 60-s offline/error retry, bad-ID force after 5 s then every 30 s, embed-blocked (101/150) terminal except manual resync, PAUSED cover + play + 2 s fallback, ENDED destroy + problem/ended, visibility pause handling, fixed-video terminal behaviour, no timers when auto-update OFF, immediate non-forced check on turning auto-update ON, Resync clears badIds/embedBlocked and remounts even same ID, "Stream restarted — updated HH:MM" flash when a live ID changes, status callbacks to app (`onStatus`).
- Cover DOM text set by tile; overlay buttons/audio handled by app.

## Task 5 — App shell, picker, wall, sidebar, dialogs

**Files:** `public/index.html`, `public/styles.css`, `public/app.js`, `public/favicon.svg` (optional).

- Picker per spec §7.1: hero, four preset cards, Local country select, busy/disabled state, notices, shared-wall card, last-wall button, Import backup footer, catalogue error retry.
- Wall header: Home, layout button + popover (Grid/Focus pictograms), auto-update toggle, Resync all, fullscreen, sidebar toggle.
- 16 tile DOM elements with player host, shield, cover, flash, overlay (name, Listen + volume slider, Resync, Make focus, Expand, Remove); selected/hover/touch behaviour; double-click expand; drag sidebar→tile and tile↔tile swaps; Esc cancels.
- Sidebar: search, category chips, country select, Favourites group, channel rows (logo/monogram, names, status dot, on-wall mark, star), Add link, Custom section, My Walls, Share, Backup; lazy visible-row dots (≤ 12 per render, concurrency 3).
- Dialogs: Add link (channel auto-follow; video→channel via `/api/video-channel` with fixed fallback notice; limits, validation), My Walls (save/open/overwrite/delete/limits), Backup (export/import), Share fallback, Help (`?`).
- Keyboard shortcuts and `?` sheet; shortcut suppression in inputs/dialogs.
- Preset build wiring, replace confirm, wall notice banner, shared-link preview + open/dismiss confirmation, hash cleanup.
- Persistence on every change; storage failure toast once; hydrate when catalogue/custom load; v1 migration via storage.
- Responsive CSS: desktop sidebar column, mobile drawer overlay; narrow Focus 4/6 rearrangements; touch-friendly selected overlay.

## Task 6 — Local verification, deploy checkpoint, GitHub repo

- `npm install`, `npm test`, run `npm run dev` (Wrangler Pages dev) and smoke-test `/api/live` against a known live channel, `/api/geo`, `/api/video-channel`, static pages.
- Create private GitHub repo via authenticated `gh` (user approved), push branch; hand over Cloudflare Pages connection instructions; verify deployed `/api/live` from Cloudflare edge before/while continuing (if blocked, stop and report per spec §3).
- Browser verification (Chromium) of picker, presets, layouts, clean playback, audio, resync, auto-update off/on, custom links, sidebar, My Walls, backup, share, shortcuts, mobile, console/404 cleanliness. Record what was observed.
- Rewrite README for v2: features, quick start, Cloudflare deploy, catalogue maintenance, architecture, privacy, limits, known limitations/production lookup caveat.
- Clean out dead v1 server files/tests, confirm final `npm test` green and commit.

## Verification checklist

- `npm test` all green; `npm run verify-catalog` schema passes and every channel recognised.
- Wrangler Pages dev + production smoke tests.
- Manual browser checks from spec §13.
