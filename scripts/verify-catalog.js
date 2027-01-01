// Catalogue verification for public/data/channels.json (v2).
//
// Usage: node scripts/verify-catalog.js [--no-network]
//        (npm run verify-catalog)
//
// What it does:
//   1. Offline schema + minimum-count validation (the same rules as
//      test/catalog-data.test.js). Schema/count failures are the ONLY condition
//      that makes this script exit 1.
//   2. With network (default; skipped with --no-network):
//      - resolves every channel's /live page through public/lib/resolver.js at
//        concurrency 4;
//      - fetches every logo URL and warns on non-200 responses;
//      - prints per-channel live/offline/error results grouped by category and
//        country, per-category live counts, per-preset live counts and a launch
//        check (at least 4 live channels in each preset at verification time).
//
// Error handling:
//   Resolver `error` results (timeout, non-200, unrecognised page, network
//   failure) are reported as WARNINGS, never as failures. YouTube may rate-limit
//   or transiently fail from a dev machine, and live/offline state changes over
//   time. Offline channels are expected and fine. Exit code 0 means "catalogue
//   passed schema/count validation"; it does not mean every channel is live.

import { readFile } from 'node:fs/promises';
import { CATEGORIES, countryName } from '../public/lib/catalog.js';
import { createResolver } from '../public/lib/resolver.js';

const CATALOGUE_URL = new URL('../public/data/channels.json', import.meta.url);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const CONCURRENCY = 4;
const LOOKUP_TIMEOUT_MS = 12_000;
const LOGO_TIMEOUT_MS = 12_000;

const ALLOWED_KEYS = new Set(['id', 'name', 'nameBn', 'aliases', 'country', 'categories', 'ranks', 'logo', 'source']);
const REQUIRED_KEYS = ['id', 'name', 'country', 'categories', 'ranks', 'source'];
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COUNTRY = /^[A-Z]{2}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

const PRESETS = [
  { key: 'local', label: 'Local BD (Local News)', match: (c) => c.country === 'BD' && c.categories.includes('news') },
  { key: 'world', label: 'World', match: (c) => c.categories.includes('world') },
  { key: 'business', label: 'Business', match: (c) => c.categories.includes('business') },
  { key: 'sports', label: 'Sports', match: (c) => c.categories.includes('sports') },
];
const LAUNCH_MIN_LIVE = 4;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
const hasCategory = (entry, category) =>
  isPlainObject(entry) && Array.isArray(entry.categories) && entry.categories.includes(category);

// ---------------------------------------------------------------------------
// 1. Offline schema + count validation
// ---------------------------------------------------------------------------

