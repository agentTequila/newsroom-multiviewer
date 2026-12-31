# Newsroom Multiviewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser-based multiviewer on the office LAN that shows a grid of live Bangladeshi and international news channels (plus custom YouTube links) side by side, with per-tile audio and easy channel picking.

**Architecture:** A small Node/Express server resolves each channel's current live YouTube video ID by reading its public `/live` page (cached), serves a no-build-step static frontend, and stores shared custom links in a JSON file. The frontend renders a tile grid with the YouTube IFrame Player API; each tile resolves, mounts, monitors, and retries its own stream.

**Tech Stack:** Node ≥ 20 (ESM), Express 5, plain HTML/CSS/ES modules, YouTube IFrame Player API, `node:test` for tests.

**Spec:** `docs/superpowers/specs/2026-12-31-newsroom-multiviewer-design.md`

## Global Constraints

- Node ≥ 20, `"type": "module"`; runtime dependency: `express` (v5) only; tests use `node:test` + `node:assert/strict` only.
- No build step, no frontend framework, no TypeScript.
- Server listens on `0.0.0.0`, port `process.env.PORT || 3000`.
- Video is never proxied: the server only fetches YouTube HTML pages for live lookup; players run in the user's browser.
- No API keys, no OAuth, no accounts.
- All text that comes from channel names or user-entered custom names is written to the DOM with `textContent` / `createElement`, never `innerHTML`.
- Bangla text is UTF-8; UI labels are English.
- `localStorage` key: `newsroom-multiviewer/v1`. Data files under `data/`: `channels.json` (built-in, edited by hand) and `custom-channels.json` (runtime, git-ignored).
- Resolver cache TTLs: live 180 000 ms, offline 60 000 ms, error 20 000 ms; stale-on-error window 30 min; force cooldown 30 s; fetch timeout 10 s.
- Commit after every task.

## Review Focus

1. **Hostile or odd custom-link names** (`<img src=x onerror=alert(1)>`, quotes, emoji, Bangla) must appear as literal text in the sidebar and never execute or break layout — Task 6 rendering rule, verified in Task 8 step 3.
2. **Corrupt or hand-edited `localStorage`** (bad JSON, unknown layout, wrong slot count, out-of-range selected/expanded/unmuted, bogus source) must load as a valid state without crashing — Task 5 tests.
3. **YouTube page shape changes / bot or consent HTML / non-200 / timeout** must become `{status:'error'}` (not offline, no crash), stay cached briefly, and not blank a playing tile while a success is < 30 min old — Task 2 tests 5–7.
4. **A stream goes offline or restarts mid-watch** (video ID changes, player ends or errors) must show "offline — retrying" or swap to the new video, never stay stuck with a dead player and a stale "playing" look — Task 6 logic, Task 8 browser check.
5. **A custom link is deleted while playing on this or another browser** must clear those tiles, drop audio focus, and never resurrect after a reload — Task 5 hydrate tests, Task 8 check with two browser contexts.

---

### Task 1: Project setup + YouTube parsing module

**Files:**
- Create: `package.json`, `.gitignore`, `src/youtube.js`, `test/youtube.test.js`

**Interfaces:**
- Produces (all named exports of `src/youtube.js`):
  - `parseYouTubeInput(text: unknown): Source | null` — `Source` is `{type:'youtubeVideo', videoId}` | `{type:'youtubeChannel', channelId}` | `{type:'youtubeChannel', handle}`.
  - `parseLivePage(html: string): {status:'live', videoId, channelId} | {status:'offline', channelId} | {status:'unknown'}` (`channelId` may be `null`).
  - `isValidSource(source: unknown): boolean`
  - `sourceKey(source: Source): string` → `video:<id>` / `channel:<id>` / `handle:<handle>`.

- [ ] **Step 1: Initialise the repo and package**

`package.json`:
```json
{
  "name": "newsroom-multiviewer",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "description": "Multiviewer for live news channels in a newsroom",
  "engines": { "node": ">=20" },
  "scripts": {
    "start": "node server.js",
    "test": "node --test",
    "verify-catalog": "node scripts/verify-catalog.js"
  }
}
```
`.gitignore`: `node_modules/`, `data/custom-channels.json`, `data/*.tmp`, `*.log`, `.env`.
Run: `git init`, then `npm install express@^5` (this adds express to dependencies). If git has no identity configured, set repo-local `user.name` / `user.email`.

- [ ] **Step 2: Write failing tests** in `test/youtube.test.js` using `node:test` + `node:assert/strict`, importing from `../src/youtube.js`:

`parseYouTubeInput`:
```js
test('extracts video ids from every common video URL form', () => {
  const v = { type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' };
  for (const url of [
    'https://www.youtube.com/watch?v=Gd66yq0Qy8Q&t=10s',
    'https://youtu.be/Gd66yq0Qy8Q?t=5',
    'https://www.youtube.com/live/Gd66yq0Qy8Q?si=x',
    'https://www.youtube.com/shorts/Gd66yq0Qy8Q',
    'https://m.youtube.com/watch?v=Gd66yq0Qy8Q',
  ]) assert.deepEqual(parseYouTubeInput(url), v, url);
});

test('extracts channel sources from channel, handle, c and user URLs', () => {
  assert.deepEqual(parseYouTubeInput('https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ/live'),
    { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' });
  assert.deepEqual(parseYouTubeInput('https://www.youtube.com/@somoytvbd360/live'),
    { type: 'youtubeChannel', handle: '@somoytvbd360' });
  assert.deepEqual(parseYouTubeInput('youtube.com/@somoytvbd360'),
    { type: 'youtubeChannel', handle: '@somoytvbd360' });
  assert.deepEqual(parseYouTubeInput('https://www.youtube.com/c/SomeName'),
    { type: 'youtubeChannel', handle: '/c/SomeName' });
  assert.deepEqual(parseYouTubeInput('https://www.youtube.com/user/SomeName'),
    { type: 'youtubeChannel', handle: '/user/SomeName' });
});

test('rejects non-YouTube and malformed links', () => {
  for (const url of ['https://vimeo.com/12345', 'not a url', '', 'javascript:alert(1)',
    'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/feed/subscriptions',
    'https://youtube.com.evil.com/watch?v=Gd66yq0Qy8Q', 'https://www.youtube.com/@', undefined, 42])
    assert.equal(parseYouTubeInput(url), null, String(url));
});
```

