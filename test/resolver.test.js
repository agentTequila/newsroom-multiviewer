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
const fail = () => Promise.reject(new Error('network'));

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
  const resolver = createResolver({ fetchImpl, now: () => t, cache, ...(opts.resolverOptions || {}) });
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

test('resolves a channel to its current live video', async () => {
  const h = harness([ok(LIVE())]);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, 'https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ/live?hl=en&gl=BD');
  assert.match(h.calls[0].init.headers['user-agent'], /Mozilla/);
  assert.equal(h.calls[0].init.headers['accept-language'], 'en-US,en;q=0.9');
  assert.equal(h.calls[0].init.redirect, 'follow');
  assert.ok(h.calls[0].init.signal instanceof AbortSignal);
});

test('caches a live result for 180 seconds', async () => {
  const h = harness([ok(LIVE('Gd66yq0Qy8Q')), ok(LIVE('NEWVID00001'))]);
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
  const h = harness([ok(LIVE('Gd66yq0Qy8Q')), ok(OFFLINE()), ok(OFFLINE())]);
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
    const h = harness([bad, bad]);
    const expected = { status: 'error', message: 'YouTube lookup failed' };
    assert.deepEqual(await h.resolver.resolve(CH), expected);
    h.advance(19_999);
    assert.deepEqual(await h.resolver.resolve(CH), expected);
    assert.equal(h.calls.length, 1);
    h.advance(1);
    assert.deepEqual(await h.resolver.resolve(CH), expected);
    assert.equal(h.calls.length, 2);
  }
});

test('consent/unknown page falls back to embed then caches error if still unresolved', async () => {
  const consent = () => ok('<html><body>Before you continue to YouTube</body></html>');
  const h = harness([consent, consent, consent, consent]);
  const expected = { status: 'error', message: 'YouTube lookup failed' };
  assert.deepEqual(await h.resolver.resolve(CH), expected);
  // primary (unknown) + embed fallback (unknown) = 2 calls
  assert.equal(h.calls.length, 2);
  h.advance(19_999);
  assert.deepEqual(await h.resolver.resolve(CH), expected);
  assert.equal(h.calls.length, 2);
  h.advance(1);
  assert.deepEqual(await h.resolver.resolve(CH), expected);
  assert.equal(h.calls.length, 4);
});

test('serves the last good video for a while when a refresh fails', async () => {
  const h = harness([ok(LIVE('Gd66yq0Qy8Q')), fail, ok(LIVE('NEWVID00001'))]);
  await h.resolver.resolve(CH);
  h.advance(180_000);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q', stale: true });
  h.advance(19_999);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q', stale: true });
  assert.equal(h.calls.length, 2);
  assert.equal(h.cache.map.get(KEY).lastSuccess.videoId, 'Gd66yq0Qy8Q');
  h.advance(1);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'NEWVID00001' });
  assert.equal(h.calls.length, 3);
});

test('an error during a failed first lookup has no stale fallback', async () => {
  const h = harness([fail]);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'error', message: 'YouTube lookup failed' });
  assert.equal(h.cache.map.get(KEY).lastSuccess, null);
});

test('stops serving stale results after 30 minutes', async () => {
  const h = harness([ok(LIVE()), fail]);
  await h.resolver.resolve(CH);
  h.advance(1_800_001);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'error', message: 'YouTube lookup failed' });
});

test('force bypasses the cache at most once per 30 seconds', async () => {
  const h = harness([ok(LIVE()), ok(LIVE()), ok(LIVE())]);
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
  const responses = [ok(LIVE('first000001')), ok(LIVE('second00001')), ok(LIVE('third000001'))];
  let t = 1_000_000;
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, at: t });
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    return typeof next === 'function' ? next() : next;
  };

  const r1 = createResolver({ fetchImpl, now: () => t, cache });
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
  const r2 = createResolver({ fetchImpl, now: () => t, cache });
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
  const fetchImpl = async () => {
    fetches++;
    if (fetches === 1) return ok(LIVE('first000001'));
    if (fetches === 2) throw new Error('network');
    return ok(LIVE('second00001'));
  };
  const r = createResolver({ fetchImpl, now: () => t, cache });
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
  assert.equal(fetches, 2);

  t += 10_001;
  assert.deepEqual(await r.resolve(CH, { force: true }), { status: 'live', videoId: 'second00001' });
  assert.equal(fetches, 3);
});

