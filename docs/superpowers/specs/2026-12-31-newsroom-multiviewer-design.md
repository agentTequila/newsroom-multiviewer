# Newsroom Multiviewer — Design

**Date:** 2026-12-31
**Status:** Approach and design approved in conversation; written up before planning.

## 1. Intent and why

A tool for a Bangladeshi TV newsroom. Output editors, producers, and the news head need to watch many live news channels at once — Bangladeshi channels (competitors and their own) and international news channels — and switch between them by name without juggling browser tabs.

The reference is multiview.world: a grid of live YouTube players, preset layouts, and per-tile audio. This project does the same thing for TV news.

Success looks like: someone in the newsroom opens one page, sees a wall of live channels, picks channels from a searchable list to fill tiles, hears one of them at a time, and can go fullscreen on a desk monitor or a wall TV.

## 2. Goals

- One web app opened in Chrome/Edge on any PC in the office, also usable fullscreen on a wall display. No per-user installs, no login.
- Grid multiviewer with layouts: 1×1, 1×2 (two side by side), 2×2, 3×2, 3×3. First run opens on 2×2 with four top Bangladeshi news channels, muted.
- Built-in channel catalog with bilingual names (English + Bangla), in this fixed order:
  1. **Bangladesh — News** (all news channels at the top of the list)
  2. **International — News**
  3. **Bangladesh — More** (entertainment, sports, others with an official live stream)
  Within a section, alphabetical by English name.
- **Custom links** section in the sidebar: the user adds their own YouTube link (live video URL, or channel link / @handle), gives it a name, and it joins the sidebar for everyone on the office network. Custom entries can be removed.
- Tile controls: select, listen (one tile unmuted at a time), expand (one tile fills the wall), remove. Double-click also expands. Clear loading / offline / unavailable states.
- Per-browser memory in `localStorage`: layout, channels on the wall, selected tile, sidebar collapsed, expanded tile. Custom links are stored on the server so they are shared.
- Built-in catalog lives in a plain data file that can be edited to add or replace channels without touching app code.
- Runs from one PC: `npm install` → `npm start` → `http://localhost:3000`, reachable from other desks at `http://<pc-ip>:3000`. A `start-multiviewer.bat` opens it with one double-click on Windows.

## 3. Non-goals

- No recording, re-broadcasting, or streaming out to viewers.
- No direct HLS / cable / IPTV / satellite feeds in v1. Entries are shaped so a direct source type could be added later, but no code for it now.
- No YouTube Data API key, no OAuth, no accounts, roles, or logins.
- No ad removal, no downloading, no proxying of video; video always plays in the user's browser from YouTube's embed.
- Not a public internet site; assumed to run on the newsroom LAN.
- Mobile layout is not a priority.

## 4. Constraints and external realities

- Source is YouTube embeds. A broadcaster must have embedding enabled; if not, the tile shows "Embedding disabled" (player errors 101/150).
- Autoplay rules: every player starts muted; sound starts only after a click on Listen.
- Some streams may show YouTube ads; we cannot remove them.
- Live-stream lookup reads the channel's public `/live` page. This is undocumented and can change; the parser is isolated and unit-tested, results are cached, and the last good result is kept briefly when a refresh fails. A channel whose lookup proves unreliable can be entered with a fixed live video ID (`youtubeVideo`) instead. Verified working on 2026-12-31: `/channel/<id>/live` and `/@handle/live` return the watch page with the video ID and `"isLive":true` when live; a channel that is not live returns its channel page (no watch canonical).
- Up to 9 players at once is heavy; hardware acceleration recommended, default is 4.
- Server needs outbound internet to youtube.com for lookups; the user's browser needs internet for players. No inbound internet needed.

## 5. Approaches considered

1. **Static page using `youtube.com/embed/live_stream?channel=…`** — no server. Rejected: the legacy auto-live embed is unreliable, fails for channels with several active streams, cannot share custom links, and gives no control over offline detection.
2. **Official YouTube Data API for live video IDs** — rejected: needs an API key, and `search.list` costs 100 of the 10,000 daily quota units per call, far too little for this many channels at a useful refresh rate.
3. **Node server + plain browser app (chosen)** — a small server resolves each channel's current live video ID, caches it, serves the UI, and stores shared custom links. The frontend embeds the resolved video ID via the YouTube IFrame Player API. No build step; only Express as a runtime dependency.

## 6. Architecture

