import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { createCatalog } from '../src/catalog.js';

const fixture = [
  { id: 'somoy-tv', name: 'Somoy TV', nameBn: 'সময় টিভি', section: 'bd-news', source: { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' } },
  { id: 'jamuna-tv', name: 'Jamuna TV', section: 'bd-news', source: { type: 'youtubeChannel', channelId: 'UCN6sm8iHiPd0cnoUardDAnw' } },
  { id: 'al-jazeera', name: 'Al Jazeera English', section: 'intl-news', source: { type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' } },
  { id: 't-sports', name: 'T Sports', section: 'bd-more', source: { type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' } },
];

async function startApp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'mv-api-'));
  const channelsFile = join(dir, 'channels.json');
  const customFile = join(dir, 'custom-channels.json');
  const publicDir = join(dir, 'public');
  await mkdir(publicDir);
  await writeFile(channelsFile, JSON.stringify(fixture), 'utf8');
  await writeFile(join(publicDir, 'index.html'), '<!doctype html><body>hello wall</body>', 'utf8');

  const calls = [];
  const resolver = {
    resolve: async (source, opts) => {
      calls.push({ source, opts });
      return { status: 'live', videoId: 'Gd66yq0Qy8Q' };
    },
  };
  const catalog = createCatalog({ channelsFile, customFile });
  const app = createApp({ resolver, catalog, publicDir });
  const server = app.listen(0);
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    calls, channelsFile, customFile, publicDir,
  };
}

const jsonPost = (url, body) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

test('catalog endpoint lists sections in order and reflects added custom links', async (t) => {
  const s = await startApp(t);
  let res = await fetch(s.base + '/api/catalog');
  assert.equal(res.status, 200);
  let body = await res.json();
  assert.deepEqual(body.sections.map((x) => x.id), ['bd-news', 'intl-news', 'bd-more']);
  assert.deepEqual(body.custom, []);

  const add = await jsonPost(s.base + '/api/custom', {
    name: 'Somoy Live',
    url: 'https://www.youtube.com/watch?v=Gd66yq0Qy8Q',
  });
  assert.equal(add.status, 201);
  const rec = await add.json();
  assert.match(rec.id, /^custom-/);
  assert.deepEqual(rec.source, { type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' });

  res = await fetch(s.base + '/api/catalog');
  body = await res.json();
  assert.deepEqual(body.custom, [rec]);
});

test('live endpoint validates the source and passes force through', async (t) => {
  const s = await startApp(t);
  const source = { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' };

  let res = await jsonPost(s.base + '/api/live', { source });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'live', videoId: 'Gd66yq0Qy8Q' });
  assert.deepEqual(s.calls[0], { source, opts: { force: false } });

  res = await jsonPost(s.base + '/api/live', { source, force: true });
  assert.equal(res.status, 200);
  assert.equal(s.calls[1].opts.force, true);

  for (const body of [{ source: { type: 'hls' } }, {}, { source: { type: 'youtubeVideo', videoId: 'short' } }]) {
    res = await jsonPost(s.base + '/api/live', body);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'Invalid source' });
  }
  res = await fetch(s.base + '/api/live', { method: 'POST' });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Invalid source' });
  assert.equal(s.calls.length, 2);
});

test('custom links validate input and store channel and handle sources', async (t) => {
  const s = await startApp(t);
  let res = await jsonPost(s.base + '/api/custom', { name: 'Bad', url: 'https://vimeo.com/1' });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Enter a YouTube video or channel link' });

  res = await jsonPost(s.base + '/api/custom', { name: '  ', url: 'https://youtu.be/Gd66yq0Qy8Q' });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Name is required' });

  res = await jsonPost(s.base + '/api/custom', {
    name: 'Channel',
    url: 'https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ',
  });
  assert.equal(res.status, 201);
  assert.deepEqual((await res.json()).source, { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' });

  res = await jsonPost(s.base + '/api/custom', {
    name: 'Handle',
    url: 'https://www.youtube.com/@somoytvbd360/live',
  });
  assert.equal(res.status, 201);
  assert.deepEqual((await res.json()).source, { type: 'youtubeChannel', handle: '@somoytvbd360' });
});

test('malformed JSON bodies get a JSON 400', async (t) => {
  const s = await startApp(t);
  const res = await fetch(s.base + '/api/custom', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{bad',
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Invalid JSON body' });
});

test('deleting a custom link removes it and is 404 the second time', async (t) => {
  const s = await startApp(t);
  const add = await jsonPost(s.base + '/api/custom', { name: 'Somoy Live', url: 'https://youtu.be/Gd66yq0Qy8Q' });
  const rec = await add.json();

  let res = await fetch(`${s.base}/api/custom/${rec.id}`, { method: 'DELETE' });
  assert.equal(res.status, 204);
  assert.equal(await res.text(), '');
  const body = await (await fetch(s.base + '/api/catalog')).json();
  assert.deepEqual(body.custom, []);

  res = await fetch(`${s.base}/api/custom/${rec.id}`, { method: 'DELETE' });
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Link not found' });
});

test('serves static files and 404s unknown API routes as JSON', async (t) => {
  const s = await startApp(t);
  let res = await fetch(s.base + '/');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /hello wall/);

  res = await fetch(s.base + '/api/nope');
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Not Found' });
});

test('custom links persist across app instances', async (t) => {
  const s = await startApp(t);
  await jsonPost(s.base + '/api/custom', { name: 'One', url: 'https://youtu.be/Gd66yq0Qy8Q' });

  const app2 = createApp({
    resolver: { resolve: async () => ({ status: 'offline' }) },
    catalog: createCatalog({ channelsFile: s.channelsFile, customFile: s.customFile }),
    publicDir: s.publicDir,
  });
  const server2 = app2.listen(0);
  await once(server2, 'listening');
  t.after(async () => {
    server2.closeAllConnections?.();
    await new Promise((resolve) => server2.close(resolve));
  });
  const body = await (await fetch(`http://127.0.0.1:${server2.address().port}/api/catalog`)).json();
  assert.equal(body.custom.length, 1);
  assert.equal(body.custom[0].name, 'One');
});
