// Offline data tests for public/data/channels.json (v2 catalogue).
// No network access: schema invariants and minimum coverage counts only.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CATEGORIES } from '../public/lib/catalog.js';

const data = JSON.parse(await readFile(new URL('../public/data/channels.json', import.meta.url), 'utf8'));
const channels = data.channels;

const ALLOWED_KEYS = new Set(['id', 'name', 'nameBn', 'aliases', 'country', 'categories', 'ranks', 'logo', 'source']);
const REQUIRED_KEYS = ['id', 'name', 'country', 'categories', 'ranks', 'source'];
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COUNTRY = /^[A-Z]{2}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function hasCategory(entry, category) {
  return Array.isArray(entry.categories) && entry.categories.includes(category);
}

test('catalogue file has the v2 envelope and enough channels', () => {
  assert.ok(isPlainObject(data), 'top level is an object');
  assert.deepEqual(Object.keys(data).sort(), ['channels', 'version']);
  assert.equal(data.version, 2);
  assert.ok(Array.isArray(channels));
  assert.ok(channels.length >= 70, `expected at least 70 channels, got ${channels.length}`);
});

test('every entry has a valid shape and only documented fields', () => {
  for (const entry of channels) {
    assert.ok(isPlainObject(entry), 'entry is an object');
    const label = typeof entry.id === 'string' ? entry.id : JSON.stringify(entry);

    for (const key of Object.keys(entry)) {
      assert.ok(ALLOWED_KEYS.has(key), `${label}: unexpected field "${key}"`);
    }
    for (const key of REQUIRED_KEYS) {
      assert.ok(key in entry, `${label}: missing required field "${key}"`);
    }

    // id: stable lowercase slug, never a custom-link id.
    assert.equal(typeof entry.id, 'string', `${label}: id`);
    assert.match(entry.id, SLUG, `id slug: ${label}`);
    assert.ok(!entry.id.startsWith('custom-'), `built-in id must not start with custom-: ${label}`);

    // name.
    assert.ok(isNonEmptyString(entry.name), `${label}: name`);

    // country: ISO 3166-1 alpha-2, uppercase.
    assert.equal(typeof entry.country, 'string', `${label}: country`);
    assert.match(entry.country, COUNTRY, `${label}: country "${entry.country}"`);

    // nameBn: required for Bangladesh, optional elsewhere, never blank when present.
    if (entry.country === 'BD') {
      assert.ok(isNonEmptyString(entry.nameBn), `${label}: nameBn is required for BD entries`);
    } else if ('nameBn' in entry) {
      assert.ok(isNonEmptyString(entry.nameBn), `${label}: nameBn must be non-empty when present`);
    }

    // aliases: optional array of non-empty, unique strings.
    if ('aliases' in entry) {
      assert.ok(Array.isArray(entry.aliases), `${label}: aliases must be an array`);
      const seen = new Set();
      for (const alias of entry.aliases) {
        assert.ok(isNonEmptyString(alias), `${label}: alias must be a non-empty string`);
        assert.ok(!seen.has(alias), `${label}: duplicate alias "${alias}"`);
        seen.add(alias);
      }
    }

    // categories: non-empty, unique, from the fixed set.
    assert.ok(Array.isArray(entry.categories), `${label}: categories must be an array`);
    assert.ok(entry.categories.length > 0, `${label}: categories must not be empty`);
    assert.equal(new Set(entry.categories).size, entry.categories.length, `${label}: duplicate categories`);
    for (const category of entry.categories) {
      assert.ok(CATEGORIES.includes(category), `${label}: unknown category "${category}"`);
    }

    // ranks: exactly one positive integer per category in categories.
    assert.ok(isPlainObject(entry.ranks), `${label}: ranks must be an object`);
    assert.deepEqual(
      Object.keys(entry.ranks).sort(),
      [...entry.categories].sort(),
      `${label}: ranks keys must match categories exactly`,
    );
    for (const category of entry.categories) {
      const rank = entry.ranks[category];
      assert.ok(typeof rank === 'number' && Number.isInteger(rank) && rank > 0,
        `${label}: ranks.${category} must be a positive integer, got ${String(rank)}`);
    }

    // logo: optional absolute https image URL.
    if ('logo' in entry) {
      assert.ok(isNonEmptyString(entry.logo), `${label}: logo must be a string`);
      let url;
      assert.doesNotThrow(() => { url = new URL(entry.logo); }, `${label}: logo must be a valid URL`);
      assert.equal(url.protocol, 'https:', `${label}: logo must use https`);
    }

    // source: an official YouTube channel ID, or a curated fixed live video.
    assert.ok(isPlainObject(entry.source), `${label}: source must be an object`);
    if (entry.source.type === 'youtubeVideo') {
      assert.deepEqual(Object.keys(entry.source).sort(), ['type', 'videoId'], `${label}: source fields`);
      assert.equal(typeof entry.source.videoId, 'string', `${label}: source.videoId`);
      assert.match(entry.source.videoId, VIDEO_ID, `${label}: source.videoId`);
    } else {
      assert.deepEqual(Object.keys(entry.source).sort(), ['channelId', 'type'], `${label}: source fields`);
      assert.equal(entry.source.type, 'youtubeChannel', `${label}: source.type`);
      assert.equal(typeof entry.source.channelId, 'string', `${label}: source.channelId`);
      assert.match(entry.source.channelId, CHANNEL_ID, `${label}: source.channelId`);
    }
  }
});

