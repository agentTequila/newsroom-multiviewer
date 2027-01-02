import test from 'node:test';
import assert from 'node:assert/strict';
import { createResolver, RESOLVER_DEFAULTS } from '../public/lib/resolver.js';

const LIVE = (id = 'Gd66yq0Qy8Q', uc = 'UCxHoBXkY88Tb8z1Ssj6CWsQ') =>
  `<link rel="canonical" href="https://www.youtube.com/watch?v=${id}">` +
  `<meta property="og:url" content="https://www.youtube.com/watch?v=${id}">` +
  `{"channelId":"${uc}","isLive":true}`;
const OFFLINE = (uc = 'UCX6OQ3DkcsbYNE6H8uQQuVA') =>
  `<link rel="canonical" href="https://www.youtube.com/channel/${uc}">` +
  `<meta property="og:url" content="https://www.youtube.com/channel/${uc}">` +
  `"externalId":"${uc}","channelMetadataRenderer":{}`;
const ok = (html) => ({ ok: true, status: 200, text: async () => html });
const json = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});
const API_LIVE = (id = 'Gd66yq0Qy8Q') => json({
  endpoint: {
    commandMetadata: { webCommandMetadata: { url: `/watch?v=${id}` } },
    watchEndpoint: { videoId: id },
  },
});
const API_OFFLINE = (uc = 'UCX6OQ3DkcsbYNE6H8uQQuVA') => json({
  endpoint: {
    commandMetadata: { webCommandMetadata: { url: `/channel/${uc}/live` } },
    browseEndpoint: { browseId: uc, params: 'EgRsaXZl' },
  },
});
const API_MISS = () => json({ endpoint: {} });
const PLAYER_LIVE = (id = 'Gd66yq0Qy8Q') => json({
  playabilityStatus: { status: 'UNPLAYABLE', reason: 'The page needs to be reloaded.' },
  videoDetails: { videoId: id, isLive: true, isLiveContent: true },
});
const PLAYER_OFFLINE = (id = 'Gd66yq0Qy8Q') => json({
  playabilityStatus: { status: 'OK' },
  videoDetails: { videoId: id, isLive: false, isUpcoming: true },
});
const PLAYER_UNKNOWN = (id = 'Gd66yq0Qy8Q') => json({
  playabilityStatus: { status: 'LOGIN_REQUIRED' },
  videoDetails: { videoId: id },
});
const fail = () => Promise.reject(new Error('network'));
const bodyOf = (call) => JSON.parse(call.init.body);

const CH = { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' };
const KEY = 'channel:UCxHoBXkY88Tb8z1Ssj6CWsQ';

function memoryCache({ clone = true } = {}) {
  const map = new Map();
  const gets = [];
  const sets = [];
  return {
    map,
    gets,
    sets,
    async get(key) {
      gets.push(key);
      if (!map.has(key)) return null;
      const value = map.get(key);
      return clone ? structuredClone(value) : value;
    },
    async set(key, entry, ttlSeconds) {
      sets.push({ key, entry: structuredClone(entry), ttlSeconds });
      map.set(key, clone ? structuredClone(entry) : entry);
    },
  };
}

function harness(responses, opts = {}) {
  let t = opts.start ?? 1_000_000;
  const calls = [];
  const queue = [...responses];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, at: t });
    const next = queue.shift();
    if (!next) throw new Error('no more responses');
    return typeof next === 'function' ? next() : next;
  };
  const cache = opts.cache || memoryCache({ clone: true });
  const resolver = createResolver({
    fetchImpl,
    now: () => t,
    cache,
    verifyInnertubeLive: opts.verifyLive === true,
    ...(opts.resolverOptions || {}),
  });
  return { resolver, calls, cache, advance: (ms) => { t += ms; }, now: () => t };
}