`parseLivePage`:
```js
const LIVE = '<link rel="canonical" href="https://www.youtube.com/watch?v=Gd66yq0Qy8Q">' +
  '<meta property="og:url" content="https://www.youtube.com/watch?v=Gd66yq0Qy8Q">' +
  '{"channelId":"UCxHoBXkY88Tb8z1Ssj6CWsQ","isLive":true}';
const OFFLINE = '<link rel="canonical" href="https://www.youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA">' +
  '<meta property="og:url" content="https://www.youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA">' +
  '"externalId":"UCX6OQ3DkcsbYNE6H8uQQuVA","channelMetadataRenderer":{},"channelId":"UCother0000000000000000"';

test('parses a live channel page', () => {
  assert.deepEqual(parseLivePage(LIVE),
    { status: 'live', videoId: 'Gd66yq0Qy8Q', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' });
});
test('parses an offline channel page (uses canonical channel id, not featured channelId)', () => {
  assert.deepEqual(parseLivePage(OFFLINE), { status: 'offline', channelId: 'UCX6OQ3DkcsbYNE6H8uQQuVA' });
});
test('a watch page without isLive:true counts as offline', () => {
  assert.deepEqual(parseLivePage('<link rel="canonical" href="https://www.youtube.com/watch?v=Gd66yq0Qy8Q">{"isLive":false}'),
    { status: 'offline', channelId: null });
});
test('unrecognised HTML is unknown', () => {
  assert.deepEqual(parseLivePage('<html><body>Before you continue to YouTube</body></html>'), { status: 'unknown' });
});
```

`isValidSource` / `sourceKey`:
```js
test('validates sources', () => {
  assert.equal(isValidSource({ type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' }), true);
  assert.equal(isValidSource({ type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' }), true);
  assert.equal(isValidSource({ type: 'youtubeChannel', handle: '@somoytvbd360' }), true);
  assert.equal(isValidSource({ type: 'youtubeVideo', videoId: 'short' }), false);
  assert.equal(isValidSource({ type: 'hls', url: 'https://x/y.m3u8' }), false);
  assert.equal(isValidSource({ type: 'youtubeChannel', handle: 'somoy' }), false);
  assert.equal(isValidSource(null), false);
});
test('builds stable cache keys', () => {
  assert.equal(sourceKey({ type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' }), 'video:Gd66yq0Qy8Q');
  assert.equal(sourceKey({ type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' }), 'channel:UCxHoBXkY88Tb8z1Ssj6CWsQ');
  assert.equal(sourceKey({ type: 'youtubeChannel', handle: '@somoytvbd360' }), 'handle:@somoytvbd360');
});
```

- [ ] **Step 3: Run `node --test test/youtube.test.js`** — expect failure (module `../src/youtube.js` not found).

- [ ] **Step 4: Implement `src/youtube.js`** with these rules:
  - `parseYouTubeInput`: trim; prefix `https://` when no scheme; parse with `URL`; only `http:`/`https:` and hosts `youtube.com`, `www.youtube.com`, `m.youtube.com`, `youtu.be`; `youtu.be/<id>` → video; `youtube.com`: `watch` + `v` param (11 chars `[A-Za-z0-9_-]`) → video; `live|shorts|embed/<11 chars>` → video; `channel/<UC + 22 chars>` → channelId; first path segment matching `^@[A-Za-z0-9._-]+$` → handle; `c|user/<name>` → handle `/<kind>/<name>`; anything else → `null`. Never throw.
  - `parseLivePage`: read first `<link rel="canonical" href="...">`. If canonical starts with `https://www.youtube.com/watch?v=` and the next 11 chars are valid and `html.includes('"isLive":true')` → live, `channelId` = first match of `/"channelId":"(UC[A-Za-z0-9_-]{22})"/` or `null`. Else if canonical is a watch URL, or canonical/`og:url` is `https://www.youtube.com/channel/UC…`, or `html.includes('"channelMetadataRenderer"')` → offline, `channelId` = channel URL from canonical, else from `og:url`, else `/"externalId":"(UC[A-Za-z0-9_-]{22})"/`, else `null`. Else `{status:'unknown'}`.
  - `isValidSource`: shapes above; `handle` must match `/^(@[A-Za-z0-9._-]+|\/(c|user)\/[A-Za-z0-9._-]+)$/`; channelId `/^UC[A-Za-z0-9_-]{22}$/`; videoId `/^[A-Za-z0-9_-]{11}$/`.
  - `sourceKey`: as in the test.

- [ ] **Step 5: Run `node --test test/youtube.test.js`** — expect all pass. Commit (`git add -A && git commit -m "Add project setup and YouTube URL/page parsing"`).

---

### Task 2: Live resolver with cache (`src/resolver.js`)

**Files:**
- Create: `src/resolver.js`, `test/resolver.test.js`

**Interfaces:**
- Consumes: `parseLivePage`, `sourceKey` from `src/youtube.js`.
- Produces: `createResolver(options?): { resolve(source, {force}?): Promise<Result> }` where `Result` = `{status:'live', videoId, stale?:true} | {status:'offline'} | {status:'error', message}`. Options (all optional): `fetchImpl` (default `globalThis.fetch`), `now` (default `Date.now`), `ttl` (merged over `{live:180000, offline:60000, error:20000}`), `staleMs` (1800000), `forceCooldownMs` (30000), `fetchTimeoutMs` (10000).

