import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApi } from '../public/lib/api.js';

const ORIGIN = 'https://example.test';
const CHANNEL_ID = 'UCxHoBXkY88Tb8z1Ssj6CWsQ';
const VIDEO_ID = 'Gd66yq0Qy8Q';
const JSON_TYPE = 'application/json; charset=utf-8';
const CHANNEL_SOURCE = { type: 'youtubeChannel', channelId: CHANNEL_ID };
const VIDEO_SOURCE = { type: 'youtubeVideo', videoId: VIDEO_ID };

function makeDeps(overrides = {}) {
  const calls = { resolve: [], identify: [], getCountry: [] };
  const deps = {
    resolver: {
      async resolve(source, opts) {
        calls.resolve.push({ source, opts });
        return { status: 'live', videoId: VIDEO_ID };
      },
    },
    identify: async (videoId) => {
      calls.identify.push(videoId);
      return { type: 'youtubeChannel', handle: '@aljazeeraenglish' };
    },
    getCountry: async (request) => {
      calls.getCountry.push(request);
      return 'BD';
    },
    ...overrides,
  };
  return { deps, calls };
}

function get(path) {
  return new Request(ORIGIN + path, { method: 'GET' });
}

function request(path, init = {}) {
  return new Request(ORIGIN + path, init);
}

