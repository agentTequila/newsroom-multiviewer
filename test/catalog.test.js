import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIES,
  PRESETS,
  normalizeText,
  matchesQuery,
  bestRank,
  sortByRank,
  matchesFilters,
  buildSidebar,
  customList,
  countries,
  countryName,
  resolveHomeCountry,
  buildPreset,
} from '../public/lib/catalog.js';

// ---------------------------------------------------------------------------
// Fixtures and helpers
// ---------------------------------------------------------------------------

function ch(id, overrides = {}) {
  const channelId = overrides.channelId || `UC${id.replace(/[^A-Za-z0-9_-]/g, 'x').padEnd(22, '0').slice(0, 22)}`;
  const { channelId: _ignored, ...rest } = overrides;
  return {
    id,
    name: id,
    country: 'BD',
    categories: ['news'],
    ranks: { news: 1 },
    source: { type: 'youtubeChannel', channelId },
    ...rest,
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Let queued microtasks/timers run. */
function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Controllable checkLive: records every call and exposes its deferred. */
function manualChecker() {
  const calls = [];
  const fn = (channel, index) => {
    const d = deferred();
    calls.push({ channel, index, ...d });
    return d.promise;
  };
  return { calls, fn };
}

const fixture = [
  ch('somoy-tv', {
    name: 'Somoy TV',
    nameBn: 'সময় টিভি',
    aliases: ['Somoy', 'Shomoy', 'সময়'],
    country: 'BD',
    categories: ['news'],
    ranks: { news: 1 },
  }),
  ch('jamuna-tv', {
    name: 'Jamuna TV',
    nameBn: 'যমুনা টিভি',
    aliases: ['Jamuna', 'যমুনা'],
    country: 'BD',
    categories: ['news'],
    ranks: { news: 2 },
  }),
  ch('channel-24', {
    name: 'Channel 24',
    nameBn: 'চ্যানেল ২৪',
    aliases: ['Channel24', 'চ্যানেল ২৪'],
    country: 'BD',
    categories: ['news'],
    ranks: { news: 3 },
  }),
  ch('bbc-news', {
    name: 'BBC News',
    nameBn: 'বিবিসি নিউজ',
    aliases: ['BBC'],
    country: 'GB',
    categories: ['news', 'world'],
    ranks: { news: 1, world: 2 },
  }),
  ch('al-jazeera-english', {
    name: 'Al Jazeera English',
    aliases: ['AJE', 'Al Jazeera'],
    country: 'QA',
    categories: ['world'],
    ranks: { world: 1 },
  }),
  ch('bloomberg-television', {
    name: 'Bloomberg Television',
    aliases: ['Bloomberg'],
    country: 'US',
    categories: ['business', 'world'],
    ranks: { business: 1, world: 5 },
  }),
  ch('sky-news', {
    name: 'Sky News',
    country: 'GB',
    categories: ['news', 'world'],
    ranks: { news: 2, world: 3 },
  }),
  ch('espn', {
    name: 'ESPN',
    country: 'US',
    categories: ['sports'],
    ranks: { sports: 1 },
  }),
];

// ---------------------------------------------------------------------------
// Constants and text helpers
// ---------------------------------------------------------------------------

test('CATEGORIES and PRESETS match the design', () => {
  assert.deepEqual(CATEGORIES, ['news', 'world', 'business', 'sports']);
  assert.deepEqual(PRESETS, [
    { id: 'local', label: 'Local News', category: 'news' },
    { id: 'world', label: 'World News', category: 'world' },
    { id: 'business', label: 'Business', category: 'business' },
    { id: 'sports', label: 'Sports', category: 'sports' },
  ]);
});

test('normalizeText trims, NFC-normalises and lowercases; non-strings become empty', () => {
  assert.equal(normalizeText('  Hello WORLD  '), 'hello world');
  assert.equal(normalizeText('Cafe\u0301'), 'caf\u00e9');
  assert.equal(normalizeText('  CAB\u00c9 '), 'cab\u00e9');
  assert.equal(normalizeText('সোময়'), 'সোময়');
  assert.equal(normalizeText(null), '');
  assert.equal(normalizeText(undefined), '');
  assert.equal(normalizeText(42), '');
  assert.equal(normalizeText({}), '');
});

test('matchesQuery searches English, Bangla and aliases case-insensitively with NFC', () => {
  const somoy = fixture[0];
  assert.equal(matchesQuery(somoy, ''), true);
  assert.equal(matchesQuery(somoy, '   '), true);
  assert.equal(matchesQuery(somoy, undefined), true);
  assert.equal(matchesQuery(somoy, 'somoy'), true);
  assert.equal(matchesQuery(somoy, '  SOMOY '), true);
  assert.equal(matchesQuery(somoy, 'som'), true);
  assert.equal(matchesQuery(somoy, 'shomoy'), true);
  assert.equal(matchesQuery(somoy, 'সময়'), true);
  assert.equal(matchesQuery(somoy, 'সময় টিভি'), true);
  assert.equal(matchesQuery(somoy, 'tv'), true);
  assert.equal(matchesQuery(somoy, 'xyz'), false);

  // NFC: decomposed query matches composed stored text and vice versa.
  const cafe = { id: 'cafe', name: 'Caf\u00e9 News' };
  assert.equal(matchesQuery(cafe, 'cafe\u0301'), true);
  assert.equal(matchesQuery(cafe, 'CAF\u00c9'), true);

  // Entries without nameBn/aliases still match by name.
  const espn = fixture[7];
  assert.equal(matchesQuery(espn, 'espn'), true);
  assert.equal(matchesQuery(espn, 'sports'), false);

  // Custom-shaped entries match by name.
  const custom = { id: 'custom-1234abcd', name: 'My Living Room Feed', source: { type: 'youtubeVideo', videoId: 'abcdefghijk' } };
  assert.equal(matchesQuery(custom, 'living'), true);
  assert.equal(matchesQuery(custom, 'custom'), false);

  // Malformed entries never match a non-empty query.
  assert.equal(matchesQuery(null, 'a'), false);
  assert.equal(matchesQuery({}, 'a'), false);
});

test('bestRank returns the minimum finite positive integer rank, else Infinity', () => {
  assert.equal(bestRank({ ranks: { news: 5, world: 2, business: 9 } }), 2);
  assert.equal(bestRank({ ranks: { news: 3 } }), 3);
  assert.equal(bestRank({ ranks: {} }), Infinity);
  assert.equal(bestRank({}), Infinity);
  assert.equal(bestRank(null), Infinity);
  assert.equal(bestRank({ ranks: { news: 0, world: -1, business: 1.5, sports: NaN, other: Infinity } }), Infinity);
  assert.equal(bestRank({ ranks: { news: 4, world: 0, sports: '2' } }), 4);
});

// ---------------------------------------------------------------------------
// Sorting and filtering
// ---------------------------------------------------------------------------

test('sortByRank sorts by the active category rank when present, else best rank', () => {
  const a = ch('a', { name: 'Alpha', ranks: { news: 5, world: 1 } });
  const b = ch('b', { name: 'Beta', ranks: { world: 2 } });
  const c = ch('c', { name: 'Gamma', ranks: { news: 3, world: 4 } });
  const d = ch('d', { name: 'Delta', ranks: {} });

  // news: a has news 5, b has no news -> bestRank 2, c 3, d Infinity
  assert.deepEqual(sortByRank([a, b, c, d], 'news').map((x) => x.id), ['b', 'c', 'a', 'd']);
  // world: a 1, b 2, c 4, d Infinity
  assert.deepEqual(sortByRank([a, b, c, d], 'world').map((x) => x.id), ['a', 'b', 'c', 'd']);
  // no/invalid category: best rank -> a 1, b 2, c 3, d Infinity
  assert.deepEqual(sortByRank([c, d, b, a]).map((x) => x.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(sortByRank([c, d, b, a], 'all').map((x) => x.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(sortByRank([c, d, b, a], 'bogus').map((x) => x.id), ['a', 'b', 'c', 'd']);
});

test('sortByRank breaks ties by name (case-insensitive) then id, is stable and does not mutate', () => {
  const z = ch('z', { name: 'alpha', ranks: { news: 1 } });
  const y = ch('y', { name: 'Alpha', ranks: { news: 1 } });
  const x = ch('x', { name: 'beta', ranks: { news: 1 } });
  const w = ch('w', { name: 'Alpha', ranks: { news: 1 } });
  const input = [z, y, x, w];
  const sorted = sortByRank(input, 'news');
  // "alpha" and "Alpha" tie case-insensitively -> id sorts them; then "beta"
  assert.deepEqual(sorted.map((e) => e.id), ['w', 'y', 'z', 'x']);
  assert.notEqual(sorted, input);
  assert.deepEqual(input.map((e) => e.id), ['z', 'y', 'x', 'w']);

  // No ranks at all: name then id, Infinity ties preserve order for same name/id.
  const n1 = ch('n2', { name: 'Same', ranks: {} });
  const n2 = ch('n1', { name: 'Same', ranks: {} });
  const n3 = ch('n0', { name: 'Another', ranks: {} });
  assert.deepEqual(sortByRank([n1, n2, n3]).map((e) => e.id), ['n0', 'n1', 'n2']);
});

test('matchesFilters combines query, category and country with AND', () => {
  const bbc = fixture.find((c) => c.id === 'bbc-news');
  assert.equal(matchesFilters(bbc, {}), true);
  assert.equal(matchesFilters(bbc, { query: 'bbc', category: 'all', country: '' }), true);
  assert.equal(matchesFilters(bbc, { query: 'bbc', category: 'world', country: 'GB' }), true);
  assert.equal(matchesFilters(bbc, { query: 'bbc', category: 'news', country: 'GB' }), true);
  // category mismatch
  assert.equal(matchesFilters(bbc, { category: 'business' }), false);
  assert.equal(matchesFilters(bbc, { category: 'world' }), true);
  // country mismatch
  assert.equal(matchesFilters(bbc, { country: 'US' }), false);
  assert.equal(matchesFilters(bbc, { country: 'GB' }), true);
  // query mismatch
  assert.equal(matchesFilters(bbc, { query: 'aljazeera', category: 'world', country: 'GB' }), false);
  // falsy / 'all' category means no category filter
  assert.equal(matchesFilters(bbc, { category: null }), true);
  assert.equal(matchesFilters(bbc, { category: '' }), true);
  assert.equal(matchesFilters(bbc, { category: 'all' }), true);
  // missing country is never matched by an active country filter
  assert.equal(matchesFilters({ id: 'x', name: 'X', categories: ['news'] }, { country: 'BD' }), false);
  assert.equal(matchesFilters(null, {}), false);
});

test('buildSidebar pins favourites filtered only by query and excludes them from builtins', () => {
  const result = buildSidebar(fixture, {
    query: '',
    category: 'news',
    country: 'BD',
    favorites: ['bbc-news', 'al-jazeera-english', 'somoy-tv', 'missing-id'],
  });
  // Favourites ignore category/country: BBC (GB, news+world), AJE (QA, world), Somoy (BD, news).
  // Sorted by bestRank: AJE 1, BBC 1 -> name tiebreak "Al Jazeera English" < "BBC News", Somoy 1.
  assert.deepEqual(result.favorites.map((c) => c.id), ['al-jazeera-english', 'bbc-news', 'somoy-tv']);
  // Builtins: BD + news + not favourites: Jamuna (news 2), Channel 24 (news 3). Sky News is GB.
  assert.deepEqual(result.builtins.map((c) => c.id), ['jamuna-tv', 'channel-24']);
  // No duplicates.
  const all = [...result.favorites, ...result.builtins].map((c) => c.id);
  assert.equal(new Set(all).size, all.length);

  // Query filters both groups.
  const processed = buildSidebar(fixture, {
    query: 'বিবিসি',
    category: 'sports',
    country: 'US',
    favorites: ['bbc-news', 'somoy-tv'],
  });
  assert.deepEqual(processed.favorites.map((c) => c.id), ['bbc-news']);
  assert.deepEqual(processed.builtins, []);
});

test('buildSidebar sorts builtins by category rank when active, else best rank', () => {
  // World active: world ranks BBC 2, Sky 3, Bloomberg 5, AJE 1.
  const world = buildSidebar(fixture, { category: 'world', favorites: [] });
  assert.deepEqual(world.favorites, []);
  assert.deepEqual(world.builtins.map((c) => c.id), [
    'al-jazeera-english',
    'bbc-news',
    'sky-news',
    'bloomberg-television',
  ]);

  // No category (all): best ranks -> AJE 1, BBC 1, Bloomberg 1, ESPN 1, Somoy 1, then 2s...
  const all = buildSidebar(fixture, { favorites: [] });
  assert.deepEqual(all.builtins.map((c) => c.id), [
    'al-jazeera-english',
    'bbc-news',
    'bloomberg-television',
    'espn',
    'somoy-tv',
    'jamuna-tv',
    'sky-news',
    'channel-24',
  ]);

  // Country filter + no category.
  const us = buildSidebar(fixture, { country: 'US', favorites: [] });
  assert.deepEqual(us.builtins.map((c) => c.id), ['bloomberg-television', 'espn']);

  // Missing options object is tolerated.
  assert.equal(buildSidebar(fixture).builtins.length, fixture.length);
  assert.deepEqual(buildSidebar(null, { favorites: ['x'] }), { favorites: [], builtins: [] });
});

test('customList filters custom entries by name only, with NFC/case-insensitive search', () => {
  const custom = [
    { id: 'custom-1', name: 'My Caf\u00e9 Feed', source: { type: 'youtubeVideo', videoId: 'abcdefghijk' } },
    { id: 'custom-2', name: 'Office TV', aliases: ['secret'], source: { type: 'youtubeVideo', videoId: 'abcdefghijk' } },
    { id: 'custom-3', name: 'সময় টিভি', source: { type: 'youtubeVideo', videoId: 'abcdefghijk' } },
  ];
  assert.deepEqual(customList(custom, '').map((c) => c.id), ['custom-1', 'custom-2', 'custom-3']);
  assert.deepEqual(customList(custom, '  cafe\u0301 ').map((c) => c.id), ['custom-1']);
  assert.deepEqual(customList(custom, 'office').map((c) => c.id), ['custom-2']);
  // aliases on a custom entry are not searched
  assert.deepEqual(customList(custom, 'secret'), []);
  assert.deepEqual(customList(custom, 'সময়').map((c) => c.id), ['custom-3']);
  assert.deepEqual(customList(custom, 'nope'), []);
  assert.deepEqual(customList(null, 'x'), []);
});

// ---------------------------------------------------------------------------
// Countries and home country
// ---------------------------------------------------------------------------

test('countryName uses Intl.DisplayNames with safe fallbacks', () => {
  assert.equal(countryName('BD'), 'Bangladesh');
  assert.equal(countryName('bd'), 'Bangladesh');
  assert.equal(countryName('GB'), 'United Kingdom');
  assert.equal(countryName('US'), 'United States');
  assert.equal(countryName('IN'), 'India');
  assert.equal(countryName('QA'), 'Qatar');
  assert.equal(countryName('BD', 'fr'), 'Bangladesh');
  assert.equal(countryName('XYZ'), 'XYZ');
  assert.equal(countryName(''), '');
  assert.equal(countryName(null), '');
  // Bad locale triggers the catch fallback to the code.
  assert.equal(countryName('BD', 'not a real locale !!!'), 'BD');
});

test('countries lists unique uppercase codes present in the catalogue sorted by display name', () => {
  const list = countries([
    ...fixture,
    { id: 'lower', country: 'us', categories: ['news'], ranks: { news: 1 } },
    { id: 'missing', categories: ['news'], ranks: { news: 1 } },
    { id: 'bad', country: 'USA', categories: ['news'], ranks: { news: 1 } },
    { id: 'fr', country: 'FR', categories: ['news'], ranks: { news: 1 } },
  ]);
  assert.deepEqual(list, [
    { code: 'BD', name: 'Bangladesh' },
    { code: 'FR', name: 'France' },
    { code: 'QA', name: 'Qatar' },
    { code: 'GB', name: 'United Kingdom' },
    { code: 'US', name: 'United States' },
  ]);
  assert.deepEqual(countries(null), []);
});

test('resolveHomeCountry prefers a valid override, then covered detected country, else null', () => {
  const channels = [
    ch('bd-news', { country: 'BD', categories: ['news'] }),
    ch('gb-world', { country: 'GB', categories: ['world'] }),
    ch('us-news', { country: 'US', categories: ['news'] }),
  ];
  // Valid override wins even when not covered.
  assert.equal(resolveHomeCountry({ override: 'FR', detected: 'BD', channels }), 'FR');
  assert.equal(resolveHomeCountry({ override: 'bd', detected: 'US', channels }), 'BD');
  // Invalid override falls through to detected.
  assert.equal(resolveHomeCountry({ override: 'FRA', detected: 'US', channels }), 'US');
  assert.equal(resolveHomeCountry({ override: '1A', detected: 'BD', channels }), 'BD');
  assert.equal(resolveHomeCountry({ override: '', detected: 'BD', channels }), 'BD');
  // Detected covered (has a news channel).
  assert.equal(resolveHomeCountry({ override: null, detected: 'BD', channels }), 'BD');
  assert.equal(resolveHomeCountry({ override: null, detected: 'us', channels }), 'US');
  // Detected present but only with non-news channels -> null.
  assert.equal(resolveHomeCountry({ override: null, detected: 'GB', channels }), null);
  // Detected not covered at all -> null.
  assert.equal(resolveHomeCountry({ override: null, detected: 'FR', channels }), null);
  assert.equal(resolveHomeCountry({ override: null, detected: 'XX', channels }), null);
  assert.equal(resolveHomeCountry({ override: null, detected: null, channels }), null);
  assert.equal(resolveHomeCountry({ detected: 'BD' }), null);
  assert.equal(resolveHomeCountry(), null);
});

// ---------------------------------------------------------------------------
// buildPreset
// ---------------------------------------------------------------------------

function worldFixture(n, prefix = 'w') {
  return Array.from({ length: n }, (_, i) =>
    ch(`${prefix}-${String(i).padStart(2, '0')}`, {
      name: `${prefix.toUpperCase()} ${String(i).padStart(2, '0')}`,
      country: 'US',
      categories: ['world'],
      ranks: { world: i + 1 },
    }),
  );
}

function snapshotIds(result) {
  return result.wall.slots.map((s) => (s ? s.channelId : null));
}

test('buildPreset: normal world build produces a Focus 4 snapshot wall', async () => {
  const channels = worldFixture(5);
  const calls = [];
  const checkLive = async (channel, index) => {
    calls.push([channel.id, index]);
    return index < 4 ? { status: 'live', videoId: `vid0000000${index}` } : { status: 'offline' };
  };
  const result = await buildPreset({ preset: 'world', channels, checkLive });

  assert.equal(result.wall.layout, 'focus-4');
  assert.equal(result.wall.slots.length, 16);
  assert.equal(result.wall.selected, 0);
  assert.equal(result.wall.expanded, null);
  assert.equal(result.wall.unmuted, null);
  assert.deepEqual(snapshotIds(result).slice(0, 5), ['w-00', 'w-01', 'w-02', 'w-03', null]);
  assert.deepEqual(result.wall.slots[0], {
    channelId: 'w-00',
    name: 'W 00',
    nameBn: null,
    source: { type: 'youtubeChannel', channelId: channels[0].source.channelId },
  });
  assert.equal(result.notice, null);
  assert.equal(result.needsCountry, false);
  assert.equal(result.liveCount, 4);
  assert.equal(result.checkedCount, 4);
  assert.equal(result.fallback, null);
  assert.equal(result.category, 'world');
  assert.equal(result.preset, 'world');
  // Stops as soon as the first 4 live are known; the 5th lookup (already
  // launched to fill a freed slot) completes too late to affect the wall.
  assert.deepEqual(calls, [['w-00', 0], ['w-01', 1], ['w-02', 2], ['w-03', 3], ['w-04', 4]]);
  for (let i = 4; i < 16; i++) assert.equal(result.wall.slots[i], null);
});

test('buildPreset: checks only candidates matching the preset category, ranked by category rank', async () => {
  const channels = [
    ch('biz-2', { categories: ['business'], ranks: { business: 2 }, source: { type: 'youtubeChannel', channelId: 'UCbiz2xxxxxxxxxxxxxxxxx' } }),
    ch('sport', { categories: ['sports'], ranks: { sports: 1 } }),
    ch('biz-1', { categories: ['business', 'world'], ranks: { business: 1, world: 9 }, name: 'Z Biz One' }),
    ch('biz-3', { categories: ['business'], ranks: { business: 3 }, name: 'A Biz Three' }),
  ];
  const calls = [];
  const result = await buildPreset({
    preset: 'business',
    channels,
    checkLive: async (channel, index) => {
      calls.push([channel.id, index]);
      return { status: 'live' };
    },
  });
  assert.deepEqual(calls, [['biz-1', 0], ['biz-2', 1], ['biz-3', 2]]);
  assert.deepEqual(snapshotIds(result).slice(0, 4), ['biz-1', 'biz-2', 'biz-3', null]);
  assert.equal(result.category, 'business');
  assert.equal(result.liveCount, 3);
  assert.equal(result.checkedCount, 3);
  assert.equal(result.notice, null);
  assert.equal(result.fallback, null);
});

test('buildPreset: early stop at 4 live; late live results are ignored for selection but reported', async () => {
  const channels = worldFixture(10);
  const { calls, fn } = manualChecker();
  const reported = [];

  const buildPromise = buildPreset({
    preset: 'world',
    channels,
    checkLive: fn,
    onResult: (channel, result) => {
      reported.push([channel.id, result.status]);
    },
  });

  // First wave: concurrency 4 -> indices 0,1,2,3.
  assert.deepEqual(calls.map((c) => c.index), [0, 1, 2, 3]);
  assert.deepEqual(calls.map((c) => c.channel.id), ['w-00', 'w-01', 'w-02', 'w-03']);

  // index 3 live -> launches index 4
  calls[3].resolve({ status: 'live', videoId: 'v3' });
  await flush();
  assert.deepEqual(calls.map((c) => c.index), [0, 1, 2, 3, 4]);

  // index 0 live -> launches index 5
  calls[0].resolve({ status: 'live', videoId: 'v0' });
  await flush();
  assert.deepEqual(calls.map((c) => c.index), [0, 1, 2, 3, 4, 5]);

  // index 1 offline -> launches index 6
  calls[1].resolve({ status: 'offline' });
  await flush();
  assert.deepEqual(calls.map((c) => c.index), [0, 1, 2, 3, 4, 5, 6]);

  // index 2 live (3 live so far) -> launches index 7
  calls[2].resolve({ status: 'live', videoId: 'v2' });
  await flush();
  assert.deepEqual(calls.map((c) => c.index), [0, 1, 2, 3, 4, 5, 6, 7]);

  // index 6 live -> 4th live; build resolves WITHOUT waiting for 4, 5, 7
  calls[6].resolve({ status: 'live', videoId: 'v6' });
  const result = await buildPromise;

  assert.equal(result.liveCount, 4);
  assert.equal(result.checkedCount, 5); // 3,0,1,2,6 completed before the stop
  assert.equal(result.fallback, null);
  assert.equal(result.notice, null);
  // Live entries in rank order, not completion order.
  assert.deepEqual(snapshotIds(result).slice(0, 5), ['w-00', 'w-02', 'w-03', 'w-06', null]);
  assert.equal(calls.length, 8);
  assert.deepEqual(reported.map((r) => r[0]), ['w-03', 'w-00', 'w-01', 'w-02', 'w-06']);

  // Late completions: both a live (idx 4), an offline (idx 5) and a live (idx 7).
  calls[4].resolve({ status: 'live', videoId: 'v4' });
  calls[5].resolve({ status: 'offline' });
  calls[7].resolve({ status: 'live', videoId: 'v7' });
  await flush();

  // Late results call onResult but do not alter the returned wall or counts.
  assert.deepEqual(reported.map((r) => r[0]), ['w-03', 'w-00', 'w-01', 'w-02', 'w-06', 'w-04', 'w-05', 'w-07']);
  assert.deepEqual(snapshotIds(result).slice(0, 5), ['w-00', 'w-02', 'w-03', 'w-06', null]);
  assert.equal(result.liveCount, 4);
  assert.equal(result.checkedCount, 5);
  assert.equal(calls.length, 8);
});

test('buildPreset: never exceeds concurrency, launches in rank order, and caps at 16 checks', async () => {
  const channels = worldFixture(20);
  const { calls, fn } = manualChecker();
  let inFlight = 0;
  let maxInFlight = 0;
  const tracked = (channel, index) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    const p = fn(channel, index);
    p.then(() => { inFlight--; }, () => { inFlight--; });
    return p;
  };

  const buildPromise = buildPreset({ preset: 'world', channels, checkLive: tracked, concurrency: 3 });
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map((c) => c.index), [0, 1, 2]);

  // Settle everything as offline one at a time; each completion frees one slot.
  let settled = 0;
  while (calls.length < 16 || settled < 16) {
    await flush();
    const next = calls.find((c) => !c.settled);
    assert.ok(next, 'expected a pending check');
    next.settled = true;
    next.resolve({ status: 'offline' });
    settled++;
    await flush();
    assert.ok(calls.length <= 16, 'never launched more than cap 16 checks');
  }

  const result = await buildPromise;
  assert.equal(maxInFlight, 3);
  assert.equal(calls.length, 16);
  assert.deepEqual(calls.map((c) => c.index), Array.from({ length: 16 }, (_, i) => i));
  assert.equal(result.checkedCount, 16);
  assert.equal(result.liveCount, 0);
  assert.equal(result.category, 'world');
  assert.equal(result.fallback, 'no-live');
  assert.equal(result.notice, "No World News channels are live right now — they'll start automatically when live.");
  // Wall filled with top-ranked non-live checked candidates.
  assert.deepEqual(snapshotIds(result).slice(0, 5), ['w-00', 'w-01', 'w-02', 'w-03', null]);
  assert.ok(result.wall.slots.slice(4).every((s) => s === null));
});

test('buildPreset: default concurrency is 4 and launching stops as soon as 4 live are known', async () => {
  const channels = worldFixture(18);
  const { calls, fn } = manualChecker();
  const buildPromise = buildPreset({ preset: 'world', channels, checkLive: fn });
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.map((c) => c.index), [0, 1, 2, 3]);

  // Each completed lookup frees a slot for the next candidate until 4 are live.
  calls[0].resolve({ status: 'live', videoId: 'v0' });
  await flush();
  assert.deepEqual(calls.map((c) => c.index), [0, 1, 2, 3, 4]);

  calls[1].resolve({ status: 'live', videoId: 'v1' });
  await flush();
  assert.deepEqual(calls.map((c) => c.index), [0, 1, 2, 3, 4, 5]);

  calls[2].resolve({ status: 'live', videoId: 'v2' });
  await flush();
  assert.deepEqual(calls.map((c) => c.index), [0, 1, 2, 3, 4, 5, 6]);

  // 4th live result -> finish immediately; no new lookups are launched.
  calls[3].resolve({ status: 'live', videoId: 'v3' });
  const result = await buildPromise;
  assert.equal(calls.length, 7);
  assert.equal(result.liveCount, 4);
  assert.equal(result.checkedCount, 4);
  assert.equal(result.notice, null);
  assert.equal(result.fallback, null);
  assert.deepEqual(snapshotIds(result).slice(0, 4), ['w-00', 'w-01', 'w-02', 'w-03']);

  // The still-pending checks (indices 4, 5, 6) may still finish as live: ignored.
  calls[4].resolve({ status: 'live' });
  calls[5].resolve({ status: 'live' });
  calls[6].resolve({ status: 'live' });
  await flush();
  assert.equal(calls.length, 7);
  assert.equal(result.liveCount, 4);
  assert.equal(result.checkedCount, 4);
  assert.deepEqual(snapshotIds(result).slice(0, 4), ['w-00', 'w-01', 'w-02', 'w-03']);
});

test('buildPreset: errors and rejections count as non-live fillers in rank order', async () => {
  const channels = [
    ch('b1', { name: 'B1', categories: ['business'], ranks: { business: 1 } }),
    ch('b2', { name: 'B2', categories: ['business'], ranks: { business: 2 } }),
    ch('b3', { name: 'B3', categories: ['business'], ranks: { business: 3 } }),
    ch('b4', { name: 'B4', categories: ['business'], ranks: { business: 4 } }),
    ch('b5', { name: 'B5', categories: ['business'], ranks: { business: 5 } }),
    ch('b6', { name: 'B6', categories: ['business'], ranks: { business: 6 } }),
  ];
  const reported = [];
  const checkLive = (channel, index) => {
    if (index === 0) return Promise.resolve({ status: 'offline' });
    if (index === 1) return Promise.resolve({ status: 'error', message: 'boom' });
    if (index === 2) return Promise.resolve({ status: 'live' });
    if (index === 3) return Promise.reject(new Error('network down'));
    if (index === 4) return Promise.resolve({ status: 'live' });
    if (index === 5) return Promise.resolve({ status: 'live' });
    throw new Error('unexpected index');
  };
  const result = await buildPreset({
    preset: 'business',
    channels,
    checkLive,
    concurrency: 2,
    onResult: (channel, res) => reported.push([channel.id, res.status]),
  });

  assert.equal(result.liveCount, 3);
  assert.equal(result.checkedCount, 6);
  assert.equal(result.fallback, null);
  assert.equal(result.notice, null);
  assert.equal(result.category, 'business');
  // Live in rank order: b3, b5, b6; remaining slot = highest-ranked non-live checked: b1.
  assert.deepEqual(snapshotIds(result), ['b3', 'b5', 'b6', 'b1', ...new Array(12).fill(null)]);
  assert.deepEqual(reported.sort(), [
    ['b1', 'offline'],
    ['b2', 'error'],
    ['b3', 'live'],
    ['b4', 'error'],
    ['b5', 'live'],
    ['b6', 'live'],
  ]);
});

test('buildPreset: synchronous throws from checkLive and onResult are contained', async () => {
  const channels = worldFixture(8);
  const checkLive = (channel, index) => {
    if (index === 0) throw new Error('sync explosion');
    if (index === 1) return Promise.resolve({ status: 'live' });
    if (index === 2) return Promise.resolve(); // malformed result -> error
    return Promise.resolve({ status: 'live' });
  };
  const result = await buildPreset({
    preset: 'world',
    channels,
    checkLive,
    onResult: () => {
      throw new Error('onResult exploded');
    },
  });
  assert.equal(result.liveCount, 4);
  assert.equal(result.fallback, null);
  assert.deepEqual(snapshotIds(result).slice(0, 4), ['w-01', 'w-03', 'w-04', 'w-05']);
});

test('buildPreset: async rejection from onResult is swallowed', async () => {
  const channels = worldFixture(3);
  let calls = 0;
  const result = await buildPreset({
    preset: 'world',
    channels,
    checkLive: async () => ({ status: 'live' }),
    onResult: async () => {
      calls++;
      throw new Error('async onResult failure');
    },
  });
  await flush();
  assert.equal(calls, 3);
  assert.equal(result.liveCount, 3);
});

test('buildPreset: zero live for world/business/sports builds offline fillers with exact notices', async () => {
  const cases = [
    ['world', 'world', "No World News channels are live right now — they'll start automatically when live."],
    ['business', 'business', "No Business channels are live right now — they'll start automatically when live."],
    ['sports', 'sports', "No Sports channels are live right now — they'll start automatically when live."],
  ];
  for (const [preset, category, notice] of cases) {
    const channels = Array.from({ length: 6 }, (_, i) =>
      ch(`${category}-${i}`, {
        name: `${category} ${i}`,
        country: 'US',
        categories: [category],
        ranks: { [category]: 6 - i }, // reverse id order so rank order is p5..p0
      }),
    );
    let checked = 0;
    const result = await buildPreset({
      preset,
      channels,
      checkLive: async () => {
        checked++;
        return { status: 'offline' };
      },
    });
    assert.equal(result.notice, notice);
    assert.equal(result.fallback, 'no-live');
    assert.equal(result.category, category);
    assert.equal(result.preset, preset);
    assert.equal(result.liveCount, 0);
    assert.equal(result.checkedCount, 6);
    assert.equal(result.needsCountry, false);
    assert.equal(checked, 6);
    // Top 4 by category rank: ${category}-5 (rank 1) .. ${category}-2 (rank 4).
    assert.deepEqual(snapshotIds(result).slice(0, 5), [
      `${category}-5`,
      `${category}-4`,
      `${category}-3`,
      `${category}-2`,
      null,
    ]);
  }
});

test('buildPreset: empty candidate list yields four empty slots and zero-live notice', async () => {
  for (const [preset, category, label] of [
    ['world', 'world', 'World News'],
    ['business', 'business', 'Business'],
    ['sports', 'sports', 'Sports'],
  ]) {
    let called = 0;
    const result = await buildPreset({
      preset,
      channels: [ch('bd-news', { categories: ['news'], country: 'BD', ranks: { news: 1 } })],
      checkLive: async () => {
        called++;
        return { status: 'live' };
      },
    });
    assert.equal(called, 0);
    assert.equal(result.wall.layout, 'focus-4');
    assert.equal(result.wall.slots.length, 16);
    assert.ok(result.wall.slots.every((s) => s === null));
    assert.equal(result.wall.selected, 0);
    assert.equal(result.wall.expanded, null);
    assert.equal(result.wall.unmuted, null);
    assert.equal(result.notice, `No ${label} channels are live right now — they'll start automatically when live.`);
    assert.equal(result.liveCount, 0);
    assert.equal(result.checkedCount, 0);
    assert.equal(result.fallback, 'no-live');
    assert.equal(result.category, category);
    assert.equal(result.preset, preset);
  }
});

test('buildPreset: local without a home country asks for a country and does not check anything', async () => {
  let called = 0;
  for (const homeCountry of [null, undefined, '']) {
    const result = await buildPreset({
      preset: 'local',
      channels: fixture,
      homeCountry,
      checkLive: async () => {
        called++;
        return { status: 'live' };
      },
    });
    assert.deepEqual(result, {
      wall: null,
      notice: 'Choose a country for Local News',
      needsCountry: true,
      liveCount: 0,
      checkedCount: 0,
      fallback: null,
      category: 'news',
      preset: 'local',
    });
  }
  assert.equal(called, 0);
});

test('buildPreset: local selects country === homeCountry with news category only', async () => {
  const channels = [
    ch('bd-news-1', { name: 'BD One', country: 'BD', categories: ['news'], ranks: { news: 1 } }),
    ch('bd-news-2', { name: 'BD Two', country: 'BD', categories: ['news', 'world'], ranks: { news: 2, world: 1 } }),
    ch('bd-news-3', { name: 'BD Three', country: 'BD', categories: ['news'], ranks: { news: 3 } }),
    ch('bd-world', { name: 'BD World', country: 'BD', categories: ['world'], ranks: { world: 2 } }),
    ch('gb-news', { name: 'GB One', country: 'GB', categories: ['news'], ranks: { news: 1 } }),
    ch('bd-news-4', { name: 'BD Four', country: 'BD', categories: ['news'], ranks: { news: 4 } }),
  ];
  const calls = [];
  const result = await buildPreset({
    preset: 'local',
    channels,
    homeCountry: 'BD',
    checkLive: async (channel, index) => {
      calls.push([channel.id, index]);
      return { status: 'live' };
    },
  });
  assert.deepEqual(calls, [['bd-news-1', 0], ['bd-news-2', 1], ['bd-news-3', 2], ['bd-news-4', 3]]);
  assert.equal(result.category, 'news');
  assert.equal(result.preset, 'local');
  assert.equal(result.fallback, null);
  assert.equal(result.notice, null);
  assert.equal(result.needsCountry, false);
  assert.equal(result.liveCount, 4);
  assert.deepEqual(snapshotIds(result).slice(0, 4), ['bd-news-1', 'bd-news-2', 'bd-news-3', 'bd-news-4']);
  // Snapshot keeps nameBn and the official source shape.
  assert.equal(result.wall.slots[0].nameBn, null);
  assert.deepEqual(result.wall.slots[0].source, { type: 'youtubeChannel', channelId: channels[0].source.channelId });
});

test('buildPreset: local uses offline fillers when fewer than 4 local channels are live', async () => {
  const channels = [
    ch('bd-1', { country: 'BD', categories: ['news'], ranks: { news: 1 }, nameBn: 'বিডি ১' }),
    ch('bd-2', { country: 'BD', categories: ['news'], ranks: { news: 2 } }),
    ch('bd-3', { country: 'BD', categories: ['news'], ranks: { news: 3 } }),
    ch('world-1', { country: 'US', categories: ['world'], ranks: { world: 1 } }),
  ];
  const result = await buildPreset({
    preset: 'local',
    channels,
    homeCountry: 'BD',
    checkLive: async (channel) => (channel.id === 'bd-2' ? { status: 'live' } : { status: 'offline' }),
  });
  assert.equal(result.liveCount, 1);
  assert.equal(result.checkedCount, 3);
  assert.equal(result.fallback, null);
  assert.equal(result.notice, null);
  assert.equal(result.category, 'news');
  // Live first, then highest-ranked non-live checked. World channel never checked/used.
  assert.deepEqual(snapshotIds(result), ['bd-2', 'bd-1', 'bd-3', null, ...new Array(12).fill(null)]);
  assert.equal(result.wall.slots[0].nameBn, null);
  assert.equal(result.wall.slots[1].nameBn, 'বিডি ১');
});

test('buildPreset: local uncovered country falls back to World News with notice (world live)', async () => {
  const channels = [
    ch('us-news', { country: 'US', categories: ['news'], ranks: { news: 1 } }),
    ch('world-a', { country: 'GB', categories: ['world'], ranks: { world: 2 } }),
    ch('world-b', { country: 'QA', categories: ['world'], ranks: { world: 1 } }),
    ch('world-c', { country: 'US', categories: ['world'], ranks: { world: 3 } }),
  ];
  const calls = [];
  const result = await buildPreset({
    preset: 'local',
    channels,
    homeCountry: 'FR',
    countryLabel: 'France',
    checkLive: async (channel, index) => {
      calls.push([channel.id, index]);
      return channel.id === 'world-b' || channel.id === 'world-c' ? { status: 'live' } : { status: 'offline' };
    },
  });
  assert.deepEqual(calls, [['world-b', 0], ['world-a', 1], ['world-c', 2]]);
  assert.equal(result.notice, 'No local channels for France yet — showing World News instead.');
  assert.equal(result.fallback, 'uncovered');
  assert.equal(result.category, 'world');
  assert.equal(result.preset, 'local');
  assert.equal(result.needsCountry, false);
  assert.equal(result.liveCount, 2);
  assert.equal(result.checkedCount, 3);
  // World live in rank order (world-b rank 1, world-c rank 3), then world offline filler world-a.
  assert.deepEqual(snapshotIds(result).slice(0, 4), ['world-b', 'world-c', 'world-a', null]);

  // Without countryLabel the code is used.
  const noLabel = await buildPreset({
    preset: 'local',
    channels,
    homeCountry: 'FR',
    checkLive: async (channel) => (channel.id === 'world-b' ? { status: 'live' } : { status: 'offline' }),
  });
  assert.equal(noLabel.notice, 'No local channels for FR yet — showing World News instead.');
  assert.equal(noLabel.fallback, 'uncovered');
  assert.equal(noLabel.category, 'world');
});

test('buildPreset: local uncovered fallback with zero live World appends the zero-live suffix', async () => {
  const channels = [
    ch('us-news', { country: 'US', categories: ['news'], ranks: { news: 1 } }),
    ch('world-a', { country: 'GB', categories: ['world'], ranks: { world: 1 } }),
    ch('world-b', { country: 'QA', categories: ['world'], ranks: { world: 2 } }),
  ];
  const result = await buildPreset({
    preset: 'local',
    channels,
    homeCountry: 'BD', // not covered: there are no BD channels at all
    countryLabel: 'Bangladesh',
    checkLive: async () => ({ status: 'offline' }),
  });
  assert.equal(
    result.notice,
    "No local channels for Bangladesh yet — showing World News instead. No World News channels are live right now — they'll start automatically when live.",
  );
  assert.equal(result.fallback, 'uncovered');
  assert.equal(result.category, 'world');
  assert.equal(result.liveCount, 0);
  assert.equal(result.checkedCount, 2);
  // World offline fillers are used in the wall.
  assert.deepEqual(snapshotIds(result).slice(0, 3), ['world-a', 'world-b', null]);
});

test('buildPreset: local zero live falls back to World News with notice (world live)', async () => {
  const channels = [
    ch('bd-1', { country: 'BD', categories: ['news'], ranks: { news: 1 } }),
    ch('bd-2', { country: 'BD', categories: ['news'], ranks: { news: 2 } }),
    ch('world-1', { country: 'GB', categories: ['world'], ranks: { world: 1 } }),
    ch('world-2', { country: 'QA', categories: ['world'], ranks: { world: 2 } }),
  ];
  const calls = [];
  const result = await buildPreset({
    preset: 'local',
    channels,
    homeCountry: 'BD',
    checkLive: async (channel, index) => {
      calls.push([channel.id, index]);
      return channel.id === 'world-2' ? { status: 'live' } : { status: 'offline' };
    },
  });
  // Local candidates checked first (ranks 0,1), then World candidates re-indexed 0,1.
  assert.deepEqual(calls, [['bd-1', 0], ['bd-2', 1], ['world-1', 0], ['world-2', 1]]);
  assert.equal(result.notice, 'No local channels are live right now — showing World News instead.');
  assert.equal(result.fallback, 'no-live');
  assert.equal(result.category, 'world');
  assert.equal(result.preset, 'local');
  assert.equal(result.liveCount, 1);
  assert.equal(result.checkedCount, 2); // counts for the World build actually used
  // No local offline channels as fillers: World live world-2, filler world-1.
  assert.deepEqual(snapshotIds(result).slice(0, 3), ['world-2', 'world-1', null]);
});

test('buildPreset: local zero live and World zero live appends the World zero-live suffix', async () => {
  const channels = [
    ch('bd-1', { country: 'BD', categories: ['news'], ranks: { news: 1 } }),
    ch('world-1', { country: 'GB', categories: ['world'], ranks: { world: 1 } }),
    ch('world-2', { country: 'US', categories: ['world'], ranks: { world: 2 } }),
  ];
  const result = await buildPreset({
    preset: 'local',
    channels,
    homeCountry: 'BD',
    checkLive: async (channel) => {
      if (channel.id === 'bd-1') throw new Error('local lookup broke');
      return { status: 'error' };
    },
  });
  assert.equal(
    result.notice,
    "No local channels are live right now — showing World News instead. No World News channels are live right now — they'll start automatically when live.",
  );
  assert.equal(result.fallback, 'no-live');
  assert.equal(result.category, 'world');
  assert.equal(result.liveCount, 0);
  assert.equal(result.checkedCount, 2);
  assert.deepEqual(snapshotIds(result).slice(0, 3), ['world-1', 'world-2', null]);
});

test('buildPreset: local fallback also respects the cap, target and concurrency for the World build', async () => {
  const local = Array.from({ length: 3 }, (_, i) =>
    ch(`local-${i}`, { country: 'BD', categories: ['news'], ranks: { news: i + 1 } }),
  );
  const world = worldFixture(20);
  const { calls, fn } = manualChecker();
  const buildPromise = buildPreset({
    preset: 'local',
    channels: [...local, ...world],
    homeCountry: 'BD',
    checkLive: fn,
    concurrency: 4,
    cap: 5,
    target: 2,
  });
  // Local candidates launched first.
  assert.deepEqual(calls.map((c) => c.channel.id), ['local-0', 'local-1', 'local-2']);
  calls[0].resolve({ status: 'offline' });
  calls[1].resolve({ status: 'offline' });
  calls[2].resolve({ status: 'offline' });
  await flush();
  // Local build finished with zero live; World build starts (cap 5, concurrency 4, target 2).
  assert.deepEqual(calls.slice(3).map((c) => c.channel.id), ['w-00', 'w-01', 'w-02', 'w-03']);
  // First live (w-01) frees a slot: the 5th and final World candidate within cap launches.
  calls[4].resolve({ status: 'live' });
  await flush();
  assert.deepEqual(calls.slice(3).map((c) => c.channel.id), ['w-00', 'w-01', 'w-02', 'w-03', 'w-04']);
  // Second live (w-00) reaches target 2 -> stop immediately.
  calls[3].resolve({ status: 'live' });
  const result = await buildPromise;
  assert.equal(result.fallback, 'no-live');
  assert.equal(result.category, 'world');
  assert.equal(result.liveCount, 2);
  assert.equal(result.checkedCount, 2); // counts for the World build: w-01, w-00
  assert.equal(calls.length, 8); // 3 local + 5 world (cap)
  // Slots: 2 live (w-00, w-01); no World non-live has completed yet, so slots stay empty.
  assert.deepEqual(snapshotIds(result).slice(0, 4), ['w-00', 'w-01', null, null]);

  // Late World results must not change the result or trigger further checks.
  calls[5].resolve({ status: 'live' });
  calls[6].resolve({ status: 'offline' });
  calls[7].resolve({ status: 'live' });
  await flush();
  assert.equal(result.liveCount, 2);
  assert.equal(result.checkedCount, 2);
  assert.deepEqual(snapshotIds(result).slice(0, 4), ['w-00', 'w-01', null, null]);
  assert.equal(calls.length, 8, 'World build never checks more than cap candidates');
});

test('buildPreset: target parameter controls early stop; slots still hold up to 4', async () => {
  const channels = worldFixture(6);
  const calls = [];
  const result = await buildPreset({
    preset: 'world',
    channels,
    cap: 3,
    target: 1,
    checkLive: async (channel, index) => {
      calls.push(channel.id);
      return index === 1 ? { status: 'live' } : { status: 'offline' };
    },
  });
  assert.deepEqual(calls, ['w-00', 'w-01', 'w-02']);
  // target 1 reached with index 1; index 2 (launched in the first wave) is still
  // pending and ignored when it settles later as offline.
  assert.equal(result.liveCount, 1);
  assert.equal(result.checkedCount, 2);
  assert.deepEqual(snapshotIds(result).slice(0, 4), ['w-01', 'w-00', null, null]);
});

test('buildPreset: local focus-6 pins the focus channel in slot 0 and fills 5 ranked live channels', async () => {
  const channels = [
    ch('somoy-tv', { country: 'BD', categories: ['news'], ranks: { news: 1 } }),
    ch('jamuna-tv', { country: 'BD', categories: ['news'], ranks: { news: 2 } }),
    ch('channel-24', { country: 'BD', categories: ['news'], ranks: { news: 3 } }),
    ch('dbc-news', { country: 'BD', categories: ['news'], ranks: { news: 4 } }),
    ch('ntv-live', { country: 'BD', categories: ['news'], ranks: { news: 5 } }),
    ch('rtv-live', { country: 'BD', categories: ['news'], ranks: { news: 6 } }),
    ch('channel-one-news', { country: 'BD', categories: ['news'], ranks: { news: 12 } }),
  ];
  const result = await buildPreset({
    preset: 'local',
    channels,
    homeCountry: 'BD',
    checkLive: async () => ({ status: 'live' }),
    layout: 'focus-6',
    slotCount: 6,
    target: 6,
    focusChannelId: 'channel-one-news',
  });
  assert.equal(result.wall.layout, 'focus-6');
  assert.deepEqual(snapshotIds(result).slice(0, 7), [
    'channel-one-news',
    'somoy-tv',
    'jamuna-tv',
    'channel-24',
    'dbc-news',
    'ntv-live',
    null,
  ]);
});

test('buildPreset: local focus-6 keeps the focus channel in slot 0 even when it is offline', async () => {
  const channels = [
    ch('somoy-tv', { country: 'BD', categories: ['news'], ranks: { news: 1 } }),
    ch('jamuna-tv', { country: 'BD', categories: ['news'], ranks: { news: 2 } }),
    ch('channel-24', { country: 'BD', categories: ['news'], ranks: { news: 3 } }),
    ch('dbc-news', { country: 'BD', categories: ['news'], ranks: { news: 4 } }),
    ch('ntv-live', { country: 'BD', categories: ['news'], ranks: { news: 5 } }),
    ch('rtv-live', { country: 'BD', categories: ['news'], ranks: { news: 6 } }),
    ch('channel-one-news', { country: 'BD', categories: ['news'], ranks: { news: 12 } }),
  ];
  const result = await buildPreset({
    preset: 'local',
    channels,
    homeCountry: 'BD',
    checkLive: async (channel) => (channel.id === 'channel-one-news' ? { status: 'offline' } : { status: 'live' }),
    layout: 'focus-6',
    slotCount: 6,
    target: 6,
    focusChannelId: 'channel-one-news',
  });
  assert.equal(result.wall.layout, 'focus-6');
  assert.deepEqual(snapshotIds(result).slice(0, 7), [
    'channel-one-news',
    'somoy-tv',
    'jamuna-tv',
    'channel-24',
    'dbc-news',
    'ntv-live',
    null,
  ]);
});

test('buildPreset: BD local focus-6 uses the preferred six-channel lineup', async () => {
  const channels = [
    ch('channel-one-news', { country: 'BD', categories: ['news'], ranks: { news: 12 } }),
    ch('somoy-tv', { country: 'BD', categories: ['news'], ranks: { news: 1 } }),
    ch('jamuna-tv', { country: 'BD', categories: ['news'], ranks: { news: 2 } }),
    ch('channel-24', { country: 'BD', categories: ['news'], ranks: { news: 3 } }),
    ch('dbc-news', { country: 'BD', categories: ['news'], ranks: { news: 4 } }),
    ch('ntv-live', { country: 'BD', categories: ['news'], ranks: { news: 5 } }),
    ch('news24-live', { country: 'BD', categories: ['news'], ranks: { news: 11 } }),
    ch('star-news', { country: 'BD', categories: ['news'], ranks: { news: 16 } }),
  ];
  const result = await buildPreset({
    preset: 'local',
    channels,
    homeCountry: 'BD',
    checkLive: async () => ({ status: 'live' }),
    concurrency: 1,
    layout: 'focus-6',
    slotCount: 6,
    target: 6,
    focusChannelId: 'channel-one-news',
  });
  assert.equal(result.wall.layout, 'focus-6');
  assert.deepEqual(snapshotIds(result).slice(0, 7), [
    'channel-one-news',
    'somoy-tv',
    'jamuna-tv',
    'channel-24',
    'dbc-news',
    'star-news',
    null,
  ]);
});

test('buildPreset: BD local focus-6 falls back to News 24 before other ranked channels', async () => {
  const channels = [
    ch('channel-one-news', { country: 'BD', categories: ['news'], ranks: { news: 12 } }),
    ch('somoy-tv', { country: 'BD', categories: ['news'], ranks: { news: 1 } }),
    ch('jamuna-tv', { country: 'BD', categories: ['news'], ranks: { news: 2 } }),
    ch('channel-24', { country: 'BD', categories: ['news'], ranks: { news: 3 } }),
    ch('dbc-news', { country: 'BD', categories: ['news'], ranks: { news: 4 } }),
    ch('ntv-live', { country: 'BD', categories: ['news'], ranks: { news: 5 } }),
    ch('news24-live', { country: 'BD', categories: ['news'], ranks: { news: 11 } }),
    ch('star-news', { country: 'BD', categories: ['news'], ranks: { news: 16 } }),
  ];
  const result = await buildPreset({
    preset: 'local',
    channels,
    homeCountry: 'BD',
    checkLive: async (channel) => (channel.id === 'star-news' ? { status: 'offline' } : { status: 'live' }),
    concurrency: 1,
    layout: 'focus-6',
    slotCount: 6,
    target: 6,
    focusChannelId: 'channel-one-news',
  });
  assert.deepEqual(snapshotIds(result).slice(0, 7), [
    'channel-one-news',
    'somoy-tv',
    'jamuna-tv',
    'channel-24',
    'dbc-news',
    'news24-live',
    null,
  ]);
});

test('buildPreset: local news for other countries keeps top-ranked channels', async () => {
  const channels = [
    ch('in-three', { country: 'IN', categories: ['news'], ranks: { news: 3 } }),
    ch('in-one', { country: 'IN', categories: ['news'], ranks: { news: 1 } }),
    ch('in-two', { country: 'IN', categories: ['news'], ranks: { news: 2 } }),
    ch('in-four', { country: 'IN', categories: ['news'], ranks: { news: 4 } }),
  ];
  const result = await buildPreset({
    preset: 'local',
    channels,
    homeCountry: 'IN',
    checkLive: async () => ({ status: 'live' }),
    concurrency: 1,
    layout: 'focus-6',
    slotCount: 6,
    target: 6,
  });
  assert.deepEqual(snapshotIds(result).slice(0, 4), ['in-one', 'in-two', 'in-three', 'in-four']);
});