test('an expired entry refreshes even without force', async () => {
  const h = harness([ok(LIVE('Gd66yq0Qy8Q')), ok(LIVE('NEWVID00001'))]);
  await h.resolver.resolve(CH);
  h.advance(179_999);
  assert.equal((await h.resolver.resolve(CH)).videoId, 'Gd66yq0Qy8Q');
  assert.equal(h.calls.length, 1);
  h.advance(1);
  assert.equal((await h.resolver.resolve(CH)).videoId, 'NEWVID00001');
  assert.equal(h.calls.length, 2);
});

test('an expired entry refreshes normally when force is requested and records lastForcedAt', async () => {
  const h = harness([ok(LIVE('Gd66yq0Qy8Q')), ok(LIVE('NEWVID00001'))]);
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
  const fetchImpl = async () => { fetches++; await gate; return ok(LIVE()); };
  const r = createResolver({ fetchImpl, now: () => 1_000_000, cache: memoryCache() });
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
  const fetchImpl = async () => { fetches++; await fetchGate; return ok(LIVE()); };
  const r = createResolver({ fetchImpl, now: () => 1_000_000, cache });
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

test('handle sources resolve to a channel id and then use the channel url', async () => {
  const handle = { type: 'youtubeChannel', handle: '@somoytv' };
  const h = harness([ok(LIVE()), ok(LIVE())]);
  assert.deepEqual(await h.resolver.resolve(handle), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls[0].url, 'https://www.youtube.com/@somoytv/live?hl=en&gl=BD');
  h.advance(180_000);
  await h.resolver.resolve(handle);
  assert.equal(h.calls[1].url, 'https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ/live?hl=en&gl=BD');
});

test('an offline handle page with a canonical channel id also maps the handle', async () => {
  const handle = { type: 'youtubeChannel', handle: '@notlive' };
  const h = harness([ok(OFFLINE('UCX6OQ3DkcsbYNE6H8uQQuVA')), ok(OFFLINE('UCX6OQ3DkcsbYNE6H8uQQuVA'))]);
  assert.deepEqual(await h.resolver.resolve(handle), { status: 'offline' });
  assert.equal(h.calls[0].url, 'https://www.youtube.com/@notlive/live?hl=en&gl=BD');
  h.advance(60_000);
  await h.resolver.resolve(handle);
  assert.equal(h.calls[1].url, 'https://www.youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA/live?hl=en&gl=BD');
});

test('c and user handle paths are requested at their path', async () => {
  const h = harness([ok(LIVE()), ok(LIVE())]);
  await h.resolver.resolve({ type: 'youtubeChannel', handle: '/c/SomeName' });
  await h.resolver.resolve({ type: 'youtubeChannel', handle: '/user/OtherName' });
  assert.equal(h.calls[0].url, 'https://www.youtube.com/c/SomeName/live?hl=en&gl=BD');
  assert.equal(h.calls[1].url, 'https://www.youtube.com/user/OtherName/live?hl=en&gl=BD');
});

test('cache read and write failures do not break resolution', async () => {
  let fetches = 0;
  const fetchImpl = async () => { fetches++; return ok(LIVE()); };
  const brokenGet = {
    async get() { throw new Error('cache read down'); },
    async set() { throw new Error('cache write down'); },
  };
  const r1 = createResolver({ fetchImpl, now: () => 1_000_000, cache: brokenGet });
  assert.deepEqual(await r1.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(fetches, 1);

  const brokenSet = {
    async get() { return null; },
    async set() { throw new Error('cache write down'); },
  };
  const r2 = createResolver({ fetchImpl, now: () => 1_000_000, cache: brokenSet });
  assert.deepEqual(await r2.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(fetches, 2);
});

test('a corrupt cache entry is treated as a miss', async () => {
  const cache = memoryCache();
  cache.map.set(KEY, { nonsense: true });
  const h = harness([ok(LIVE())], { cache });
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 1);
});

test('ttl options override the defaults', async () => {
  const h = harness([ok(LIVE('Gd66yq0Qy8Q')), ok(LIVE('NEWVID00001'))], {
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
  const fetchImpl = async () => { fetches++; return ok(LIVE()); };
  let t = 1_000_000;
  const r = createResolver({ fetchImpl, now: () => t });
  await r.resolve(CH);
  t += 100_000;
  await r.resolve(CH);
  assert.equal(fetches, 1);
});
