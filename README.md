# Newsroom Multiviewer

A public, no-login live TV wall for newsrooms and viewers. Pick **Local News**, **World News**, **Business**, or **Sports** and the app builds a Focus wall from official channels that are live *right now*.

- Static frontend on Cloudflare Pages + one tiny stateless Pages Function (`/api/live`, `/api/video-channel`, `/api/geo`).
- No accounts, no database, no server to maintain. Personal data stays in the browser (`localStorage`).
- Official YouTube live channels only (curated catalogue). Users can also add their own public YouTube links locally.

## Quick start (local)

```bash
npm install
npm run dev
```

Open the URL printed by Wrangler (usually `http://127.0.0.1:8788`).

> Note: the old v1 LAN server (`localhost:3000`) is removed from active code. Use `npm run dev` for v2.

## Tests

```bash
npm test
npm run verify-catalog
```

`verify-catalog` checks the curated catalogue schema and probes live/offline status (and logo URLs). Lookup failures are reported as warnings; schema/count failures exit non-zero.

## Deploy (Cloudflare Pages)

1. Push this repo to GitHub (private is fine).
2. In Cloudflare Dashboard: **Workers & Pages → Create → Pages → Connect to Git** and select the repo.
3. Build settings:
   - Framework preset: **None**
   - Build command: *(empty)*
   - Build output directory: `public`
4. Deploy. Pages Functions in `functions/` are detected automatically.

After deploy, verify the hard gate:
- `https://<your-project>.pages.dev/api/geo` returns a country code.
- `POST https://<your-project>.pages.dev/api/live` with `{"source":{"type":"youtubeChannel","channelId":"UCNye-wNBqNL5ZzHSJj3l8Bg"}}` returns a live/offline result (proves edge egress to YouTube works).

## Features

- One-click presets (Local/World/Business/Sports) with live-first selection and sensible fallbacks.
- Focus 4/6/9 + Grid 1/2/4/6/9/12/16 layouts, drag/swap, solo expand, fullscreen.
- Per-tile Listen (exclusive audio) + volume, Resync, auto-update (default on).
- Channel sidebar: search (English/Bangla), category/country filters, favourites, lazy live/offline dots, local custom links.
- My Walls (saved locally), shareable wall links (snapshot, no personal data), JSON backup/import.
- No YouTube Share/"More videos" overlays on tiles (shielded player surface).

## Data & privacy

- Saved walls, favourites, custom links, volume, auto-update, and home-country override are stored in this browser only (`localStorage` key `newsroom-multiviewer/v2`).
- Share links encode only the wall snapshot in the URL hash (`#w=...`); opening a shared link never overwrites local data without confirmation.
- The only server-side calls are `/api/geo` (country from Cloudflare request) and `/api/live`/`/api/video-channel` (public YouTube lookups). No analytics, no accounts.

## Catalogue

Built-in channels live in `public/data/channels.json` (version 2). Each entry has `id`, `name`, optional `nameBn`/`aliases`, `country`, `categories`, `ranks`, optional `logo`, and a YouTube `source` (`youtubeChannel` with a `channelId`, or `youtubeVideo` for a curated fixed live stream). After edits run:

```bash
npm run verify-catalog
```

## Limits

- YouTube embeds may show ads and are subject to YouTube availability/embedding rules.
- Live detection is best-effort (public YouTube page parsing); channels can go offline or change streams.
- Local storage is per-browser/profile; use Export/Import JSON to move a setup.