test('defaults match the documented TTLs and limits', () => {
  assert.deepEqual(RESOLVER_DEFAULTS, {
    ttl: { live: 180_000, offline: 60_000, error: 20_000 },
    staleMs: 30 * 60_000,
    forceCooldownMs: 30_000,
    fetchTimeoutMs: 10_000,
  });
});

test('video sources resolve without a lookup', async () => {
  const h = harness([]);
  assert.deepEqual(await h.resolver.resolve({ type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' }),
    { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 0);
  assert.equal(h.cache.gets.length, 0);
  assert.equal(h.cache.sets.length, 0);
});

test('innertube resolves a channel to its current live video without scraping the page', async () => {
  const h = harness([API_LIVE()]);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 1);
  const call = h.calls[0];
  assert.match(call.url, /^https:\/\/www\.youtube\.com\/youtubei\/v1\/navigation\/resolve_url\?key=/);
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers['content-type'], 'application/json');
  assert.match(call.init.headers['user-agent'], /Mozilla/);
  assert.equal(call.init.headers['accept-language'], 'en-US,en;q=0.9');
  assert.ok(call.init.signal instanceof AbortSignal);
  const body = bodyOf(call);
  assert.equal(body.url, 'https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ/live');
  assert.equal(body.context.client.clientName, 'WEB');
  assert.equal(body.context.client.hl, 'en');
  assert.equal(body.context.client.gl, 'BD');
});

test('innertube resolves an offline channel via its browse endpoint', async () => {
  const h = harness([API_OFFLINE()]);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'offline' });
  assert.equal(h.calls.length, 1);
  assert.match(h.calls[0].url, /\/youtubei\/v1\/navigation\/resolve_url\?key=/);
});

test('verifies an innertube watch result with the player live flag', async () => {
  const h = harness([API_LIVE(), PLAYER_LIVE()], { verifyLive: true });
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 2);
  assert.match(h.calls[1].url, /\/youtubei\/v1\/player\?key=/);
  assert.equal(bodyOf(h.calls[1]).videoId, 'Gd66yq0Qy8Q');
});

test('an upcoming innertube watch result is offline after player verification', async () => {
  const h = harness([API_LIVE(), PLAYER_OFFLINE()], { verifyLive: true });
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'offline' });
  assert.equal(h.calls.length, 2);
});

test('an uncertain player response falls back to the channel HTML page', async () => {
  const h = harness([API_LIVE(), PLAYER_UNKNOWN(), ok(LIVE())], { verifyLive: true });
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 3);
});

test('a failed player verification falls back to the channel HTML page', async () => {
  const h = harness([API_LIVE(), fail, ok(LIVE())], { verifyLive: true });
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 3);
});

test('an inconclusive player result still fails open to the route video after HTML is unknown', async () => {
  const consent = () => ok('<html><body>Before you continue to YouTube</body></html>');
  const h = harness([API_LIVE(), PLAYER_UNKNOWN(), consent], { verifyLive: true });
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 3);
});

test('a player/HTML failure still fails open to the route-resolved video id', async () => {
  const h = harness([API_LIVE(), fail, fail], { verifyLive: true });
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 3);
});

test('production default verifies a route live result with a player request', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.includes('/navigation/resolve_url')) return API_LIVE();
    if (url.includes('/youtubei/v1/player')) return PLAYER_LIVE();
    return ok(LIVE());
  };
  const resolver = createResolver({ fetchImpl, now: () => 1_000_000, cache: memoryCache() });
  assert.deepEqual(await resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /\/navigation\/resolve_url\?key=/);
  assert.match(calls[1].url, /\/youtubei\/v1\/player\?key=/);
});

test('production default does not call player for a browse-only offline route', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return API_OFFLINE();
  };
  const resolver = createResolver({ fetchImpl, now: () => 1_000_000, cache: memoryCache() });
  assert.deepEqual(await resolver.resolve(CH), { status: 'offline' });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/navigation\/resolve_url\?key=/);
});