```
Browser (plain HTML/CSS/JS + YouTube IFrame API)
   │  POST /api/live        GET/POST/DELETE /api/custom
   ▼
Node + Express server (0.0.0.0:3000 or PORT)
   ├─ static files from public/
   ├─ live resolver + in-memory cache  ──►  youtube.com (server-side fetch)
   ├─ data/channels.json        built-in catalog (read-only at runtime)
   └─ data/custom-channels.json custom links (written at runtime)
```

### 6.1 Files

```
package.json
server.js                 entry point (starts the app)
src/app.js                express app factory (exported for tests)
src/youtube.js            YouTube URL parsing, live-page parsing, source validation/key
src/resolver.js           live lookup + cache
src/catalog.js            catalog sections + custom-link store
src/errors.js             HttpError (status + message)
data/channels.json        built-in catalog
data/custom-channels.json created at runtime on first add
public/index.html
public/styles.css
public/state.js           pure UI state: defaults, reduce(), localStorage load/serialize
public/player.js          YouTube IFrame wrapper for one tile
public/tiles.js           per-tile controller: resolve, mount, monitor, retry
public/app.js             rendering, events, sidebar, dialog, boot
test/youtube.test.js
test/resolver.test.js
test/catalog.test.js
test/api.test.js
test/state.test.js
test/channels-data.test.js
scripts/verify-catalog.js checks every catalog channel resolves live (maintenance helper)
start-multiviewer.bat
README.md
docs/superpowers/specs/2026-12-31-newsroom-multiviewer-design.md
```

### 6.2 Data model

Built-in catalog entry, `data/channels.json`:

```json
{
  "id": "somoy-tv",
  "name": "Somoy TV",
  "nameBn": "সময় টিভি",
  "section": "bd-news",
  "source": { "type": "youtubeChannel", "channelId": "UCxHoBXkY88Tb8z1Ssj6CWsQ" }
}
```

- `section` is one of `bd-news`, `intl-news`, `bd-more`; section order and labels are fixed in code.
- `source.type` is `youtubeChannel` (look up whatever is live now) or `youtubeVideo` (fixed video ID).
- `id` is a stable slug unique across catalog and custom entries.

Custom link record, `data/custom-channels.json`:

```json
{ "id": "custom-1a2b3c", "name": "Somoy TV Live", "source": { "type": "youtubeVideo", "videoId": "…" } }
```
or `{ "type": "youtubeChannel", "channelId": "UC…" }` / `{ "type": "youtubeChannel", "handle": "@somoytvbd360" }`.

### 6.3 Live resolver

`resolveLive(source, { force })` returns one of:
`{ status: "live", videoId }`, `{ status: "offline" }`, `{ status: "error", message }`.

URL parsing (pure function, tested):
- Video URLs → video ID: `watch?v=`, `youtu.be/`, `/live/ID`, `/shorts/ID`. Returned as live with no network call.
- Channel references → source: `/channel/UC…` → `channelId`; `/@handle` → `handle`; `/c/…` and `/user/…` → handle form to be resolved from the page. Only `youtube.com` / `www.youtube.com` / `m.youtube.com` / `youtu.be` hosts accepted; anything else rejected with a friendly message.

Lookup (server-side `fetch`, desktop Chrome User-Agent, `Accept-Language: en-US,en;q=0.9`, redirects followed, 10 s timeout):
- Channel ID: fetch `https://www.youtube.com/channel/<id>/live?hl=en`.
- Handle: fetch `https://www.youtube.com/<handle>/live?hl=en`; the final HTML's `og:url` or canonical channel link yields the channel ID, which is remembered in a process-lifetime map so later lookups use the channel ID path.
- Live test: the HTML has `<link rel="canonical" href="https://www.youtube.com/watch?v=VIDEOID">` **and** contains `"isLive":true` → live with that video ID.
- No watch canonical → `offline` (channel page returned).
- Non-200, network error, timeout, or neither pattern found → `error`.

Cache, in memory, keyed by normalized source:
- TTLs: live 3 minutes, offline 1 minute, error 20 seconds.
- If a refresh fails with `error` and an earlier success exists (younger than 30 minutes), return the earlier video ID marked `stale: true` so a transient YouTube hiccup does not blank a playing tile.
- Handle → channel ID mapping kept for the life of the process.
- Concurrent requests for the same key share one in-flight fetch.
- `force: true` (sent by the client when a player errors) skips the TTL but is rate-limited to one forced lookup per source per 30 seconds; otherwise the cached value is returned.

### 6.4 HTTP API

