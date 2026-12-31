# Newsroom Multiviewer

A browser-based multiviewer for a TV newsroom. Producers, output editors and the news head can pick live Bangladeshi and international news channels by name and watch several of them side by side on one wall.

- One PC runs a tiny Node server on the office LAN; everyone else just opens a browser.
- Channels are official YouTube live streams — no cable, IPTV or HLS feeds.
- No login. Everyone shares the same built-in channel list and the same custom links.
- Each viewer's own wall (which channels are in which tile, layout, audio) is saved in their own browser.

## Requirements

- **Node.js 20 or newer** on the PC that runs the server ([nodejs.org](https://nodejs.org)).
- **Google Chrome or Microsoft Edge** on each viewing PC (current version).
- **Internet access** on the viewing PCs, because the videos play from YouTube.

## Quick start (the PC that will host it)

1. Install [Node.js 20+](https://nodejs.org) if it is not already installed.
2. Open this folder in a terminal and run:

   ```bash
   npm install
   npm start
   ```

3. Open **http://localhost:3000** in Chrome or Edge.

Alternatively, on Windows just double-click **`start-multiviewer.bat`**. It installs the dependencies on first run, opens the browser after a couple of seconds, and starts the server. Keep the black terminal window open while the newsroom is using the wall — closing it stops the server.

## Opening it from other desks

1. On the server PC, open Command Prompt and run `ipconfig`. Note the **IPv4 Address** of the active network adapter (for example `192.168.0.25`).
2. On any other PC on the same office network, open Chrome or Edge and go to:

   ```
   http://192.168.0.25:3000
   ```

   Use the IP address you found on the server PC instead of `192.168.0.25`.
3. The first time the server starts, Windows may show a **Firewall** prompt. Click **Allow access** (for Private networks at least). If other desks cannot connect, check that this prompt was allowed and that the server PC and the other desks are on the same network.

## How to use

- **Put a channel on the wall:** click the tile you want to change (it gets a blue outline), then click a channel in the left sidebar. Clicking the same channel again while it is in that tile re-syncs it.
- **Layouts:** use the buttons in the top bar — `1`, `2` (side by side), `2×2`, `3×2`, `3×3`. Tiles that are hidden by a smaller layout are remembered and come back when you switch to a larger layout.
- **Listen:** every tile starts muted. Click the speaker button on a tile (or hover the tile) to hear that channel; only one tile can be heard at a time. Click it again to mute.
- **Expand:** click the expand button on a tile, or double-click the tile, to make it fill the whole wall. Press `Esc` or double-click again to go back.
- **Fullscreen:** the button at the far right of the top bar makes the whole wall fullscreen. Press `Esc` to leave fullscreen.
- **Hide/show the sidebar:** the ☰ button.
- **Search:** type in the sidebar search box. It matches English and Bangla names.
- **Add a custom link:** click **＋ Add link** at the bottom of the sidebar. Give it a name and paste a YouTube video link (`https://youtu.be/…`, `https://www.youtube.com/watch?v=…`), a channel link (`https://www.youtube.com/channel/UC…`), or a channel handle link (`https://www.youtube.com/@name`). Custom links are stored on the server and are **shared by everyone** on the office network. The ✕ next to a custom link removes it for everyone.
- **Saved automatically:** your layout, tile assignments, selected tile, audio choice and sidebar state are remembered in your browser for next time.
- Channels that are already on your visible wall show a blue dot in the sidebar.

## The channel list

The built-in list is in **`data/channels.json`**. It has three sections, shown in this order in the sidebar:

1. **Bangladesh — News** — Bangladeshi news and current-affairs channels.
2. **International — News** — international news channels (including major South Asian and Arabic-language news channels).
3. **Bangladesh — More** — other Bangladeshi live streams.

Channels are listed alphabetically inside each section.

At the time the list was built (31 December 2026) every entry was confirmed to be an **official** channel currently streaming live on YouTube. Broadcasters that were not streaming at that moment (for example Maasranga, BanglaVision, Nagorik, Deepto, ATN Bangla, BTV, T Sports) are not in the list; you can add them once they are live — see below.

### Adding or editing a built-in channel

1. Find the broadcaster's **official** YouTube channel (check the channel's own description or the broadcaster's website — avoid re-upload/fan channels).
2. Get its channel ID: open the channel page → **About** → **Share channel** → **Copy channel ID** (it starts with `UC` and is 24 characters long). You can also copy the handle (for example `@somoytvbd360`) instead; the server looks up the channel ID from it.
3. Open `data/channels.json` in any text editor and add an entry, or edit an existing one:

   ```json
   { "id": "maasranga-tv", "name": "Maasranga TV", "nameBn": "মাছরাঙ্গা টিভি", "section": "bd-news", "source": { "type": "youtubeChannel", "channelId": "UC..." } }
   ```

   - `id` — unique short slug using lowercase letters, digits and hyphens. Do not change an existing `id` unless you are happy for viewers' saved walls to treat it as a new channel.
   - `name` — English name shown in the sidebar.
   - `nameBn` — Bangla name (optional for international channels; use `null` if none).
   - `section` — `bd-news`, `intl-news` or `bd-more`.
   - `source` — `{ "type": "youtubeChannel", "channelId": "UC…" }` or `{ "type": "youtubeChannel", "handle": "@handle" }` for a channel; `{ "type": "youtubeVideo", "videoId": "…" }` if you want to pin one specific live video instead (useful when a channel's `/live` page is unreliable).
4. Check the file and confirm every channel is live right now:

   ```bash
   npm run verify-catalog
   ```

   It prints `OK` or `FAIL` for every channel and exits with an error if any failed. Restart the server (`Ctrl+C`, then `npm start`) after editing the file, or wait up to 30 seconds — open walls refresh the list automatically.

You can also run `npm test` to check the project's own tests.

## Troubleshooting

- **"Channel is offline — retrying"** — the broadcaster is not streaming on YouTube right now, or its `/live` page did not show a live video. The tile retries every minute and starts by itself when the channel comes back.
- **"This stream can't be embedded"** — the broadcaster has turned off embedding for that live video. Nothing on our side can play it; try another channel or wait for their next stream. The tile stops retrying until you re-sync it by clicking the channel again.
- **"Couldn't load this stream — retrying" / "Stream problem — retrying"** — the server could not read YouTube's public live page, or the video ended or failed. It retries automatically. To try immediately, click the same channel in the sidebar again (re-sync).
- **Ads** — some broadcasters show YouTube ads on their streams; they are part of the broadcaster's YouTube feed.
- **The wall feels slow with 9 tiles** — each tile is a separate YouTube player. On an older PC, use the `2×2` or `3×2` layout, or collapse the sidebar. Hidden tiles are stopped completely.
- **Other desks cannot open the page** — allow Node through the Windows Firewall when prompted, and make sure they use the server PC's IP address (`ipconfig`) and port `3000`.
- **A channel has no sound** — click its speaker button; only one tile is audible at a time.
- **The lookup fails occasionally** — the server reads YouTube's public `/live` page, which is not an official API, so a request can fail briefly. It serves the last known video for up to 30 minutes and retries; re-sync the tile if needed.

## Limits

- Only official YouTube live streams are supported in this version. There is no HLS, cable, satellite or IPTV-box input.
- Custom links must be YouTube video, channel or handle links.
- It is meant for the office **LAN** only (no login, no internet-facing hardening). Do not expose it to the public internet.
- Anyone on the LAN can add or remove shared custom links; the wall each person sees is still their own.

## Project layout

- `server.js` — starts the server on port 3000 (`PORT` environment variable to change it).
- `src/` — resolver (YouTube live lookup + cache), catalog + shared custom links, Express app.
- `public/` — the browser app (HTML, CSS, ES modules; no build step).
- `data/channels.json` — built-in channel list.
- `data/custom-channels.json` — created automatically when someone adds a custom link.
- `scripts/verify-catalog.js` — `npm run verify-catalog`.
- `test/` — automated tests (`npm test`).