- [ ] **Step 1: Write failing tests** in `test/resolver.test.js` (fixtures `LIVE`, `OFFLINE` as in Task 1; helper `ok(html)` returns `{ok:true, status:200, text: async () => html}`, `fail()` rejects `new Error('network')`; fake `fetchImpl` records `calls.push({url, init})` and shifts responses; fake clock `let t = 1_000_000; const now = () => t`). Tests:
  1. video source → `{status:'live', videoId}` with zero fetch calls.
  2. channel source live → first call URL is `https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ/live?hl=en`, `init.headers['user-agent']` contains `Mozilla`, result equals `{status:'live', videoId:'Gd66yq0Qy8Q'}`.
  3. cache within TTL: second resolve at `t+179999` makes no new call; at `t+180000` a new call is made and its new video ID is returned.
  4. offline cached 60 s, result `{status:'offline'}`.
  5. rejection / `{ok:false, status:429, text}` / unknown HTML each give `{status:'error', message:'YouTube lookup failed'}`; cached 20 s (no new call inside 20 s).
  6. stale-on-error: success, advance past 180 s, next fetch fails → `{status:'live', videoId:'Gd66yq0Qy8Q', stale:true}`; 20 s later fetch succeeds with a different ID → fresh result with new ID.
  7. stale window: success, advance `staleMs+1`, fetch fails → `{status:'error', message:'YouTube lookup failed'}`.
  8. force: first success at t0; `force:true` at t0+10s → new fetch; `force:true` at t0+20s → cached (still 2 calls); `force:true` at t0+41s → new fetch (3 calls).
  9. in-flight sharing: deferred fetch, two concurrent `resolve` calls → both resolve to the same result, 1 call.
  10. handle mapping: handle `@somoytv` fetches `https://www.youtube.com/@somoytv/live?hl=en`; after TTL the same source fetches `https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ/live?hl=en` (channel URL). An offline handle page with canonical channel ID also maps to the channel URL.

- [ ] **Step 2: Run `node --test test/resolver.test.js`** — expect failure (module missing).

- [ ] **Step 3: Implement `src/resolver.js`:**
  - Video source: return `{status:'live', videoId}` immediately.
  - Cache entry per `sourceKey`: `{result, expiresAt, lastForcedAt, lastSuccess}` (`lastSuccess` = `{videoId, at}` or `null`; initial `lastForcedAt = 0`).
  - `resolve(source, {force=false}={})`: if entry is fresh and not (`force` and `now - lastForcedAt >= forceCooldownMs`) → return copy of cached result. If a fetch for the key is in flight → return its promise. Otherwise set `lastForcedAt = now` when a fresh entry is bypassed by force, and run one lookup.
  - Lookup URL: channelId → `https://www.youtube.com/channel/<id>/live?hl=en`; handle → resolved channel ID from the handle map if known, else `https://www.youtube.com<handle>/live?hl=en`. Fetch with headers `user-agent` (desktop Chrome UA), `accept-language: en-US,en;q=0.9`, `signal: AbortSignal.timeout(fetchTimeoutMs)`. Non-OK status throws. On `parseLivePage` live/offline with a `channelId` and source handle → store handle→channelId.
  - Outcomes: live → entry result `{status:'live', videoId}`, `expiresAt = now + ttl.live`, `lastSuccess = {videoId, at: now}`. Offline → `{status:'offline'}`, expiry `ttl.offline`. Error → if `lastSuccess` and `now - lastSuccess.at <= staleMs` → result `{status:'live', videoId:lastSuccess.videoId, stale:true}` else `{status:'error', message:'YouTube lookup failed'}`; either way expiry `ttl.error`, `lastSuccess` unchanged.

- [ ] **Step 4: Run `node --test test/resolver.test.js`, then `npm test`** — all pass. Commit.

---

### Task 3: Catalog + custom-link store (`src/errors.js`, `src/catalog.js`)

**Files:**
- Create: `src/errors.js`, `src/catalog.js`, `test/catalog.test.js`

**Interfaces:**
- Produces:
  - `src/errors.js`: `export class HttpError extends Error { constructor(status, message) }` (sets `this.status`).
  - `src/catalog.js`: `export const SECTIONS = [{id:'bd-news', label:'Bangladesh — News'}, {id:'intl-news', label:'International — News'}, {id:'bd-more', label:'Bangladesh — More'}]`.
  - `createCatalog({ channelsFile, customFile, idGen? }): { getSections(), listCustom(), addCustom({name, url}), removeCustom(id) }`.
    - `getSections()` → `[{id, label, channels: [{id, name, nameBn, section, source}]}]` in `SECTIONS` order, channels alphabetical by `name` (`localeCompare(name, 'en', {sensitivity:'base'})`), entries with unknown `section` omitted, `nameBn` defaulted to `null`.
    - `listCustom()` → `[{id, name, source}]` (missing file → `[]`).
    - `addCustom({name, url})` → stored record; `removeCustom(id)` → resolves `undefined`.

- [ ] **Step 1: Write failing tests** in `test/catalog.test.js` (temp dir via `fs.mkdtemp(path.join(os.tmpdir(), 'mv-'))`, fixture channels file with: `somoy-tv` (bd-news, nameBn 'সময় টিভি', channel source), `jamuna-tv` (bd-news, no nameBn, channel source), `al-jazeera` (intl-news, video source), `t-sports` (bd-more, video source), `weird` (section `nope`)). Assert:
  - `getSections()` returns 3 sections with ids `['bd-news','intl-news','bd-more']` and labels from `SECTIONS`; bd-news names are `['Jamuna TV','Somoy TV']`; `weird` absent; `somoy-tv.nameBn === 'সময় টিভি'`, `jamuna-tv.nameBn === null`; each channel has exactly the keys `id,name,nameBn,section,source`.
  - `listCustom()` is `[]` when the file does not exist.
  - `addCustom({name:'  My Link  ', url:'https://youtu.be/Gd66yq0Qy8Q'})` → `{id:'custom-a', name:'My Link', source:{type:'youtubeVideo', videoId:'Gd66yq0Qy8Q'}}` with `idGen` returning `custom-a`; channel URL gives `{type:'youtubeChannel', channelId}`; `@handle` URL gives `{type:'youtubeChannel', handle:'@somoytvbd360'}`.
  - Validation (use `assert.rejects(..., err => err instanceof HttpError && err.status === 400 && err.message === '…')`): empty/whitespace/non-string name → `'Name is required'`; 61-char name → `'Name is too long (max 60 characters)'`; `'https://vimeo.com/1'`, `''`, non-string url → `'Enter a YouTube video or channel link'`; 501-char url → `'Link is too long (max 500 characters)'`.
  - Persistence: a second `createCatalog` on the same `customFile` lists the added record. No `*.tmp` file remains in the temp dir.
  - Remove: `removeCustom(id)` removes it from `listCustom()`; removing an unknown id rejects with `HttpError` status 404 message `'Link not found'`.
  - Concurrency: `Promise.all([addCustom(...), addCustom(...)])` with `idGen` yielding `custom-a`, `custom-b` → both present in `listCustom()`.
  - Only the chosen `idGen` values are used; if an id collides with an existing one, `idGen` is called again (up to 5 tries).