test('falls back to the channel HTML page when the innertube endpoint fails', async () => {
  const h = harness([fail, ok(LIVE())]);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 2);
  const call = h.calls[1];
  assert.equal(call.url, 'https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ/live?hl=en&gl=BD');
  assert.match(call.init.headers['user-agent'], /Mozilla/);
  assert.equal(call.init.headers['accept-language'], 'en-US,en;q=0.9');
  assert.equal(call.init.redirect, 'follow');
  assert.ok(call.init.signal instanceof AbortSignal);
});

test('falls back to the channel HTML page when innertube cannot identify the destination', async () => {
  for (const apiResponse of [API_MISS(), json('not json'), API_LIVE('bad')]) {
    const h = harness([apiResponse, ok(LIVE())]);
    assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
    assert.equal(h.calls.length, 2);
  }
});

test('falls back to the HTML page offline state when innertube is unavailable', async () => {
  const h = harness([fail, ok(OFFLINE())]);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'offline' });
  assert.equal(h.calls.length, 2);
});

test('caches a live result for 180 seconds', async () => {
  const h = harness([API_LIVE('Gd66yq0Qy8Q'), API_LIVE('NEWVID00001')]);
  await h.resolver.resolve(CH);
  assert.equal(h.cache.sets.length, 1);
  assert.equal(h.cache.sets[0].key, KEY);
  assert.equal(h.cache.sets[0].ttlSeconds, 1800);
  assert.equal(h.cache.sets[0].entry.lastSuccess.videoId, 'Gd66yq0Qy8Q');
  h.advance(179_999);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 1);
  h.advance(1);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'NEWVID00001' });
  assert.equal(h.calls.length, 2);
});

test('caches an offline result for 60 seconds and keeps lastSuccess intact', async () => {
  const h = harness([API_LIVE('Gd66yq0Qy8Q'), API_OFFLINE(), API_OFFLINE()]);
  await h.resolver.resolve(CH);
  h.advance(180_000);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'offline' });
  assert.equal(h.calls.length, 2);
  assert.equal(h.cache.map.get(KEY).lastSuccess.videoId, 'Gd66yq0Qy8Q');
  h.advance(59_999);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'offline' });
  assert.equal(h.calls.length, 2);
  h.advance(1);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'offline' });
  assert.equal(h.calls.length, 3);
});

test('lookup failures become cached errors', async () => {
  const failures = [
    () => Promise.reject(new Error('network')),
    () => ({ ok: false, status: 429, text: async () => 'slow down' }),
  ];
  for (const bad of failures) {
    const h = harness([bad, bad, bad, bad]);
    const expected = { status: 'error', message: 'YouTube lookup failed' };
    assert.deepEqual(await h.resolver.resolve(CH), expected);
    assert.equal(h.calls.length, 2); // innertube + HTML fallback both failed
    h.advance(19_999);
    assert.deepEqual(await h.resolver.resolve(CH), expected);
    assert.equal(h.calls.length, 2);
    h.advance(1);
    assert.deepEqual(await h.resolver.resolve(CH), expected);
    assert.equal(h.calls.length, 4);
  }
});

test('unknown innertube response + consent HTML page caches error if still unresolved', async () => {
  const consent = () => ok('<html><body>Before you continue to YouTube</body></html>');
  const h = harness([API_MISS(), consent, API_MISS(), consent]);
  const expected = { status: 'error', message: 'YouTube lookup failed' };
  assert.deepEqual(await h.resolver.resolve(CH), expected);
  // innertube resolve_url + HTML fallback = 2 calls
  assert.equal(h.calls.length, 2);
  h.advance(19_999);
  assert.deepEqual(await h.resolver.resolve(CH), expected);
  assert.equal(h.calls.length, 2);
  h.advance(1);
  assert.deepEqual(await h.resolver.resolve(CH), expected);
  assert.equal(h.calls.length, 4);
});