test('Channel One News plays the configured Channel One live stream', () => {
  const entry = channels.find((c) => c.id === 'channel-one-news');
  assert.ok(entry, 'channel-one-news entry exists');
  assert.deepEqual(entry.source, { type: 'youtubeVideo', videoId: 'KKNiokAsfk4' });
});

test('ids, names and YouTube channel IDs are unique', () => {
  const ids = new Set();
  const names = new Set();
  const channelIds = new Set();
  for (const entry of channels) {
    assert.ok(!ids.has(entry.id), `duplicate id: ${entry.id}`);
    ids.add(entry.id);

    const nameKey = entry.name.trim().toLowerCase();
    assert.ok(!names.has(nameKey), `duplicate name: ${entry.name}`);
    names.add(nameKey);

    const channelId = entry.source.type === 'youtubeChannel' ? entry.source.channelId : null;
    if (channelId) {
      assert.ok(!channelIds.has(channelId), `duplicate channelId ${channelId} (${entry.id})`);
      channelIds.add(channelId);
    }
  }
});

test('minimum coverage counts from the spec are met', () => {
  const total = channels.length;
  const byCategory = Object.fromEntries(
    CATEGORIES.map((category) => [category, channels.filter((c) => hasCategory(c, category)).length]),
  );
  const bdNews = channels.filter((c) => c.country === 'BD' && hasCategory(c, 'news')).length;

  const newsPerCountry = new Map();
  for (const entry of channels) {
    if (!hasCategory(entry, 'news')) continue;
    newsPerCountry.set(entry.country, (newsPerCountry.get(entry.country) || 0) + 1);
  }
  const newsCountries = [...newsPerCountry.entries()]
    .filter(([, count]) => count >= 3)
    .map(([code]) => code);

  assert.ok(total >= 70, `total channels: ${total}`);
  assert.ok(bdNews >= 15, `Bangladeshi news channels: ${bdNews}`);
  assert.ok(newsCountries.length >= 10, `countries with >=3 news channels: ${newsCountries.length} (${newsCountries.join(', ')})`);
  assert.ok(newsCountries.includes('BD'), 'Bangladesh must be one of the countries with >=3 news channels');
  assert.ok(byCategory.world >= 12, `world channels: ${byCategory.world}`);
  assert.ok(byCategory.business >= 8, `business channels: ${byCategory.business}`);
  assert.ok(byCategory.sports >= 8, `sports channels: ${byCategory.sports}`);
});

test('Bangladesh has local news channels for the Local preset and the catalogue spans many countries', () => {
  const bdNews = channels
    .filter((c) => c.country === 'BD' && hasCategory(c, 'news'))
    .sort((a, b) => a.ranks.news - b.ranks.news);
  assert.ok(bdNews.length >= 15);
  assert.equal(bdNews[0].ranks.news, 1, 'top Bangladeshi news channel holds rank 1');

  const countries = new Set(channels.map((c) => c.country));
  assert.ok(countries.size >= 10, `distinct countries: ${countries.size}`);
  assert.ok(countries.has('BD'));
});
