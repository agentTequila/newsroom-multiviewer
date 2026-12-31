import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isValidSource } from '../src/youtube.js';

const SECTIONS = ['bd-news', 'intl-news', 'bd-more'];
const channels = JSON.parse(await readFile(new URL('../data/channels.json', import.meta.url), 'utf8'));

test('channels.json is a non-empty array of well-formed entries with unique ids', () => {
  assert.ok(Array.isArray(channels));
  assert.ok(channels.length > 0);

  const ids = new Set();
  for (const entry of channels) {
    assert.equal(typeof entry.id, 'string', JSON.stringify(entry));
    assert.ok(entry.id.length > 0);
    assert.match(entry.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `slug id: ${entry.id}`);
    assert.equal(typeof entry.name, 'string', `name for ${entry.id}`);
    assert.ok(entry.name.trim().length > 0, `name for ${entry.id}`);
    assert.ok(SECTIONS.includes(entry.section), `section for ${entry.id}: ${entry.section}`);
    assert.ok(isValidSource(entry.source), `source for ${entry.id}`);
    assert.ok(entry.nameBn === null || (typeof entry.nameBn === 'string' && entry.nameBn.trim().length > 0),
      `nameBn for ${entry.id}`);
    assert.ok(!ids.has(entry.id), `duplicate id: ${entry.id}`);
    ids.add(entry.id);
  }
});

test('Bangladeshi channels have Bangla names and every news section is well stocked', () => {
  const bdNews = channels.filter((c) => c.section === 'bd-news');
  const intlNews = channels.filter((c) => c.section === 'intl-news');
  const bdMore = channels.filter((c) => c.section === 'bd-more');

  assert.ok(bdNews.length >= 10, `bd-news has ${bdNews.length}`);
  assert.ok(intlNews.length >= 10, `intl-news has ${intlNews.length}`);
  assert.ok(bdMore.length >= 1, 'bd-more has entries');

  for (const entry of [...bdNews, ...bdMore]) {
    assert.equal(typeof entry.nameBn, 'string', `Bangla name for ${entry.id}`);
    assert.ok(entry.nameBn.trim().length > 0, `Bangla name for ${entry.id}`);
  }
});
