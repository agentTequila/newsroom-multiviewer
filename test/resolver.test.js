import test from 'node:test';
import assert from 'node:assert/strict';
import { createResolver } from '../src/resolver.js';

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

function harness(responses) {
  let t = 1_000_000;
  const calls = [];
  const queue = [...responses];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, at: t });
    const next = queue.shift();
    if (!next) throw new Error('no more responses');
    return typeof next === 'function' ? next() : next;
  };
  const resolver = createResolver({ fetchImpl, now: () => t });
  return { resolver, calls, advance: (ms) => { t += ms; } };
}

test('video sources resolve without a lookup', async () => {
  const h = harness([]);
  assert.deepEqual(await h.resolver.resolve({ type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' }),
    { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 0);
});

test('resolves a channel to its current live video', async () => {
  const h = harness([ok(LIVE())]);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, 'https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ/live?hl=en');
  assert.match(h.calls[0].init.headers['user-agent'], /Mozilla/);
  assert.equal(h.calls[0].init.headers['accept-language'], 'en-US,en;q=0.9');
});

test('caches a live result for 180 seconds', async () => {
  const h = harness([ok(LIVE('Gd66yq0Qy8Q')), ok(LIVE('NEWVID00001'))]);
  await h.resolver.resolve(CH);
  h.advance(179_999);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls.length, 1);
  h.advance(1);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'NEWVID00001' });
  assert.equal(h.calls.length, 2);
});

test('caches an offline result for 60 seconds', async () => {
  const h = harness([ok(OFFLINE()), ok(OFFLINE())]);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'offline' });
  h.advance(59_999);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'offline' });
  assert.equal(h.calls.length, 1);
  h.advance(1);
  await h.resolver.resolve(CH);
  assert.equal(h.calls.length, 2);
});

test('lookup failures become cached errors', async () => {
  const failures = [
    () => Promise.reject(new Error('network')),
    () => ({ ok: false, status: 429, text: async () => 'slow down' }),
    () => ok('<html><body>Before you continue to YouTube</body></html>'),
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

test('serves the last good video for a while when a refresh fails', async () => {
  const h = harness([ok(LIVE('Gd66yq0Qy8Q')), fail, ok(LIVE('NEWVID00001'))]);
  await h.resolver.resolve(CH);
  h.advance(180_000);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q', stale: true });
  h.advance(19_999);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'Gd66yq0Qy8Q', stale: true });
  assert.equal(h.calls.length, 2);
  h.advance(1);
  assert.deepEqual(await h.resolver.resolve(CH), { status: 'live', videoId: 'NEWVID00001' });
  assert.equal(h.calls.length, 3);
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

test('concurrent lookups share one fetch', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  let fetches = 0;
  const fetchImpl = async () => { fetches++; await gate; return ok(LIVE()); };
  const r = createResolver({ fetchImpl, now: () => 1_000_000 });
  const p1 = r.resolve(CH);
  const p2 = r.resolve(CH);
  release();
  const [a, b] = await Promise.all([p1, p2]);
  assert.deepEqual(a, { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.deepEqual(b, a);
  assert.equal(fetches, 1);
});

test('handle sources resolve to a channel id and then use the channel url', async () => {
  const handle = { type: 'youtubeChannel', handle: '@somoytv' };
  const h = harness([ok(LIVE()), ok(LIVE())]);
  assert.deepEqual(await h.resolver.resolve(handle), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.equal(h.calls[0].url, 'https://www.youtube.com/@somoytv/live?hl=en');
  h.advance(180_000);
  await h.resolver.resolve(handle);
  assert.equal(h.calls[1].url, 'https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ/live?hl=en');
});

test('an offline handle page with a canonical channel id also maps the handle', async () => {
  const handle = { type: 'youtubeChannel', handle: '@notlive' };
  const h = harness([ok(OFFLINE('UCX6OQ3DkcsbYNE6H8uQQuVA')), ok(OFFLINE('UCX6OQ3DkcsbYNE6H8uQQuVA'))]);
  assert.deepEqual(await h.resolver.resolve(handle), { status: 'offline' });
  assert.equal(h.calls[0].url, 'https://www.youtube.com/@notlive/live?hl=en');
  h.advance(60_000);
  await h.resolver.resolve(handle);
  assert.equal(h.calls[1].url, 'https://www.youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA/live?hl=en');
});