- [ ] **Step 2: Run `node --test test/catalog.test.js`** — expect failure.

- [ ] **Step 3: Implement `src/errors.js` and `src/catalog.js`:**
  - Default `idGen`: `'custom-' + randomBytes(4).toString('hex')` from `node:crypto`.
  - `getSections`: `readFile(channelsFile, 'utf8')`, `JSON.parse`; group by section, sort as above.
  - Custom file reads: `readFile(customFile, 'utf8')`, `ENOENT` → `[]`, parse JSON.
  - Writes: mutate inside a promise queue (chain on a `queue` variable; each mutation starts only after the previous settles), then `mkdir(dirname(customFile), {recursive:true})`, write JSON (2-space indent) to `${customFile}.tmp`, `rename` to `customFile`. Errors from one mutation must not block the queue.
  - `addCustom` / `removeCustom` throw `HttpError` as pinned in the tests; all validation happens before entering the queue.

- [ ] **Step 4: Run `node --test test/catalog.test.js`** — pass. Commit.

---

### Task 4: HTTP API (`src/app.js`, `server.js`)

**Files:**
- Create: `src/app.js`, `server.js`, `test/api.test.js`

**Interfaces:**
- Consumes: `createResolver`, `isValidSource` (from `src/youtube.js`), `createCatalog`, `HttpError`.
- Produces:
  - `src/app.js`: `export function createApp({ resolver, catalog, publicDir })` → Express app with:
    - `GET /api/catalog` → `{ sections: await catalog.getSections(), custom: await catalog.listCustom() }`.
    - `POST /api/live` body `{source, force?}` → validate `source` with `isValidSource` (else 400 `{error:'Invalid source'}`); respond with `await resolver.resolve(source, {force: body.force === true})`.
    - `POST /api/custom` body `{name, url}` → 201 with the new record `{id, name, source}`; missing/non-object body treated as `{name: undefined, url: undefined}` so catalog validation returns its 400 message.
    - `DELETE /api/custom/:id` → 204 empty body.
    - Any other `/api/*` → 404 `{error:'Not Found'}`.
    - Static files from `publicDir` at `/`.
    - Error middleware: `HttpError` → `err.status` `{error: err.message}`; `err.type === 'entity.parse.failed'` → 400 `{error:'Invalid JSON body'}`; `err.type === 'entity.too.large'` → 413 `{error:'Request body too large'}`; otherwise log and 500 `{error:'Server error'}`.
    - JSON body limit `10kb`.
  - `server.js`: builds real catalog + resolver + app, listens on `0.0.0.0`, port `Number(process.env.PORT) || 3000`, logs `Newsroom Multiviewer running at http://localhost:<port>`.

- [ ] **Step 1: Write failing tests** in `test/api.test.js`. Helper: create temp dir with channels fixture (from Task 3) and a `public/` dir containing `index.html` with text `hello wall`; create app with a stub resolver (`resolve(source, opts)` records `calls.push({source, opts})` and returns `{status:'live', videoId:'Gd66yq0Qy8Q'}`), listen on port 0, build `base`. Tests:
  - `GET /api/catalog` → 200 JSON with `sections` in order `bd-news, intl-news, bd-more` and `custom: []`; after `POST /api/custom` with `{name:'Somoy Live', url:'https://www.youtube.com/watch?v=Gd66yq0Qy8Q'}` (201, `id` starts with `custom-`, `source` = youtubeVideo) the catalog's `custom` contains it.
  - `POST /api/live` with `{source:{type:'youtubeChannel', channelId:'UCxHoBXkY88Tb8z1Ssj6CWsQ'}}` → 200 stub result and recorded call `{source, opts:{force:false}}`; with `force:true` → `opts.force === true`; with `{source:{type:'hls'}}`, `{}`, or no body → 400 `{error:'Invalid source'}`.
  - `POST /api/custom` bad URL → 400 `{error:'Enter a YouTube video or channel link'}`; empty name → 400 `{error:'Name is required'}`; handle URL stores handle source; channel URL stores channelId source.
  - Malformed JSON body (`body: '{bad'`, content-type json) → 400 `{error:'Invalid JSON body'}`.
  - `DELETE /api/custom/<id>` → 204, gone from catalog, second delete → 404 `{error:'Link not found'}`.
  - `GET /` → 200, text contains `hello wall`; `GET /api/nope` → 404 JSON `{error:'Not Found'}`.
  - Persistence: a second app created on the same temp files lists the custom link added through the first.

- [ ] **Step 2: Run `node --test test/api.test.js`** — expect failure.

- [ ] **Step 3: Implement `src/app.js` and `server.js`.** Express 5 forwards rejected async handlers to the error middleware. Routes mounted before `express.json()`? No: `app.use(express.json({limit:'10kb'}))` first, then routes, then `/api` 404, static, error handler last. `publicDir` may be absent in `createApp` only if not serving static — always required. Use `express.static(publicDir)`.