function post(path, body) {
  return new Request(ORIGIN + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function assertJsonResponse(res) {
  assert.equal(res.headers.get('content-type'), JSON_TYPE);
}

async function expectJson(res, status, body) {
  assert.equal(res.status, status);
  assertJsonResponse(res);
  assert.deepEqual(await res.json(), body);
}

test('GET /api/geo returns the validated country as no-store JSON', async () => {
  const req = get('/api/geo');
  const { deps, calls } = makeDeps();
  const res = await handleApi(req, deps);
  await expectJson(res, 200, { country: 'BD' });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(calls.getCountry.length, 1);
  assert.equal(calls.getCountry[0], req);
});

test('GET /api/geo accepts sync getCountry and sanitises invalid values to null', async () => {
  for (const value of ['US', 'BD']) {
    const { deps } = makeDeps({ getCountry: () => value });
    const res = await handleApi(get('/api/geo'), deps);
    await expectJson(res, 200, { country: value });
  }

  for (const value of ['bd', 'Us', 'XX', 'T1', 'B', 'BDX', 'B1', 'D1', ' BD', 'BD ', '', null, undefined, 42, {}, ['BD']]) {
    const { deps } = makeDeps({ getCountry: () => value });
    const res = await handleApi(get('/api/geo'), deps);
    assert.equal(res.status, 200, String(value));
    assertJsonResponse(res);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { country: null }, String(value));
  }
});

test('unknown API paths return 404 JSON', async () => {
  const { deps, calls } = makeDeps();
  for (const [method, path] of [
    ['GET', '/api/nope'],
    ['POST', '/api/nope'],
    ['GET', '/api'],
    ['GET', '/api/geo/'],
    ['POST', '/api/live/'],
    ['POST', '/api/video-channel/'],
    ['GET', '/api/catalog'],
    ['GET', '/other'],
  ]) {
    const res = await handleApi(request(path, { method }), deps);
    await expectJson(res, 404, { error: 'Not found' });
  }
  assert.equal(calls.resolve.length, 0);
  assert.equal(calls.identify.length, 0);
  assert.equal(calls.getCountry.length, 0);
});

test('known routes reject wrong methods with 405 and Allow', async () => {
  const { deps, calls } = makeDeps();
  const cases = [
    ['POST', '/api/geo', 'GET'],
    ['PUT', '/api/geo', 'GET'],
    ['DELETE', '/api/geo', 'GET'],
    ['GET', '/api/live', 'POST'],
    ['PUT', '/api/live', 'POST'],
    ['GET', '/api/video-channel', 'POST'],
    ['DELETE', '/api/video-channel', 'POST'],
  ];
  for (const [method, path, allow] of cases) {
    const res = await handleApi(request(path, { method }), deps);
    assert.equal(res.status, 405, `${method} ${path}`);
    assertJsonResponse(res);
    assert.equal(res.headers.get('allow'), allow, `${method} ${path}`);
    assert.deepEqual(await res.json(), { error: 'Method not allowed' });
  }
  assert.equal(calls.resolve.length, 0);
  assert.equal(calls.identify.length, 0);
  assert.equal(calls.getCountry.length, 0);
});

test('unexpected exceptions return a generic 500 JSON response', async () => {
  const { deps } = makeDeps({
    getCountry: async () => { throw new Error('secret internal detail'); },
  });
  const res = await handleApi(get('/api/geo'), deps);
  assert.equal(res.status, 500);
  assertJsonResponse(res);
  const body = await res.json();
  assert.deepEqual(body, { error: 'Internal error' });
  assert.doesNotMatch(JSON.stringify(body), /secret/);
});

test('resolver exceptions return a generic 500 JSON response', async () => {
  const { deps } = makeDeps({
    resolver: { async resolve() { throw new Error('secret resolver stack'); } },
  });
  const res = await handleApi(post('/api/live', { source: CHANNEL_SOURCE }), deps);
  assert.equal(res.status, 500);
  assertJsonResponse(res);
  const body = await res.json();
  assert.deepEqual(body, { error: 'Internal error' });
  assert.doesNotMatch(JSON.stringify(body), /secret/);
});

test('POST /api/live validates the source and returns resolver results', async () => {
  const { deps, calls } = makeDeps();
  const res = await handleApi(post('/api/live', { source: CHANNEL_SOURCE }), deps);
  await expectJson(res, 200, { status: 'live', videoId: VIDEO_ID });
  assert.equal(calls.resolve.length, 1);
  assert.deepEqual(calls.resolve[0], { source: CHANNEL_SOURCE, opts: { force: false } });

  for (const result of [
    { status: 'live', videoId: VIDEO_ID, stale: true },
    { status: 'offline' },
    { status: 'error', message: 'YouTube lookup failed' },
  ]) {
    const fake = makeDeps({ resolver: { async resolve() { return result; } } });
    const out = await handleApi(post('/api/live', { source: CHANNEL_SOURCE }), fake.deps);
    await expectJson(out, 200, result);
  }
});

test('POST /api/live passes the normalised source and force through', async () => {
  const sourceWithExtra = {
    type: 'youtubeChannel',
    channelId: CHANNEL_ID,
    handle: '@ignored',
    extra: 'drop me',
  };
  const { deps, calls } = makeDeps();
  const res = await handleApi(post('/api/live', { source: sourceWithExtra, force: true }), deps);
  assert.equal(res.status, 200);
  assert.deepEqual(calls.resolve[0], {
    source: CHANNEL_SOURCE,
    opts: { force: true },
  });

  for (const [force, expected] of [[undefined, false], [false, false], ['true', false], [1, false], [true, true]]) {
    const fake = makeDeps();
    const body = force === undefined ? { source: VIDEO_SOURCE } : { source: VIDEO_SOURCE, force };
    await handleApi(post('/api/live', body), fake.deps);
    assert.deepEqual(fake.calls.resolve[0], { source: VIDEO_SOURCE, opts: { force: expected } });
  }
});

test('POST /api/live accepts all valid source shapes', async () => {
  const validSources = [
    VIDEO_SOURCE,
    CHANNEL_SOURCE,
    { type: 'youtubeChannel', handle: '@somoytvbd360' },
    { type: 'youtubeChannel', handle: '/c/SomeName' },
    { type: 'youtubeChannel', handle: '/user/SomeName' },
  ];
  for (const source of validSources) {
    const { deps, calls } = makeDeps();
    const res = await handleApi(post('/api/live', { source }), deps);
    assert.equal(res.status, 200, JSON.stringify(source));
    assert.deepEqual(calls.resolve[0].source, source);
  }
});

test('POST /api/live rejects invalid sources', async () => {
  const bodies = [
    {},
    { source: null },
    { source: { type: 'hls', url: 'https://example.com/live.m3u8' } },
    { source: { type: 'youtubeVideo', videoId: 'short' } },
    { source: { type: 'youtubeChannel', channelId: 'UCshort' } },
    { source: { type: 'youtubeChannel', handle: 'somoy' } },
  ];
  for (const body of bodies) {
    const { deps, calls } = makeDeps();
    const res = await handleApi(post('/api/live', body), deps);
    await expectJson(res, 400, { error: 'Invalid source' });
    assert.equal(calls.resolve.length, 0);
  }
});

test('POST /api/live rejects non-object JSON bodies', async () => {
  for (const raw of ['null', '[]', '"string"', '42', 'true']) {
    const { deps, calls } = makeDeps();
    const res = await handleApi(post('/api/live', raw), deps);
    await expectJson(res, 400, { error: 'Invalid source' });
    assert.equal(calls.resolve.length, 0);
  }
});

test('malformed JSON bodies are rejected with 400 for both POST routes', async () => {
  for (const path of ['/api/live', '/api/video-channel']) {
    for (const raw of ['{bad', '', 'not json']) {
      const { deps, calls } = makeDeps();
      const res = await handleApi(post(path, raw), deps);
      await expectJson(res, 400, { error: 'Invalid JSON body' });
      assert.equal(calls.resolve.length, 0);
      assert.equal(calls.identify.length, 0);
    }
  }
});

test('bodies over 4096 actual bytes return 413 for both POST routes', async () => {
  const bigLive = JSON.stringify({ source: CHANNEL_SOURCE, pad: 'x'.repeat(5000) });
  const bigVideo = JSON.stringify({ videoId: VIDEO_ID, pad: 'x'.repeat(5000) });
  for (const [path, raw] of [['/api/live', bigLive], ['/api/video-channel', bigVideo]]) {
    const { deps, calls } = makeDeps();
    const res = await handleApi(post(path, raw), deps);
    await expectJson(res, 413, { error: 'Request body too large' });
    assert.equal(calls.resolve.length, 0);
    assert.equal(calls.identify.length, 0);
  }
});

test('an over-limit Content-Length returns 413 without reading the body', async () => {
  let read = false;
  const fakeRequest = {
    url: `${ORIGIN}/api/live`,
    method: 'POST',
    headers: new Headers({ 'content-length': '4097' }),
    async arrayBuffer() {
      read = true;
      return new ArrayBuffer(0);
    },
  };
  const { deps, calls } = makeDeps();
  const res = await handleApi(fakeRequest, deps);
  assert.equal(read, false);
  assert.equal(calls.resolve.length, 0);
  await expectJson(res, 413, { error: 'Request body too large' });
});

test('actual bytes over 4096 are rejected even when Content-Length is small', async () => {
  const bytes = new TextEncoder().encode(JSON.stringify({ source: CHANNEL_SOURCE, pad: 'x'.repeat(5000) }));
  const fakeRequest = {
    url: `${ORIGIN}/api/live`,
    method: 'POST',
    headers: new Headers({ 'content-length': '10' }),
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  };
  const { deps, calls } = makeDeps();
  const res = await handleApi(fakeRequest, deps);
  assert.equal(res.status, 413);
  assert.equal(calls.resolve.length, 0);
  assert.deepEqual(await res.json(), { error: 'Request body too large' });
});

test('exactly 4096 bytes is accepted', async () => {
  const base = JSON.stringify({ source: CHANNEL_SOURCE, pad: '' });
  const raw = base.replace('"pad":""', `"pad":"${'x'.repeat(4096 - base.length)}"`);
  assert.equal(new TextEncoder().encode(raw).byteLength, 4096);
  const { deps, calls } = makeDeps();
  const res = await handleApi(post('/api/live', raw), deps);
  assert.equal(res.status, 200);
  assert.equal(calls.resolve.length, 1);
});

test('POST /api/video-channel validates videoId', async () => {
  const invalidBodies = [
    'null',
    '[]',
    '"string"',
    '42',
    {},
    { videoId: null },
    { videoId: 123 },
    { videoId: '' },
    { videoId: 'short' },
    { videoId: 'Gd66yq0Qy8' },
    { videoId: 'Gd66yq0Qy8Qx' },
    { videoId: 'Gd66yq0Qy8!' },
  ];
  for (const body of invalidBodies) {
    const { deps, calls } = makeDeps();
    const res = await handleApi(post('/api/video-channel', body), deps);
    await expectJson(res, 400, { error: 'Invalid videoId' });
    assert.equal(calls.identify.length, 0, String(body));
  }
});

test('POST /api/video-channel returns the identified channel source', async () => {
  const { deps, calls } = makeDeps();
  let res = await handleApi(post('/api/video-channel', { videoId: VIDEO_ID }), deps);
  await expectJson(res, 200, { source: { type: 'youtubeChannel', handle: '@aljazeeraenglish' } });
  assert.deepEqual(calls.identify, [VIDEO_ID]);

  const channelDeps = makeDeps({
    identify: async () => ({ type: 'youtubeChannel', channelId: CHANNEL_ID, extra: true }),
  });
  res = await handleApi(post('/api/video-channel', { videoId: VIDEO_ID }), channelDeps.deps);
  await expectJson(res, 200, { source: CHANNEL_SOURCE });
});

test('POST /api/video-channel returns null for missing or invalid identify results', async () => {
  const results = [
    null,
    undefined,
    {},
    { type: 'youtubeVideo', videoId: VIDEO_ID },
    { type: 'youtubeChannel', handle: 'bad' },
    { type: 'hls' },
  ];
  for (const value of results) {
    const { deps } = makeDeps({ identify: async () => value });
    const res = await handleApi(post('/api/video-channel', { videoId: VIDEO_ID }), deps);
    await expectJson(res, 200, { source: null });
  }
});

test('POST /api/video-channel turns identify throws into a null source', async () => {
  for (const identify of [
    () => { throw new Error('sync secret'); },
    async () => { throw new Error('async secret'); },
    () => Promise.reject(new Error('rejected secret')),
  ]) {
    const { deps } = makeDeps({ identify });
    const res = await handleApi(post('/api/video-channel', { videoId: VIDEO_ID }), deps);
    assert.equal(res.status, 200);
    assertJsonResponse(res);
    const body = await res.json();
    assert.deepEqual(body, { source: null });
    assert.doesNotMatch(JSON.stringify(body), /secret/);
  }
});