function validateEntry(entry, index) {
  const errors = [];
  const label = isPlainObject(entry) && typeof entry.id === 'string' ? entry.id : `channels[${index}]`;
  if (!isPlainObject(entry)) return [`channels[${index}]: entry must be an object`];

  for (const key of Object.keys(entry)) {
    if (!ALLOWED_KEYS.has(key)) errors.push(`${label}: unexpected field "${key}"`);
  }
  for (const key of REQUIRED_KEYS) {
    if (!(key in entry)) errors.push(`${label}: missing required field "${key}"`);
  }

  if (typeof entry.id !== 'string') errors.push(`${label}: id must be a string`);
  else {
    if (!SLUG.test(entry.id)) errors.push(`${label}: id must be a lowercase slug`);
    if (entry.id.startsWith('custom-')) errors.push(`${label}: id must not start with "custom-"`);
  }

  if (!isNonEmptyString(entry.name)) errors.push(`${label}: name must be a non-empty string`);

  if (typeof entry.country !== 'string' || !COUNTRY.test(entry.country)) {
    errors.push(`${label}: country must be an uppercase ISO 3166-1 alpha-2 code`);
  }

  if (entry.country === 'BD') {
    if (!isNonEmptyString(entry.nameBn)) errors.push(`${label}: nameBn is required for BD entries`);
  } else if ('nameBn' in entry && !isNonEmptyString(entry.nameBn)) {
    errors.push(`${label}: nameBn must be non-empty when present`);
  }

  if ('aliases' in entry) {
    if (!Array.isArray(entry.aliases)) errors.push(`${label}: aliases must be an array`);
    else {
      const seen = new Set();
      for (const alias of entry.aliases) {
        if (!isNonEmptyString(alias)) { errors.push(`${label}: aliases must be non-empty strings`); break; }
        if (seen.has(alias)) errors.push(`${label}: duplicate alias "${alias}"`);
        seen.add(alias);
      }
    }
  }

  if (!Array.isArray(entry.categories)) errors.push(`${label}: categories must be an array`);
  else {
    if (entry.categories.length === 0) errors.push(`${label}: categories must not be empty`);
    if (new Set(entry.categories).size !== entry.categories.length) errors.push(`${label}: duplicate categories`);
    for (const category of entry.categories) {
      if (!CATEGORIES.includes(category)) errors.push(`${label}: unknown category "${category}"`);
    }
  }

  if (!isPlainObject(entry.ranks)) errors.push(`${label}: ranks must be an object`);
  else if (Array.isArray(entry.categories)) {
    const rankKeys = Object.keys(entry.ranks).sort();
    const categoryKeys = [...entry.categories].sort();
    if (rankKeys.join(',') !== categoryKeys.join(',')) {
      errors.push(`${label}: ranks keys [${rankKeys.join(', ')}] must match categories [${categoryKeys.join(', ')}]`);
    }
    for (const category of entry.categories) {
      const rank = entry.ranks[category];
      if (!(typeof rank === 'number' && Number.isInteger(rank) && rank > 0)) {
        errors.push(`${label}: ranks.${category} must be a positive integer`);
      }
    }
  }

  if ('logo' in entry) {
    if (!isNonEmptyString(entry.logo)) errors.push(`${label}: logo must be a non-empty string`);
    else {
      try {
        const url = new URL(entry.logo);
        if (url.protocol !== 'https:') errors.push(`${label}: logo must use https`);
      } catch {
        errors.push(`${label}: logo must be a valid URL`);
      }
    }
  }

  if (!isPlainObject(entry.source)) errors.push(`${label}: source must be an object`);
  else if (entry.source.type === 'youtubeVideo') {
    const keys = Object.keys(entry.source).sort().join(',');
    if (keys !== 'type,videoId') errors.push(`${label}: fixed video source must be { type, videoId }`);
    if (typeof entry.source.videoId !== 'string' || !VIDEO_ID.test(entry.source.videoId)) {
      errors.push(`${label}: source.videoId must be an 11-character YouTube video ID`);
    }
  } else {
    const keys = Object.keys(entry.source).sort().join(',');
    if (keys !== 'channelId,type') errors.push(`${label}: source must be { type, channelId } or { type, videoId }`);
    if (entry.source.type !== 'youtubeChannel') errors.push(`${label}: source.type must be "youtubeChannel" or "youtubeVideo"`);
    if (typeof entry.source.channelId !== 'string' || !CHANNEL_ID.test(entry.source.channelId)) {
      errors.push(`${label}: source.channelId must be a UC... YouTube channel ID`);
    }
  }

  return errors;
}

function validateCatalogue(data) {
  const errors = [];
  if (!isPlainObject(data)) {
    return { errors: ['catalogue root must be a JSON object'], channels: [], stats: null };
  }
  if (data.version !== 2) errors.push(`version must be 2 (got ${JSON.stringify(data.version)})`);
  for (const key of Object.keys(data)) {
    if (key !== 'version' && key !== 'channels') errors.push(`unexpected top-level field "${key}"`);
  }
  if (!Array.isArray(data.channels)) {
    errors.push('channels must be an array');
    return { errors, channels: [], stats: null };
  }
  const channels = data.channels;

  const ids = new Set();
  const names = new Set();
  const channelIds = new Set();
  channels.forEach((entry, index) => {
    const entryErrors = validateEntry(entry, index);
    errors.push(...entryErrors);
    if (!isPlainObject(entry)) return;
    if (typeof entry.id === 'string') {
      if (ids.has(entry.id)) errors.push(`duplicate id: ${entry.id}`);
      ids.add(entry.id);
    }
    if (isNonEmptyString(entry.name)) {
      const nameKey = entry.name.trim().toLowerCase();
      if (names.has(nameKey)) errors.push(`duplicate name: ${entry.name}`);
      names.add(nameKey);
    }
    const channelId = isPlainObject(entry.source) ? entry.source.channelId : null;
    if (typeof channelId === 'string') {
      if (channelIds.has(channelId)) errors.push(`duplicate channelId ${channelId} (${entry.id})`);
      channelIds.add(channelId);
    }
  });

  // Minimum coverage counts (spec §6.1).
  const total = channels.length;
  const byCategory = Object.fromEntries(
    CATEGORIES.map((category) => [category, channels.filter((c) => hasCategory(c, category)).length]),
  );
  const bdNews = channels.filter((c) => isPlainObject(c) && c.country === 'BD' && hasCategory(c, 'news')).length;
  const newsPerCountry = new Map();
  for (const entry of channels) {
    if (!isPlainObject(entry) || !hasCategory(entry, 'news') || typeof entry.country !== 'string') continue;
    newsPerCountry.set(entry.country, (newsPerCountry.get(entry.country) || 0) + 1);
  }
  const newsCountries = [...newsPerCountry.entries()]
    .filter(([, count]) => count >= 3)
    .map(([code]) => code)
    .sort();
  const countries = [...new Set(channels.map((c) => (isPlainObject(c) ? c.country : null)).filter((c) => typeof c === 'string'))].sort();

  if (total < 70) errors.push(`minimum total channels not met: ${total} < 70`);
  if (bdNews < 15) errors.push(`minimum BD news channels not met: ${bdNews} < 15`);
  if (newsCountries.length < 10) {
    errors.push(`minimum countries with >=3 news channels not met: ${newsCountries.length} < 10 (${newsCountries.join(', ')})`);
  } else if (!newsCountries.includes('BD')) {
    errors.push('Bangladesh must be one of the countries with >=3 news channels');
  }
  if (byCategory.world < 12) errors.push(`minimum world channels not met: ${byCategory.world} < 12`);
  if (byCategory.business < 8) errors.push(`minimum business channels not met: ${byCategory.business} < 8`);
  if (byCategory.sports < 8) errors.push(`minimum sports channels not met: ${byCategory.sports} < 8`);

  return {
    errors,
    channels,
    stats: { total, byCategory, bdNews, newsCountries, countries },
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function runPool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function lookupChannel(resolver, channel) {
  try {
    const result = await resolver.resolve(channel.source);
    if (result && result.status === 'live') {
      return { status: 'live', videoId: typeof result.videoId === 'string' ? result.videoId : '' };
    }
    if (result && result.status === 'offline') return { status: 'offline' };
    return { status: 'error', message: result && result.message ? String(result.message) : 'unrecognised lookup result' };
  } catch (err) {
    return { status: 'error', message: err && err.message ? String(err.message) : String(err) };
  }
}

async function probeLogo(url) {
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': UA },
      redirect: 'follow',
      signal: AbortSignal.timeout(LOGO_TIMEOUT_MS),
    });
    try { await res.arrayBuffer(); } catch { /* body consumption is best-effort */ }
    return res.status === 200 ? { ok: true, status: 200 } : { ok: false, status: res.status };
  } catch (err) {
    return { ok: false, status: 0, error: err && err.message ? String(err.message) : String(err) };
  }
}