- [ ] **Step 4: Run `node --test test/api.test.js`, then `npm test`** — pass. Commit.

---

### Task 5: Frontend state module + static shell and styles

**Files:**
- Create: `public/state.js`, `public/index.html`, `public/styles.css`, `test/state.test.js`

**Interfaces:**
- `public/state.js` exports:
  - `STORAGE_KEY = 'newsroom-multiviewer/v1'`, `MAX_SLOTS = 9`, `LAYOUTS = [1, 2, 4, 6, 9]`, `LAYOUT_GRID = {1:[1,1], 2:[2,1], 4:[2,2], 6:[3,2], 9:[3,3]}` (cols, rows).
  - `emptyState()` → `{layout:4, slots:[null×9], selected:0, expanded:null, collapsed:false, unmuted:null}`.
  - `toSnapshot(channel)` → `{channelId: channel.id, source: channel.source, name: channel.name, nameBn: channel.nameBn ?? null}`.
  - `createInitialState(catalog)` → `emptyState()` with the first four channels of the `bd-news` section snapshotted into slots 0–3.
  - `reduce(state, action)` (pure; actions `select`, `assign`, `remove`, `setLayout`, `toggleExpand`, `toggleCollapsed`, `toggleMute`, `hydrate`).
  - `loadState(raw)` → state or `null`; `serializeState(state)` → JSON string; `sourceKey(source)` (same strings as server); `sameSource(a, b)`.

- [ ] **Step 1: Write failing tests** in `test/state.test.js` importing `../public/state.js`. Fixture channels: `bd-news` = `[c1, c2, c3, c4, c5]` (ids `ch-1`…, video sources), `intl-news` = `[i1]`. Tests:
  - `createInitialState` → layout 4, slots 0–3 are snapshots of ch-1..ch-4, slots 4–8 null, selected 0, expanded null, collapsed false, unmuted null. With only 2 bd-news channels → slots 2–3 null.
  - `select` sets `selected`; `select` to a slot ≥ `layout` is ignored (same state returned).
  - `assign` puts the snapshot in the slot without mutating the old state; clears `unmuted` when it was that slot.
  - `remove` nulls the slot, clears `unmuted`/`expanded` if they pointed there.
  - `setLayout`: keeps all 9 slot assignments; `selected` clamps to `layout-1`; `expanded`/`unmuted` cleared when ≥ layout, kept when still visible; unknown layout ignored.
  - `toggleExpand` and `toggleMute` toggle on/off; `toggleCollapsed` flips; `toggleMute` on an empty or hidden slot is ignored.
  - `hydrate`: starting state has custom link `custom-1` (in catalog custom), deleted `custom-gone` (not in catalog) with `unmuted` on its slot and `expanded` on its slot, `ch-2` with stale name/source, and unknown built-in `legacy` with snapshot. After `reduce(state, {type:'hydrate', catalog})`: `custom-gone` slot → null with `unmuted`/`expanded` cleared; `custom-1`, `ch-2` snapshots refreshed from catalog (name/source); `legacy` snapshot unchanged.
  - `loadState`: `null`, `'{bad'`, `'[]'`, `'42'` → `null`; `{layout: 7, slots: [], selected: 99, expanded: 99, unmuted: 3, collapsed: 'no'}` → layout 4, 9 null slots, selected 0, expanded null, unmuted null, collapsed false; snapshot with invalid source or missing channelId → slot null; unmuted pointing at an empty slot → null; valid state round-trips `deepEqual` through `loadState(serializeState(s))`.

- [ ] **Step 2: Run `node --test test/state.test.js`** — expect failure.

- [ ] **Step 3: Implement `public/state.js`:**
  - `reduce` returns the same `state` object for ignored actions, a new object otherwise (no mutation).
  - `hydrate(catalog)`: build map from `catalog.sections[].channels` and `catalog.custom` (entries treated as `{id, name, nameBn: null, source}`). Rule: for each slot assignment, if `channelId.startsWith('custom-')` and it is not a current custom id → slot becomes null; else if the map has the id → replace snapshot with `toSnapshot(map.get(id))` (keep `channelId`); else keep snapshot. Clear `unmuted`/`expanded` if their slot became null.
  - `loadState` validation: snapshot valid only when `channelId` is a non-empty string, `name` a string, `nameBn` string or null, and `source` is a valid video/channel source shape (11-char videoId; 22-char UC channelId or handle matching `^(@|\/c\/|\/user\/)`); `sourceKey` / `sameSource` ignore extra fields.

- [ ] **Step 4: Run `node --test test/state.test.js`** — pass.

- [ ] **Step 5: Create `public/index.html` skeleton** (static, script `/app.js` as `type="module"`): `#app` containing header `#topbar` (`.brand` with `#menu-btn` button, `h1` "Newsroom Multiviewer", `#layout-pills` group, `#fullscreen-btn`), `.body` with `<aside id="sidebar">` (search `input#search-input`, `#channel-list`, Add button `#add-link-btn`, and `<dialog id="add-dialog">` holding `form#add-form` with `input#add-name` (maxlength 60, required), `input#add-url` (required, placeholder `https://www.youtube.com/@channel or https://youtu.be/…`), `p#add-error`, `#add-cancel` button), and `<main id="wall">`. Include a small inline SVG sprite or leave icons to `app.js`. All `aria-label`s present.

- [ ] **Step 6: Create `public/styles.css`** — dark theme via CSS custom properties, fills the viewport (`html, body, #app { height: 100% }`, flex column). Layout: topbar; `.body` flex row; `#sidebar` fixed width ~300px, scrollable, hidden when `#app.sidebar-collapsed`; `#wall` flex 1, CSS grid `grid-template-columns: repeat(var(--cols), minmax(0,1fr)); grid-template-rows: repeat(var(--rows), minmax(0,1fr)); gap: 4px`. Tiles: black background, rounded corners, overflow hidden, `position: relative`; `.tile.selected` accent outline; `.tile-video` fills; `.tile-video iframe` 100%/100% absolute; `.tile-overlay` gradient top bar with name and action buttons, visible on hover or `.selected`; `.tile-status` centred muted text, hidden when `[data-state="playing"]`; `#wall[data-expanded-slot] .tile` hidden except expanded tile (which spans all grid cells). Sidebar: section headers uppercase small muted, channel rows as full-width text buttons with hover, `.channel-bn` muted secondary line, `.on-wall` dot indicator, `.custom-row` flex with delete button; `.layout-pill.active` accent. Dialog styled dark (`::backdrop`). Focus outlines visible. Selected accent colour one bright token (e.g. `#38bdf8`).