- `GET /api/catalog` → `{ sections: [{ id, label, channels: [entry…] }], custom: [record…] }`. Catalog entries include their `source`; the client sends the source to `/api/live`.
- `POST /api/live` body `{ source, force? }` → resolution result. Validates `source.type` and shape; 400 otherwise.
- `POST /api/custom` body `{ name, url }` → parses `url` into a source; 400 with a clear message if the name is empty or the URL is not a recognizable YouTube link. Name trimmed, max 60 characters; URL max 500. Returns the stored record (201). Duplicate links are allowed.
- `DELETE /api/custom/:id` → 204, or 404 if unknown.
- Static files from `public/`; JSON body limit 10 kb. Listens on `0.0.0.0`, `PORT` env or 3000.
- Writes to `custom-channels.json` are serialized through a promise chain and atomic (write temp file, then rename).

### 6.5 Browser UI

```
┌──────────────────────────────────────────────────────────────────────┐
│ ☰  NEWSROOM MULTIVIEW      [ 1 ] [ 2 ] [ 2×2 ] [ 3×2 ] [ 3×3 ]  [⛶] │ header
├─────────────────┬────────────────────────────────────────────────────┤
│ 🔎 Search…      │                                                    │
│                 │        tile 1 (selected)   │      tile 2          │
│ BANGLADESH NEWS │      Somoy TV    🔊 ⛶ ✕    │    Jamuna TV         │
│  ● Somoy TV     │                            │                      │
│  ● Jamuna TV    ├────────────────────────────┼──────────────────────┤
│  …              │        tile 3              │      tile 4          │
│ INTERNATIONAL   │      Channel 24            │    News24            │
│  ● Al Jazeera   │                            │                      │
│  …              │                            │                      │
│ BANGLADESH MORE │                            │                      │
│  ● T Sports     │                            │                      │
│  …              │                            │                      │
│ CUSTOM   ＋ Add │                                                    │
└─────────────────┴────────────────────────────────────────────────────┘
```

- **Select:** clicking a tile selects it (accent border). There is always exactly one selected tile when a tile is visible. Clicking a sidebar channel assigns it to the selected tile, replacing what was there. Clicking an already-assigned channel again re-syncs that tile (useful if a stream got stuck). While the search box has text, the selected tile stays selected.
- **Empty tile:** placeholder "Select a channel" (click to select).
- **Layout switch:** assignments are kept across 9 slots; the layout shows the first N slots (1, 2, 4, 6, 9). Players for hidden slots are destroyed; switching back re-creates them (resolution is cached server-side, so it is quick). No channels are lost by switching layout. On smaller layouts, the selected tile index is clamped into the visible range.
- **Listen:** clicking 🔊 unmutes that tile and mutes every other tile; clicking it again mutes it. Removing the unmuted tile mutes everything. All players start muted.
- **Expand (solo):** ⛶ makes that tile fill the wall area; clicking ⛶ again or pressing Esc returns to the grid. Hiding the sidebar (☰) works independently and gives more room; both states persist.
- **Fullscreen:** ⛶ in the header toggles browser fullscreen on the whole app for a wall TV.
- **Search:** case-insensitive substring match on `name` and `nameBn`; sections with no matches are hidden; the Custom section keeps its "＋ Add" button visible.
- **Sidebar rows:** English name primary with Bangla name as secondary text; a small "on wall" dot for entries currently assigned to a visible tile. Live/offline is not shown in the sidebar (it is only known for wall tiles).
- **Add link dialog:** Name + YouTube link fields, Add/Cancel. Server errors are shown inline. Each custom row has a small ✕ (confirm first) that calls DELETE; if that channel is on the wall its tiles clear to empty.
- **Tile state machine:** `resolving` → `loading` (player created) → `playing` / `unavailable` (embedding disabled) / `offline` (show "Channel is offline — retrying") / `error` (show message, retry). States render as a centered message and/or the player. Channel name stays visible in the overlay in every state.
- **Live refresh:** each mounted tile re-checks its source on a 2-minute timer, plus when its player errors or reports ended. Same video ID → nothing changes; different ID → destroy and recreate the player with the new ID; offline → state `offline` and retry every 60 s; resolve error → keep a playing tile as is, or show the retry message and retry every 60 s. A player error or `ended` on a live video adds that video ID to the tile's failed set, destroys the player, and asks for a forced lookup after 5 s; if the lookup returns an ID in the failed set, the tile shows "Stream problem — retrying" and asks again in 30 s until a different ID appears. Embedding-disabled errors (101/150) stop retries for that assignment. Retry timers are cleared when a tile unmounts or is reassigned.
- **Persistence (localStorage, one key):** layout, 9-slot assignment list, selected index, expanded index, sidebar collapsed, unmuted index. Each assignment stores `{ channelId, source, name, nameBn }` — a snapshot so the wall can be drawn immediately on reload. On load, tiles are created from these snapshots without waiting for the catalog. Once a catalog response arrives, assignments whose `channelId` starts with `custom-` and is not in the returned custom list are cleared to empty (a deleted custom link never resurrects), and assignments matching a current catalog/custom entry refresh their `source` and names from it. Built-in assignments are kept even if the catalog fetch fails or the entry was later removed from the data file. If nothing is saved, first-run defaults apply: 2×2, the first four `bd-news` channels, tile 0 selected, all muted.
- **Overlay controls** appear on hover or when the tile is selected, so the picture stays clean.