test('serves the last good video for a while when a refresh fails', async () => {
  const h = harness([API_LIVE('Gd66yq0Qy8Q'), fail, fail, API_LIVE('NEWVID00001')]);
  await h.resolver.resolve(CH);
  h.advance(180_000);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q', stale: true });
  h.advance(19_999);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q', stale: true });
  assert.equal(h.calls.length, 3);
  assert.equal(h.cache.map.get(KEY).lastSuccess.videoId, 'Gd66yq0Qy8Q');
  h.advance(1);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'NEWVID00001' });
  assert.equal(h.calls.length, 4);
});

test('an error during a failed first lookup has no stale fallback', async () => {
  const h = harness([fail, fail]);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'error', message: 'YouTube lookup failed' });
  assert.equal(h.cache.map.get(KEY).lastSuccess, null);
});

test('stops serving stale results after 30 minutes', async () => {
  const h = harness([API_LIVE(), fail, fail]);
  await h.resolver.resolve(CH);
  h.advance(1_800_001);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'error', message: 'YouTube lookup failed' });
});

test('force bypasses the cache at most once per 30 seconds', async () => {
  const h = harness([API_LIVE(), API_LIVE(), API_LIVE()]);
  await h.resolver.resolve(CH);
  h.advance(10_000);
  await h.resolver.resolve(CH, { force: true });
  assert.equal(h.calls.length, 2);
  h.advance(10_000);
  await h.resolver.resolve(CH, { force: true });
  assert.equal(h.calls.length, 2);
  h.advance(21_000);
  await h.resolver.resolve(CH, { force: true });
  assert.equal(h.calls.length, 3);
});

test('a forced lookup persists lastForcedAt into a shared async cache', async () => {
  const cache = memoryCache({ clone: true });
  const responses = [API_LIVE('first000001'), API_LIVE('second00001'), API_LIVE('third000001')];
  let t = 1_000_000;
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, at: t });
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    return typeof next === 'function' ? next() : next;
  };

  const r1 = createResolver({ fetchImpl, now: () => t, cache, verifyInnertubeLive: false });
  assert.deepEqual(await r1.resolve(CH), { status: 'live', videoId: 'first000001' });
  assert.equal(calls.length, 1);

  t += 10_000;
  const forcedAt = t;
  assert.deepEqual(await r1.resolve(CH, { force: true }), { status: 'live', videoId: 'second00001' });
  assert.equal(calls.length, 2);
  const cached = cache.map.get(KEY);
  assert.equal(cached.lastForcedAt, forcedAt);
  assert.equal(cached.lastSuccess.at, forcedAt);
  assert.equal(cache.sets.at(-1).entry.lastForcedAt, forcedAt);

  // Another resolver sharing the cache honours the recorded cooldown.
  t += 10_000;
  const r2 = createResolver({ fetchImpl, now: () => t, cache, verifyInnertubeLive: false });
  assert.deepEqual(await r2.resolve(CH, { force: true }), { status: 'live', videoId: 'second00001' });
  assert.equal(calls.length, 2);

  // After 30 s since the forced lookup, force refreshes again.
  t += 20_001;
  assert.deepEqual(await r2.resolve(CH, { force: true }), { status: 'live', videoId: 'third000001' });
  assert.equal(calls.length, 3);
});