- [ ] **Step 7: Run `node --test test/state.test.js`** — pass. Commit.

---

### Task 6: Player wrapper, tile controllers, app wiring

**Files:**
- Create: `public/player.js`, `public/tiles.js`, `public/app.js`

**Interfaces:**
- `public/player.js` exports `loadYouTubeApi(): Promise<YT>` and `createPlayer(hostEl, {videoId, onReady, onError, onStateChange}): {mute(), unmute(), destroy()}`.
- `public/tiles.js` exports `createTileController(tileEl, {resolve})` → `{setAssignment(assignmentOrNull), resync(), setMuted(bool), destroy()}`. `destroy()` stops all timers, destroys the player, and makes the controller inert (any in-flight resolve is ignored).
- `public/app.js`: bootstraps everything; no exports.

- [ ] **Step 1: Implement `public/player.js`:**
  - `loadYouTubeApi`: memoised promise; if `window.YT?.Player` exists resolve immediately; else inject `<script src="https://www.youtube.com/iframe_api">` once, set `window.onYouTubeIframeAPIReady`, reject on script `error`.
  - `createPlayer`: append a fresh `<div>` to `hostEl`; `new YT.Player(div, { videoId, playerVars: {autoplay:1, mute:1, controls:0, rel:0, playsinline:1, iv_load_policy:3, fs:0, disablekb:1, origin: window.location.origin}, events: { onReady, onError, onStateChange } })`. On ready: `mute()`, `playVideo()`, then call `onReady`. `onError` forwards `e.data`; `onStateChange` forwards `e.data`. `mute()`/`unmute()` guard missing player methods; `unmute()` = `unMute()` + `setVolume(100)`; `destroy()` calls `player.destroy()` in try/catch and removes the host div.

- [ ] **Step 2: Implement `public/tiles.js`** — `createTileController(tileEl, { resolve })` where `resolve(source, {force})` returns the parsed `/api/live` result or throws. Timings as constants: poll 120 000 ms, offline retry 60 000, error retry 60 000, forced retry after player problem 5 000, bad-video recheck 30 000. `tileEl.querySelector('.tile-video')` is the player host; `.tile-status` shows status text and `data-state`.
  - `setAssignment(a)`: if `a` equals the current assignment (compare `channelId` + `sourceKey(source)`) → no-op. Otherwise stop player + all timers, bump a run counter, store `a`. If `null` → status `placeholder` text `Select a channel`. Else reset state (`badIds = new Set()`, `currentVideoId = null`, `unmutedWanted = current muted flag`), start interval poll (`resolveFlow({force:false})` every poll ms), and call `resolveFlow({force:false})` now.
  - `resolveFlow({force})`: capture run counter; `await resolve(assignment.source, {force})`; if run changed or assignment cleared → ignore. On throw treat as `{status:'error'}`.
    - `live`: if `badIds.has(videoId)` → status `error` "Stream problem — retrying", schedule `resolveFlow({force:true})` in 30 000 ms. Else if a player for this exact videoId exists (ready or loading) → nothing. Else destroy any old player, clear status text → `data-state="loading"` text "Connecting…", `await loadYouTubeApi()`, guard run again, `createPlayer(host, {videoId, onReady, onError, onStateChange})`; on `PLAYING` or `BUFFERING` state → status `playing` (empty text); on `ENDED` → mark bad + destroy player + schedule force re-resolve in 5 000; on error code 101/150 → destroy player, status `unavailable` "This stream can't be embedded", clear interval (stop retries); any other error code → mark current videoId bad, destroy player, status `error` "Stream problem — retrying", schedule force re-resolve in 5 000. If API load fails → status `error` "Couldn't load this stream — retrying" + retry in 60 000.
    - `offline`: destroy player, `currentVideoId = null`, status `offline` "Channel is offline — retrying", schedule retry (non-forced) in 60 000.
    - `error`: if a player is mounted keep it; else status `error` "Couldn't load this stream — retrying" and schedule retry in 60 000. When a player is mounted and a forced re-resolve is already scheduled, do not schedule duplicates (keep at most one pending retry timer).
  - `setMuted(muted)`: remember; apply to mounted player (`mute()`/`unmute()`), and on player ready apply the remembered value (players are created muted for autoplay, unmuted only if `unmutedWanted`).
  - `resync()`: restart the current assignment from scratch (destroy player, clear timers, reset badIds, then `resolveFlow({force:true})`), keeping the assignment.
  - `destroy()`: bump the run counter, clear every timer and interval, destroy the player, drop the assignment; the controller does nothing afterwards (used when a layout switch removes the tile).
  - Timers are cleared whenever the player is destroyed / assignment reset.

