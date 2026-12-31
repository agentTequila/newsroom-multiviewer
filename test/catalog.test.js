import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCatalog, SECTIONS } from '../src/catalog.js';
import { HttpError } from '../src/errors.js';

const fixture = [
  { id: 'somoy-tv', name: 'Somoy TV', nameBn: 'সময় টিভি', section: 'bd-news', source: { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' } },
  { id: 'jamuna-tv', name: 'Jamuna TV', section: 'bd-news', source: { type: 'youtubeChannel', channelId: 'UCN6sm8iHiPd0cnoUardDAnw' } },
  { id: 'al-jazeera', name: 'Al Jazeera English', section: 'intl-news', source: { type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' } },
  { id: 't-sports', name: 'T Sports', section: 'bd-more', source: { type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' } },
  { id: 'weird', name: 'Weird', section: 'nope', source: { type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' } },
];

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'mv-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const channelsFile = join(dir, 'channels.json');
  const customFile = join(dir, 'custom-channels.json');
  await writeFile(channelsFile, JSON.stringify(fixture), 'utf8');
  return { dir, channelsFile, customFile };
}

const expect400 = (promise, message) =>
  assert.rejects(promise, (err) => err instanceof HttpError && err.status === 400 && err.message === message);

test('getSections returns sections in fixed order with sorted, shaped channels', async (t) => {
  const { channelsFile, customFile } = await setup(t);
  const catalog = createCatalog({ channelsFile, customFile });
  const sections = await catalog.getSections();
  assert.deepEqual(sections.map((s) => s.id), ['bd-news', 'intl-news', 'bd-more']);
  assert.deepEqual(sections.map((s) => s.label), SECTIONS.map((s) => s.label));
  assert.deepEqual(sections[0].channels.map((c) => c.name), ['Jamuna TV', 'Somoy TV']);
  for (const s of sections) {
    for (const c of s.channels) {
      assert.deepEqual(Object.keys(c).sort(), ['id', 'name', 'nameBn', 'section', 'source']);
    }
  }
  const somoy = sections[0].channels.find((c) => c.id === 'somoy-tv');
  const jamuna = sections[0].channels.find((c) => c.id === 'jamuna-tv');
  assert.equal(somoy.nameBn, 'সময় টিভি');
  assert.equal(jamuna.nameBn, null);
  assert.equal(sections.flatMap((s) => s.channels).some((c) => c.id === 'weird'), false);
});

test('listCustom is empty when no custom file exists', async (t) => {
  const { channelsFile, customFile } = await setup(t);
  const catalog = createCatalog({ channelsFile, customFile });
  assert.deepEqual(await catalog.listCustom(), []);
});

test('addCustom parses video, channel and handle links', async (t) => {
  const { channelsFile, customFile } = await setup(t);
  const ids = ['custom-a', 'custom-b', 'custom-c'];
  const catalog = createCatalog({ channelsFile, customFile, idGen: () => ids.shift() });
  const a = await catalog.addCustom({ name: '  My Link  ', url: 'https://youtu.be/Gd66yq0Qy8Q' });
  assert.deepEqual(a, { id: 'custom-a', name: 'My Link', source: { type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' } });
  const b = await catalog.addCustom({ name: 'Channel', url: 'https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ' });
  assert.deepEqual(b.source, { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' });
  const c = await catalog.addCustom({ name: 'Handle', url: 'https://www.youtube.com/@somoytvbd360/live' });
  assert.deepEqual(c.source, { type: 'youtubeChannel', handle: '@somoytvbd360' });
});

test('addCustom validates names and links', async (t) => {
  const { channelsFile, customFile } = await setup(t);
  const catalog = createCatalog({ channelsFile, customFile });
  const goodUrl = 'https://youtu.be/Gd66yq0Qy8Q';
  for (const name of ['', '   ', 42, undefined]) {
    await expect400(catalog.addCustom({ name, url: goodUrl }), 'Name is required');
  }
  await expect400(catalog.addCustom({ name: 'x'.repeat(61), url: goodUrl }), 'Name is too long (max 60 characters)');
  for (const url of ['https://vimeo.com/1', '', '   ', 42, undefined]) {
    await expect400(catalog.addCustom({ name: 'Good', url }), 'Enter a YouTube video or channel link');
  }
  await expect400(
    catalog.addCustom({ name: 'Good', url: goodUrl + 'a'.repeat(500) }),
    'Link is too long (max 500 characters)',
  );
  assert.deepEqual(await catalog.listCustom(), []);
});

test('added links persist across catalog instances and leave no temp file', async (t) => {
  const { dir, channelsFile, customFile } = await setup(t);
  const c1 = createCatalog({ channelsFile, customFile, idGen: () => 'custom-a' });
  await c1.addCustom({ name: 'My Link', url: 'https://youtu.be/Gd66yq0Qy8Q' });
  const c2 = createCatalog({ channelsFile, customFile });
  assert.deepEqual(await c2.listCustom(), [
    { id: 'custom-a', name: 'My Link', source: { type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' } },
  ]);
  const files = await readdir(dir);
  assert.deepEqual(files.filter((f) => f.endsWith('.tmp')), []);
});

test('removeCustom removes a link and rejects unknown ids with 404', async (t) => {
  const { channelsFile, customFile } = await setup(t);
  const catalog = createCatalog({ channelsFile, customFile, idGen: () => 'custom-a' });
  const added = await catalog.addCustom({ name: 'My Link', url: 'https://youtu.be/Gd66yq0Qy8Q' });
  await catalog.removeCustom(added.id);
  assert.deepEqual(await catalog.listCustom(), []);
  await assert.rejects(
    catalog.removeCustom('custom-missing'),
    (err) => err instanceof HttpError && err.status === 404 && err.message === 'Link not found',
  );
});

test('concurrent adds both persist', async (t) => {
  const { channelsFile, customFile } = await setup(t);
  const ids = ['custom-a', 'custom-b'];
  const catalog = createCatalog({ channelsFile, customFile, idGen: () => ids.shift() });
  await Promise.all([
    catalog.addCustom({ name: 'One', url: 'https://youtu.be/Gd66yq0Qy8Q' }),
    catalog.addCustom({ name: 'Two', url: 'https://youtu.be/NEWVID00001' }),
  ]);
  const list = await catalog.listCustom();
  assert.deepEqual(list.map((r) => r.id).sort(), ['custom-a', 'custom-b']);
  assert.equal(list.length, 2);
});

test('id collisions retry idGen up to five times', async (t) => {
  const { channelsFile, customFile } = await setup(t);
  const ids = ['custom-a', 'custom-a', 'custom-a', 'custom-b'];
  const catalog = createCatalog({ channelsFile, customFile, idGen: () => ids.shift() });
  await catalog.addCustom({ name: 'One', url: 'https://youtu.be/Gd66yq0Qy8Q' });
  const second = await catalog.addCustom({ name: 'Two', url: 'https://youtu.be/NEWVID00001' });
  assert.equal(second.id, 'custom-b');
  assert.equal((await catalog.listCustom()).length, 2);

  const alwaysSame = createCatalog({ channelsFile, customFile, idGen: () => 'custom-b' });
  await assert.rejects(
    alwaysSame.addCustom({ name: 'Three', url: 'https://youtu.be/NEWVID00001' }),
    (err) => err instanceof HttpError && err.status === 500,
  );
  assert.equal((await alwaysSame.listCustom()).length, 2);
});