test('a forced lookup that fails still records the cooldown and keeps lastSuccess', async () => {
  const cache = memoryCache({ clone: true });
  let t = 1_000_000;
  let fetches = 0;
  const responses = [API_LIVE('first000001'), fail, fail, API_LIVE('second00001')];
  const fetchImpl = async () => {
    fetches++;
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    return typeof next === 'function' ? next() : next;
  };
  const r = createResolver({ fetchImpl, now: () => t, cache, verifyInnertubeLive: false });
  await r.resolve(CH);
  t += 10_000;
  const forcedAt = t;
  assert.deepEqual(await r.resolve(CH, { force: true }),
    { status: 'live', videoId: 'first000001', stale: true });
  const entry = cache.map.get(KEY);
  assert.equal(entry.lastForcedAt, forcedAt);
  assert.equal(entry.lastSuccess.at, 1_000_000);
  assert.deepEqual(entry.result, { status: 'live', videoId: 'first000001', stale: true });

  t += 10_000;
  assert.deepEqual(await r.resolve(CH, { force: true }),
    { status: 'live', videoId: 'first000001', stale: true });
  assert.equal(fetches, 3);

  t += 10_001;
  assert.deepEqual(await r.resolve(CH, { force: true }), { status: 'live', videoId: 'second00001' });
  assert.equal(fetches, 4);
});

test('an expired entry refreshes even without force', async () => {
  const h = harness([API_LIVE('Gd66yq0Qy8Q'), API_LIVE('NEWVID00001')]);
  await h.resolver.resolve(CH);
  h.advance(179_999);
  assert.equal((await h.resolver.resolve(CH)).videoId, 'Gd66yq0Qy8Q');
  assert.equal(h.calls.length, 1);
  h.advance(1);
  assert.equal((await h.resolver.resolve(CH)).videoId, 'NEWVID00001');
  assert.equal(h.calls.length, 2);
});

test('an expired entry refreshes normally when force is requested and records lastForcedAt', async () => {
  const h = harness([API_LIVE('Gd66yq0Qy8Q'), API_LIVE('NEWVID00001')]);
  await h.resolver.resolve(CH);
  h.advance(180_000);
  const forcedAt = h.now();
  assert.equal((await h.resolver.resolve(CH, { force: true })).videoId, 'NEWVID00001');
  assert.equal(h.calls.length, 2);
  assert.equal(h.cache.map.get(KEY).lastForcedAt, forcedAt);
});