- [ ] **Step 3: Implement `public/app.js`:**
  - State: `state` from `loadState(localStorage.getItem(STORAGE_KEY))` (if `null` → `emptyState()` and `firstRunPending = true`), `catalog = null`, `query = ''`, `controllers = Map<slot, controller>`.
  - API helpers using `fetch`: `GET /api/catalog`; `POST /api/live` with `{source, force}`; `POST /api/custom` `{name, url}`; `DELETE /api/custom/:id`. Throw `Error(body.error)` on non-OK.
  - `dispatch(action)`: `state = reduce(state, action)`; persist with `serializeState`; `renderAll()`.
  - `refreshCatalog()`: try `catalog = await api.catalog()`; if `firstRunPending` → `state = createInitialState(catalog); firstRunPending = false; persist()`; else `state = reduce(state, {type:'hydrate', catalog})`, persist if changed; `renderAll()`. On failure keep current UI. Call on boot, every 30 000 ms, and on `window` `focus`.
  - `renderAll()` → `renderAppClasses()` (`sidebar-collapsed` class on `#app`), `renderPills()` (buttons `1`, `2`, `2×2`, `3×2`, `3×3` with `data-layout` = 1/2/4/6/9, `aria-pressed`, `.active`; built once on boot), `renderSidebar()`, `renderWall()`.
  - `renderWall()`: visible = `state.layout`; for each slot 0..visible-1 create missing tile DOM and controller via `createTileController(tileEl, { resolve: (source, opts) => api.live(source, opts) })`: `<div class="tile" data-slot>`, `.tile-video`, `.tile-status[data-state=placeholder]` ("Select a channel"), `.tile-overlay` (`.tile-name`, `.tile-actions` with buttons `data-action="listen"|"expand"|"remove"`, `aria-label`/`title` "Listen"/"Mute", "Expand"/"Collapse", "Remove"). For slots ≥ visible remove the tile element and call `controller.destroy()` before dropping it from the map (this is what stops hidden tiles from playing audio or polling). For each visible slot: toggle `.selected`; set wall `data-expanded-slot` to the expanded slot (or remove the attribute); set `--cols`/`--rows` from `LAYOUT_GRID[state.layout]`; overlay name via `textContent` (name; hide overlay when no assignment); listen button reflects `state.unmuted === slot` (`aria-pressed`, label "Mute"/"Listen"); call `controller.setAssignment(state.slots[slot])` then `controller.setMuted(state.unmuted !== slot)`.
  - `renderSidebar()`: build with `document.createElement` + `textContent` only. Sections from `catalog.sections` (if `catalog` null → show "Loading channels…" in `#channel-list`), then "Custom" section with the "＋ Add link" button (`#add-link-btn`) first, then custom rows. Filter by `query` case-insensitively against `name` and `nameBn`; hide sections with no matches (keep the Custom header + Add button visible). Channel row `<button class="channel" data-channel-id>` with name span, optional `.channel-bn` span (when `nameBn`), and `.on-wall` dot if the channel id is in any **visible** slot (title "On wall"). Custom rows wrapped in `.custom-row` with channel button + delete button (`data-action="delete-custom"`, `data-id`).
  - `assignChannel(channelId)`: look up the channel in the current catalog (sections + custom) by id; if missing return. If the selected slot already holds the same channel id and same source → `controllers.get(selected)?.resync()`; else `dispatch({type:'assign', slot: state.selected, channel})`.
  - Events: wall `click` → if a `[data-action]` button: `listen` → toggleMute(slot), `expand` → toggleExpand(slot), `remove` → remove(slot); else if `.tile`: `dispatch({type:'select', slot})`. Wall `dblclick` on `.tile` → toggleExpand(slot). `keydown` Escape → collapse when expanded. `#channel-list` click → `.channel` → assignChannel(dataset.channelId); `[data-action="delete-custom"]` → `confirm('Remove "<name>" from custom links?')` then delete + `refreshCatalog()`. `#layout-pills` click → `[data-layout]` → setLayout(Number). `#menu-btn` → toggleCollapsed. `#fullscreen-btn` → toggle `document.documentElement.requestFullscreen()` / `document.exitFullscreen()`, keep `aria-pressed` in sync with `fullscreenchange`. `#search-input` `input` → `query = value.trim().toLowerCase(); renderSidebar()`. `#add-link-btn` → `dialog.showModal()` with form reset; `#add-cancel` → `dialog.close()`; `#add-form` `submit` → preventDefault, disable submit, call `api.addCustom(name, url)`; on success close + `refreshCatalog()`; on failure show `err.message` in `#add-error`; re-enable submit.
  - Remove/replace rules: when a tile's channel changes, `controller.setAssignment` handles teardown; audio is already cleared by the reducer.
  - Boot at end of module.

- [ ] **Step 4: Syntax check and smoke**: `node --check public/player.js`, `node --check public/tiles.js`, `node --check public/app.js`; start the server in the background and fetch `/`, `/app.js`, `/state.js`, `/tiles.js`, `/player.js`, `/styles.css` → all 200. Stop the server. Commit.

---

### Task 7: Channel catalog data, verify script, README, Windows launcher

**Files:**
- Create: `data/channels.json`, `scripts/verify-catalog.js`, `test/channels-data.test.js`, `README.md`, `start-multiviewer.bat`

**Interfaces:**
- `data/channels.json`: JSON array of `{id, name, nameBn, section, source}` with `section` ∈ `bd-news | intl-news | bd-more`; ids unique slugs; sources valid per `isValidSource`.