const say = (line = '') => console.log(line);

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const args = new Set(process.argv.slice(2));
const noNetwork = args.has('--no-network');
if (args.has('--help') || args.has('-h')) {
  console.log('Usage: node scripts/verify-catalog.js [--no-network]');
  process.exit(0);
}

let data;
try {
  data = JSON.parse(await readFile(CATALOGUE_URL, 'utf8'));
} catch (err) {
  console.error(`Catalogue check: FAILED - could not read/parse public/data/channels.json: ${err.message}`);
  process.exit(1);
}

const { errors, channels, stats } = validateCatalogue(data);
if (errors.length > 0) {
  console.error(`Catalogue schema check: FAILED (${errors.length} problem${errors.length === 1 ? '' : 's'})`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

say('Catalogue schema check: OK');
say(`  channels: ${stats.total}`);
say(`  categories: ${CATEGORIES.map((c) => `${c} ${stats.byCategory[c]}`).join(', ')}`);
say(`  Bangladesh news: ${stats.bdNews}`);
say(`  countries: ${stats.countries.length} (>=3 news channels: ${stats.newsCountries.length} - ${stats.newsCountries.join(', ')})`);
say(`  logos present: ${channels.filter((c) => typeof c.logo === 'string').length}/${channels.length}`);

if (noNetwork) {
  say('Network checks skipped (--no-network).');
  process.exit(0);
}

// Network checks --------------------------------------------------------------
const resolver = createResolver();
const resultsById = new Map();

say('');
say(`Checking live status for ${channels.length} channels via resolved /live pages (concurrency ${CONCURRENCY})...`);
const lookups = await runPool(channels, CONCURRENCY, (channel) => lookupChannel(resolver, channel));
channels.forEach((channel, i) => resultsById.set(channel.id, lookups[i]));

say('Probing logo URLs...');
const logoChecks = await runPool(
  channels,
  CONCURRENCY,
  (channel) => (typeof channel.logo === 'string' ? probeLogo(channel.logo) : Promise.resolve({ ok: true, skipped: true })),
);

// Per-channel results grouped by category, then by country --------------------
say('');
say('Per-channel results by category and country:');

const statusOrder = { live: 0, offline: 1, error: 2 };
for (const category of CATEGORIES) {
  const inCategory = channels.filter((c) => c.categories.includes(category));
  const catCounts = { live: 0, offline: 0, error: 0 };
  for (const c of inCategory) catCounts[resultsById.get(c.id).status]++;

  say('');
  say(`== ${category} (${inCategory.length} channels: ${catCounts.live} live, ${catCounts.offline} offline, ${catCounts.error} error) ==`);

  const byCountry = new Map();
  for (const c of inCategory) {
    if (!byCountry.has(c.country)) byCountry.set(c.country, []);
    byCountry.get(c.country).push(c);
  }
  const groups = [...byCountry.entries()]
    .map(([code, list]) => ({
      code,
      list: list.slice().sort((a, b) => a.ranks[category] - b.ranks[category] || a.name.localeCompare(b.name, 'en') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
      bestRank: Math.min(...list.map((c) => c.ranks[category])),
    }))
    .sort((a, b) => a.bestRank - b.bestRank || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));

  for (const group of groups) {
    const gCounts = { live: 0, offline: 0, error: 0 };
    for (const c of group.list) gCounts[resultsById.get(c.id).status]++;
    say(`  ${group.code} - ${countryName(group.code)} (${group.list.length} channel${group.list.length === 1 ? '' : 's'}: ${gCounts.live} live, ${gCounts.offline} offline, ${gCounts.error} error)`);
    for (const c of group.list) {
      const result = resultsById.get(c.id);
      const tag = result.status === 'live' ? 'LIVE' : result.status === 'offline' ? 'OFFLINE' : 'ERROR';
      let line = `    ${tag.padEnd(7)} #${String(c.ranks[category]).padStart(2)}  ${c.name}`;
      if (result.status === 'live') line += `  video=${result.videoId}`;
      if (result.status === 'error') line += `  (${result.message})`;
      say(line);
    }
  }
}

// Summary counts ---------------------------------------------------------------
const perCategory = CATEGORIES.map((category) => {
  const inCategory = channels.filter((c) => c.categories.includes(category));
  const live = inCategory.filter((c) => resultsById.get(c.id).status === 'live').length;
  return { category, live, total: inCategory.length };
});

say('');
say(`Per-category live now: ${perCategory.map((x) => `${x.category} ${x.live}/${x.total}`).join(', ')}`);

say('Per-preset live now:');
let launchOk = true;
for (const preset of PRESETS) {
  const matched = channels.filter(preset.match);
  const live = matched.filter((c) => resultsById.get(c.id).status === 'live').length;
  const ok = live >= LAUNCH_MIN_LIVE;
  if (!ok) launchOk = false;
  say(`  ${preset.label}: ${live}/${matched.length} live - launch check ${ok ? 'PASS' : `WARN (needs >= ${LAUNCH_MIN_LIVE} live)`}`);
}

// Per-country totals -----------------------------------------------------------
const countryRows = new Map();
for (const c of channels) {
  if (!countryRows.has(c.country)) countryRows.set(c.country, { country: c.country, name: countryName(c.country), live: 0, offline: 0, error: 0, total: 0 });
  const row = countryRows.get(c.country);
  row.total++;
  row[resultsById.get(c.id).status]++;
}
const sortedCountries = [...countryRows.values()].sort((a, b) =>
  a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : a.country < b.country ? -1 : a.country > b.country ? 1 : 0,
);
say('');
say('Per-country results (live/offline/error of total):');
for (const row of sortedCountries) {
  say(`  ${row.country} - ${row.name}: ${row.live}/${row.total} live, ${row.offline} offline, ${row.error} error`);
}

// Totals + warnings --------------------------------------------------------------
const totals = { live: 0, offline: 0, error: 0 };
for (const c of channels) totals[resultsById.get(c.id).status]++;
const errorChannels = channels.filter((c) => resultsById.get(c.id).status === 'error');
const logoWarnings = channels
  .map((c, i) => ({ channel: c, check: logoChecks[i] }))
  .filter(({ channel, check }) => typeof channel.logo === 'string' && !check.ok);

say('');
say(`Totals: ${totals.live} live, ${totals.offline} offline, ${totals.error} error (lookup errors are warnings), ${channels.length} channels`);
say(`Logo warnings: ${logoWarnings.length} of ${channels.filter((c) => typeof c.logo === 'string').length}`);

if (errorChannels.length > 0 || logoWarnings.length > 0) {
  say('');
  say('Warnings (not failures):');
  for (const c of errorChannels) {
    say(`  - lookup error: ${c.name} (${c.id}) - ${resultsById.get(c.id).message}`);
  }
  for (const { channel, check } of logoWarnings) {
    const reason = check.status ? `HTTP ${check.status}` : check.error || 'fetch failed';
    say(`  - logo: ${channel.id} ${channel.logo} - ${reason}`);
  }
}

say('');
if (launchOk) {
  say(`Launch check: PASS - each preset has at least ${LAUNCH_MIN_LIVE} live channels right now.`);
} else {
  say(`Launch check: WARNING - at least one preset has fewer than ${LAUNCH_MIN_LIVE} live channels right now (launch check, not a schema failure).`);
}
say('Verification finished: schema OK, exit code 0 (lookup errors and logo warnings do not fail the run).');