test('concurrent lookups share one fetch', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let fetches = 0;
  const fetchImpl = async () => { fetches++; await gate; return API_LIVE(); };
  const r = createResolver({ fetchImpl, now: () => 1_000_000, cache: memoryCache(), verifyInnertubeLive: false });
  const p1 = r.resolve(CH);
  const p2 = r.resolve(CH);
  release();
  const [a, b] = await Promise.all([p1, p2]);
  assert.deepEqual(a, { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.deepEqual(b, a);
  assert.equal(fetches, 1);
});

test('concurrent lookups share one fetch even when cache reads are pending', async () => {
  let releaseGet;
  const getGate = new Promise((resolve) => { releaseGet = resolve; });
  let cacheReads = 0;
  const cache = {
    async get() { cacheReads++; await getGate; return null; },
    async set() {},
  };
  let releaseFetch;
  const fetchGate = new Promise((resolve) => { releaseFetch = resolve; });
  let fetches = 0;
  const fetchImpl = async () => { fetches++; await fetchGate; return API_LIVE(); };
  const r = createResolver({ fetchImpl, now: () => 1_000_000, cache, verifyInnertubeLive: false });
  const p1 = r.resolve(CH);
  const p2 = r.resolve(CH);
  const p3 = r.resolve(CH, { force: true });
  releaseGet();
  releaseFetch();
  const [a, b, c] = await Promise.all([p1, p2, p3]);
  assert.deepEqual(a, { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);
  assert.equal(cacheReads, 1);
  assert.equal(fetches, 1);
});

test('handle sources resolve via the innertube endpoint using their handle path', async () => {
  const handle = { type: 'youtubeChannel', handle: '@somoytv' };
  const h = harness([API_LIVE(), API_LIVE()]);
  assert.deepEqual(await h.resolver.resolve(handle), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(bodyOf(h.calls[0]).url, 'https://www.youtube.com/@somoytv/live');
  h.advance(180_000);
  await h.resolver.resolve(handle);
  assert.equal(bodyOf(h.calls[1]).url, 'https://www.youtube.com/@somoytv/live');
});

test('an offline handle response maps the handle to its channel id for later lookups', async () => {
  const handle = { type: 'youtubeChannel', handle: '@notlive' };
  const h = harness([API_OFFLINE('UCX6OQ3DkcsbYNE6H8uQQuVA'), API_OFFLINE('UCX6OQ3DkcsbYNE6H8uQQuVA')]);
  assert.deepEqual(await h.resolver.resolve(handle), { status: 'offline' });
  assert.equal(bodyOf(h.calls[0]).url, 'https://www.youtube.com/@notlive/live');
  h.advance(60_000);
  await h.resolver.resolve(handle);
  assert.equal(bodyOf(h.calls[1]).url, 'https://www.youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA/live');
});

test('HTML fallback also maps a handle page channel id for later lookups', async () => {
  const handle = { type: 'youtubeChannel', handle: '@somoytv' };
  const h = harness([API_MISS(), ok(LIVE()), API_LIVE()]);
  assert.deepEqual(await h.resolver.resolve(handle), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls[1].url, 'https://www.youtube.com/@somoytv/live?hl=en&gl=BD');
  h.advance(180_000);
  await h.resolver.resolve(handle);
  assert.equal(bodyOf(h.calls[2]).url, 'https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ/live');
});

test('c and user handle paths are requested at their path', async () => {
  const h = harness([API_LIVE(), API_LIVE()]);
  await h.resolver.resolve({ type: 'youtubeChannel', handle: '/c/SomeName' });
  await h.resolver.resolve({ type: 'youtubeChannel', handle: '/user/OtherName' });
  assert.equal(bodyOf(h.calls[0]).url, 'https://www.youtube.com/c/SomeName/live');
  assert.equal(bodyOf(h.calls[1]).url, 'https://www.youtube.com/user/OtherName/live');
});

test('cache read and write failures do not break resolution', async () => {
  let fetches = 0;
  const fetchImpl = async () => { fetches++; return API_LIVE(); };
  const brokenGet = {
    async get() { throw new Error('cache read down'); },
    async set() { throw new Error('cache write down'); },
  };
  const r1 = createResolver({ fetchImpl, now: () => 1_000_000, cache: brokenGet, verifyInnertubeLive: false });
  assert.deepEqual(await r1.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(fetches, 1);

  const brokenSet = {
    async get() { return null; },
    async set() { throw new Error('cache write down'); },
  };
  const r2 = createResolver({ fetchImpl, now: () => 1_000_000, cache: brokenSet, verifyInnertubeLive: false });
  assert.deepEqual(await r2.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(fetches, 2);
});

test('a corrupt cache entry is treated as a miss', async () => {
  const cache = memoryCache();
  cache.map.set(KEY, { nonsense: true });
  const h = harness([API_LIVE()], { cache });
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 1);
});

test('ttl options override the defaults', async () => {
  const h = harness([API_LIVE('Gd66yq0Qy8Q'), API_LIVE('NEWVID00001')], {
    resolverOptions: { ttl: { live: 1_000 } },
  });
  await h.resolver.resolve(CH);
  h.advance(999);
  assert.equal((await h.resolver.resolve(CH)).videoId, 'Gd66yq0Qy8Q');
  assert.equal(h.calls.length, 1);
  h.advance(1);
  assert.equal((await h.resolver.resolve(CH)).videoId, 'NEWVID00001');
  assert.equal(h.calls.length, 2);
});

test('uses an in-memory async cache by default', async () => {
  let fetches = 0;
  const fetchImpl = async () => { fetches++; return API_LIVE(); };
  let t = 1_000_000;
  const r = createResolver({ fetchImpl, now: () => t, verifyInnertubeLive: false });
  await r.resolve(CH);
  t += 100_000;
  await r.resolve(CH);
  assert.equal(fetches, 1);
});