- [ ] **Step 1: Build the catalog.** For each candidate, find the broadcaster's **official** YouTube channel (match the brand exactly; confirm via the channel's own links/description or the broadcaster's official site/Wikipedia when ambiguous — never a re-upload/fan channel), then confirm `resolve` returns live for its channel URL using the real resolver. Put news/current-affairs channels under `bd-news`, other Bangladeshi channels under `bd-more`, international news channels under `intl-news`.
  - Start list for **bd-news** (candidates already found live on 2026-12-31; verify official before keeping): Somoy TV `UCxHoBXkY88Tb8z1Ssj6CWsQ`, Jamuna TV `UCN6sm8iHiPd0cnoUardDAnw`, Channel 24 `UCHLqIOMPk20w-6cFgkA90jw`, NEWS24 LIVE `UCb2O5Uo4a26CdTE7_2QA-jA`, DBC News `UCUvXoiDEKI8VZJrr58g4VAw`, ATN News `UC9Rgo0CrNyd7OWliLekqqGA`, Ekattor TV `UCtqvtAVmad5zywaziN6CbfA`, Independent TV `UCATUkaOHwO9EP_W87zCiPbA`, Star News `UC2HXZuHFLddZib4gDl1m6cA`, Channel i Live `UCA9CI-VL_LzlIROr2_n4iqA`, Desh TV `UCqyt55f3byoK8rjgO0LBe4Q`, NTV Live `UC0V3IJCnr6ZNjB9t_GLhFFA`, RTV `UCR0hSGudjeZfnGL3uodU9Sw`, plus research more: Maasranga TV, Bangla Vision, Gazi TV, BTV, ATN Bangla News, Boishakhi TV, Mohona TV, My TV, Bijoy TV, SA TV, Asian TV, Global TV, Channel 9, Ekushey TV, Channel One, Nagorik TV, Sangsad TV, and any other Bangladeshi news channel with an official 24/7 YouTube live stream.
  - Start list for **intl-news** (verify each official handle is live and embeddable): Al Jazeera English, Sky News, DW News, France 24 English, CNN, BBC News, Reuters, Bloomberg Television, CNBC, WION, India Today, NDTV 24x7, Aaj Tak, DD News, Geo News, ARY News, TRT World, CNA, ABC News, NBC News NOW, Euronews, Al Jazeera Arabic, Sky News Australia, LiveNOW from FOX, CGTN, CNN-News18, Republic Bangla, and any other major international news channel live on YouTube.
  - **bd-more**: Bangladeshi entertainment/sports channels with official 24/7 live streams (T Sports, Deepto TV, Nagorik TV, Channel 9, Duronto TV, Boishakhi TV, Mohona TV, Desh TV, ATN Bangla, GTV, Maasranga, Channel i, NTV, RTV, Ananda TV, Ekushey TV, Sangsad TV, etc. — whichever are live and not already used as news).
  - Record English `name`, `nameBn` (Bangla name), slug `id` (e.g. `somoy-tv`), section. Omit channels that are not live or block embedding at build time. Aim for comprehensive coverage; quality over padding — no duplicates.

- [ ] **Step 2: Create `test/channels-data.test.js`**: load `data/channels.json`; assert it is a non-empty array; every entry has non-empty string `id`, `name`, valid `section`, unique `id`; `isValidSource(entry.source)`; at least 10 entries in `bd-news` and at least 10 in `intl-news`; every `bd-news`/`intl-news` entry has a non-empty `nameBn` except international channels where `nameBn` may be `null`. Run `node --test test/channels-data.test.js` → passes.

- [ ] **Step 3: Create `scripts/verify-catalog.js`**: import `createResolver` and `createCatalog`; load `data/channels.json`; resolve every channel with the real resolver (concurrency 4); print one line per channel `OK   <name> (<section>) <videoId>` or `FAIL <name> (<section>) <status> <message>`, then a summary; exit code 1 if any failed. Run `npm run verify-catalog` → all OK (re-research/replace any failures, or drop them from the catalog).

- [ ] **Step 4: Create `README.md`** covering: what it is; requirements (Node 20+, Chrome/Edge, internet); quick start (`npm install`, `npm start`), Windows one-click `start-multiviewer.bat`; opening from other desks `http://<this-pc-ip>:3000` (how to find the IP with `ipconfig`); how to use (pick tile → click channel, layouts, Listen, Expand, fullscreen, search, Add link, custom links shared); how to add/edit a built-in channel in `data/channels.json` (fields, finding a channel ID: channel page → About → Share channel → Copy channel ID; how to use `verify-catalog`); troubleshooting (offline/embedding disabled, ads, heavy 9×3 grid, Windows firewall prompt must be allowed for other desks, the lookup relies on YouTube's public live page so a failure is transient — re-sync by clicking the channel again); limits (no HLS/cable feeds, LAN only, no login). Create `start-multiviewer.bat`:
  ```bat
  @echo off
  cd /d "%~dp0"
  if not exist node_modules call npm install
  start "" cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:3000"
  node server.js
  ```

- [ ] **Step 5: Run `npm test`** — all pass. Commit.

---

### Task 8: End-to-end browser verification and fixes

**Files:**
- Modify: whichever files the verification finds broken.

- [ ] **Step 1: Start the app** (`npm start` in the background) and confirm `GET http://localhost:3000/api/catalog` returns the catalog with the three sections in order and the first four `bd-news` channels are the expected top news channels.

- [ ] **Step 2: Drive the UI in the browser tool** (load the `browser` skill first): open `http://localhost:3000` and check, with screenshots:
  1. First run shows 2×2 with the first four BD news channels selected tile 0; players load live pictures within a few seconds (no "Connecting…" stuck, no "Unavailable" on the defaults). If the browser environment cannot reach YouTube or cannot play video, report that clearly to the user and ask them to confirm playback on their machine instead of claiming it works.
  2. Click another tile, click a sidebar channel → it replaces that tile; search filters by English and Bangla; layout pills switch 1 / 2 / 2×2 / 3×2 / 3×3 and back keeping channels; Listen unmutes exactly one tile and mutes the previous; Expand fills the wall and Esc restores; sidebar collapse works; fullscreen button toggles.
  3. Review Focus #1: add a custom link named `<img src=x onerror=alert(1)>` pointing at a live video/channel URL → sidebar shows the literal text, no alert, no layout break; delete it (confirm) → gone. Add a real custom channel link (e.g. a live channel handle) → it plays.
  4. Offline behaviour (Review Focus #4): add a custom link to a channel that is not live (e.g. `https://www.youtube.com/@MrBeast`) → tile shows "Channel is offline — retrying", no endless spinner or stack trace.
  5. Persistence and sharing (Review Focus #5): reload → wall, layout, audio choice and selection restored. In a second browser context, the custom link appears without reload within ~30 s; if a tile there is playing that custom link and it is deleted in the first context, the tile clears itself and a reload does not bring it back.
- [ ] **Step 3: Fix any defects found** with a failing test first where the defect lives in testable code (resolver, catalog, API, state), then re-run the browser check. Commit fixes.

- [ ] **Step 4: Final check**: `npm test` all pass, `npm run verify-catalog` all OK. Commit. Report results honestly, including anything not verified.