### 6.6 YouTube player wrapper (`public/player.js`)

- Loads `https://www.youtube.com/iframe_api` once; a promise resolves on `onYouTubeIframeAPIReady`.
- `createPlayer(element, { videoId, onError, onStateChange })` → `new YT.Player(...)` with
  `playerVars: { autoplay: 1, mute: 1, controls: 0, rel: 0, playsinline: 1, iv_load_policy: 3, fs: 0, disablekb: 1 }`.
  Hides YouTube's own controls and keyboard handling; overlay buttons are the UI. On ready: `mute()` then `playVideo()`.
- `unmute()` → `unMute()` + `setVolume(100)`; `mute()` → `mute()`.
- Changing live video: destroy the player and create a new one on a fresh element (simplest and avoids stale iframe state).
- Error handling: codes 101/150 → `unavailable` (embedding disabled), no retry loop; codes 2/5/100 or unstarted timeout → report error to the tile, which runs the re-resolve path.
- `destroy()` calls `player.destroy()`.

### 6.7 Catalog content

- Built during implementation by finding each broadcaster's official YouTube channel and verifying `/live` returns a live video. Target coverage:
  - **Bangladesh — News:** all major 24/7 news channels with an official live stream (start from: Somoy TV, Jamuna TV, Channel 24, News24, DBC News, ATN News, Ekattor TV, Independent TV, NTV, RTV, Maasranga TV, Channel i, Bangla Vision, Gazi TV, Star News, BTV; add every other official one found). Each entry's channel must be the broadcaster's official channel (verified via the channel's official links/handle), not a re-upload or fan channel.
  - **International — News:** live 24/7 news channels such as Al Jazeera English, Sky News, DW News, France 24 English, Al Jazeera, BBC News, CNN, Reuters, AP, Bloomberg, CNBC, WION, India Today, NDTV, Aaj Tak, DD News, Geo News, ARY News, TRT World, CNA, ABC News Live, NBC News NOW — whichever verify live and embeddable.
  - **Bangladesh — More:** entertainment/sports channels with official 24/7 live streams (e.g. T Sports, ATN Bangla, Deepto TV, Nagorik TV, Ekushey TV, Channel 9, Duronto TV).
- Channels that are not currently live or block embedding are left out; README explains how to add one later by editing `data/channels.json`. The final list is data, not part of this design; `npm run verify-catalog` re-checks it.
- A first-run default uses the first four `bd-news` entries in catalog order, so the four top news channels are at the top of that section.

### 6.8 Testing and verification

- `node --test` suite, no extra test dependencies:
  - URL parsing: watch, youtu.be, live, shorts, channel, @handle, non-YouTube, garbage.
  - Page parsing from saved fixture HTML: live page, offline channel page, malformed page.
  - Resolver with injected fake fetch: live/offline/error, cache TTLs, stale-on-error, force rate limit, in-flight sharing, handle→ID map.
  - API (start `app` on port 0 and use `fetch`): catalog shape and section order; `/api/live` with an injected resolver; custom add/list/delete, validation errors, persistence across app instances using a temp data file; static index served.
- Manual browser verification against real YouTube streams during implementation: channels play, live audio after Listen, layout switches, expand, fullscreen, search, custom add/remove shared across two browser contexts, reload restores state, offline channel shows the right state.
- If the sandbox browser cannot reach YouTube, say so and ask the user to check playback on their machine.
- `scripts/verify-catalog.js` prints a table of each catalog channel and whether it currently resolves live (not part of the test suite; external dependency).

### 6.9 Calls I made (not user-decided)

- Node ≥ 20 + Express, plain ES-module frontend, no build step.
- Custom links are stored server-side and shared; wall state is per browser.
- First-run wall is 2×2 with the first four BD news channels.
- Duplicate custom links allowed. Other browsers pick up custom-link changes without a reload: the client re-fetches `/api/catalog` every 30 s and on window focus and updates the sidebar. If a removed custom channel is on that browser's wall, its tiles clear to empty.
- Dark theme only; English UI labels with Bangla channel names.

## 7. Size

One project: server + resolver + frontend + catalog data + tests + README.
