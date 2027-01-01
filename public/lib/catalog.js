// Pure catalogue helpers: search, filtering, sorting, and preset building.
// Dependency-free; runs in the browser, Cloudflare Workers, and Node.

export const CATEGORIES = ['news', 'world', 'business', 'sports'];

export const PRESETS = [
  { id: 'local', label: 'Local News', category: 'news' },
  { id: 'world', label: 'World News', category: 'world' },
  { id: 'business', label: 'Business', category: 'business' },
  { id: 'sports', label: 'Sports', category: 'sports' },
];

const PRESET_CATEGORY = { local: 'news', world: 'world', business: 'business', sports: 'sports' };
const CATEGORY_LABEL = { news: 'News', world: 'World News', business: 'Business', sports: 'Sports' };
const MAX_SLOTS = 16;
const FOCUS_SLOTS = 4;

// Curated local-news lineup per country. Channel One stays pinned in slot 0;
// the remaining IDs are tried in this order before other channels by rank.
// News 24 is the first fallback when one of the six preferred channels is out.
const LOCAL_PREFERRED_IDS = Object.freeze({
  BD: Object.freeze([
    'channel-one-news',
    'somoy-tv',
    'jamuna-tv',
    'channel-24',
    'dbc-news',
    'star-news',
    'news24-live',
  ]),
});

const regionNames = new Map();

/** Trim, NFC-normalise and lowercase text for search. Non-strings become ''. */
export function normalizeText(s) {
  if (typeof s !== 'string') return '';
  return s.trim().normalize('NFC').toLowerCase();
}

function entryTexts(entry) {
  if (!entry || typeof entry !== 'object') return [];
  const texts = [entry.name, entry.nameBn];
  if (Array.isArray(entry.aliases)) texts.push(...entry.aliases);
  return texts.filter((t) => typeof t === 'string');
}

/** Case-insensitive, NFC-normalised substring match on name, nameBn and aliases. */
export function matchesQuery(entry, query) {
  const q = normalizeText(query);
  if (!q) return true;
  return entryTexts(entry).some((t) => normalizeText(t).includes(q));
}

function isActiveCategory(category) {
  return typeof category === 'string' && CATEGORIES.includes(category);
}

function rankFor(entry, category) {
  const ranks = entry && entry.ranks;
  if (!ranks || typeof ranks !== 'object') return Infinity;
  if (isActiveCategory(category)) {
    const v = ranks[category];
    if (Number.isInteger(v) && v > 0) return v;
  }
  return Infinity;
}

/** Lowest (best) positive integer rank across all categories, else Infinity. */
export function bestRank(entry) {
  const ranks = entry && entry.ranks;
  if (!ranks || typeof ranks !== 'object') return Infinity;
  let best = Infinity;
  for (const v of Object.values(ranks)) {
    if (Number.isInteger(v) && v > 0 && v < best) best = v;
  }
  return best;
}

function compareText(a, b) {
  const x = typeof a === 'string' ? a : '';
  const y = typeof b === 'string' ? b : '';
  return x < y ? -1 : x > y ? 1 : 0;
}

function compareName(a, b) {
  const an = typeof a?.name === 'string' ? a.name : '';
  const bn = typeof b?.name === 'string' ? b.name : '';
  return an.localeCompare(bn, 'en', { sensitivity: 'base' });
}

/**
 * Stable sort by ranks[category] when category is active and present on the
 * entry, else bestRank; ascending, ties by name then id. Returns a new array.
 */
export function sortByRank(channels, category = null) {
  const list = Array.isArray(channels) ? channels : [];
  const useCategory = isActiveCategory(category);
  return list
    .map((entry, index) => ({
      entry,
      index,
      rank: useCategory && Number.isInteger(entry?.ranks?.[category]) && entry.ranks[category] > 0
        ? entry.ranks[category]
        : bestRank(entry),
    }))
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank < b.rank ? -1 : 1;
      const byName = compareName(a.entry, b.entry);
      if (byName !== 0) return byName;
      const byId = compareText(a.entry?.id, b.entry?.id);
      if (byId !== 0) return byId;
      return a.index - b.index;
    })
    .map((x) => x.entry);
}

/** Combined text search, category and country filter (AND). */
export function matchesFilters(entry, { query = '', category = 'all', country = '' } = {}) {
  if (!entry || typeof entry !== 'object') return false;
  if (!matchesQuery(entry, query)) return false;
  if (category && category !== 'all') {
    if (!Array.isArray(entry.categories) || !entry.categories.includes(category)) return false;
  }
  if (country && entry.country !== country) return false;
  return true;
}

/**
 * Sidebar groups. Favourites are filtered by text search only and are
 * excluded from the main list. Favourites sort by best rank; built-ins sort by
 * the active category's rank when a category chip is active.
 */
export function buildSidebar(channels, { query = '', category = 'all', country = '', favorites = [] } = {}) {
  const list = Array.isArray(channels) ? channels.filter((c) => c && typeof c === 'object') : [];
  const favIds = new Set(Array.isArray(favorites) ? favorites : []);
  const favs = sortByRank(list.filter((c) => favIds.has(c.id) && matchesQuery(c, query)), null);
  const builtins = sortByRank(
    list.filter((c) => matchesFilters(c, { query, category, country }) && !favIds.has(c.id)),
    isActiveCategory(category) ? category : null,
  );
  return { favorites: favs, builtins };
}

/** Custom links filtered by text search on their name only. */
export function customList(custom, query = '') {
  if (!Array.isArray(custom)) return [];
  const q = normalizeText(query);
  return custom.filter((c) => c && typeof c === 'object' && (q === '' || normalizeText(c.name).includes(q)));
}

/** English display name for an ISO 3166-1 alpha-2 country code; code on failure. */
export function countryName(code, locale = 'en') {
  const raw = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(raw)) return raw;
  const loc = typeof locale === 'string' && locale ? locale : 'en';
  try {
    let dn = regionNames.get(loc);
    if (!dn) {
      dn = new Intl.DisplayNames([loc], { type: 'region' });
      regionNames.set(loc, dn);
    }
    const name = dn.of(raw);
    return typeof name === 'string' && name.trim() ? name : raw;
  } catch {
    return raw;
  }
}

/** Unique countries present in the catalogue, sorted by display name. */
export function countries(channels) {
  const codes = new Set();
  for (const entry of Array.isArray(channels) ? channels : []) {
    const code = typeof entry?.country === 'string' ? entry.country.trim().toUpperCase() : '';
    if (/^[A-Z]{2}$/.test(code)) codes.add(code);
  }
  return [...codes]
    .map((code) => ({ code, name: countryName(code) }))
    .sort((a, b) => compareText(a.name.toLowerCase(), b.name.toLowerCase()) || compareText(a.code, b.code));
}

/**
 * Pick the effective home country:
 * - an explicit two-letter override always wins (even if not covered);
 * - otherwise the detected country only if the catalogue has local news for it;
 * - otherwise null.
 */
export function resolveHomeCountry({ override = null, detected = null, channels = [] } = {}) {
  const ov = typeof override === 'string' ? override.trim().toUpperCase() : '';
  if (/^[A-Z]{2}$/.test(ov)) return ov;

  const det = typeof detected === 'string' ? detected.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(det)) return null;
  const list = Array.isArray(channels) ? channels : [];
  const covered = list.some(
    (c) => c && c.country === det && Array.isArray(c.categories) && c.categories.includes('news'),
  );
  return covered ? det : null;
}

function snapshotOf(channel) {
  const src = channel.source && typeof channel.source === 'object' ? channel.source : {};
  let source;
  if (typeof src.channelId === 'string' && src.channelId) {
    source = { type: 'youtubeChannel', channelId: src.channelId };
  } else if (typeof src.handle === 'string' && src.handle) {
    source = { type: 'youtubeChannel', handle: src.handle };
  } else {
    source = { ...src };
  }
  return {
    channelId: channel.id,
    name: channel.name,
    nameBn: typeof channel.nameBn === 'string' && channel.nameBn ? channel.nameBn : null,
    source,
  };
}

function buildFocusWall(liveEntries, fillerEntries, { slotCount = FOCUS_SLOTS, layout = 'focus-4', focusChannelId = null, focusChannel = null } = {}) {
  const slots = new Array(MAX_SLOTS).fill(null);
  const focusEntry = focusChannel || (focusChannelId
    ? [...liveEntries, ...fillerEntries].find((ch) => ch && ch.id === focusChannelId) || null
    : null);
  let ordered;
  if (focusEntry) {
    // Pin the requested focus channel in slot 0 (even if it is currently
    // offline); fill the remaining slots with the top live channels first.
    const restSlots = Math.max(0, slotCount - 1);
    const others = [...liveEntries, ...fillerEntries].filter((ch) => ch && ch.id !== focusEntry.id);
    ordered = [focusEntry, ...others.slice(0, restSlots)];
  } else {
    const chosen = liveEntries.slice(0, slotCount);
    const fillers = fillerEntries.slice(0, Math.max(0, slotCount - chosen.length));
    ordered = [...chosen, ...fillers];
  }
  for (let i = 0; i < ordered.length && i < slotCount; i++) slots[i] = snapshotOf(ordered[i]);
  return { layout, slots, selected: 0, expanded: null, unmuted: null };
}

function normalizeResult(raw) {
  if (raw && typeof raw === 'object' && (raw.status === 'live' || raw.status === 'offline' || raw.status === 'error')) {
    return raw;
  }
  return { status: 'error' };
}

/**
 * Run bounded checks over candidates in rank order. Stops launching as soon
 * as `target` live results are known, and resolves immediately at that point;
 * any checks still in flight finish later only to call onResult. Never
 * rejects because of checkLive or onResult failures.
 */
function runChecks({ candidates, checkLive, concurrency, cap, target, onResult }) {
  const list = candidates.slice(0, Math.max(0, cap));
  const limit = Math.max(1, Math.floor(Number.isFinite(concurrency) && concurrency > 0 ? concurrency : 4));
  const targetLive = Number.isFinite(target) ? Math.max(0, Math.floor(target)) : FOCUS_SLOTS;

  const acceptedLive = []; // { channel, index } in completion order, capped at targetLive
  const nonLive = []; // { channel, index, status } in completion order
  let completedCount = 0;
  let nextIndex = 0;
  let active = 0;
  let done = false;

  const notify = (channel, result) => {
    if (typeof onResult !== 'function') return;
    try {
      const ret = onResult(channel, result);
      if (ret && typeof ret.then === 'function') ret.then(undefined, () => {});
    } catch {
      // onResult errors are swallowed
    }
  };

  return new Promise((resolve) => {
    const finish = () => {
      if (done) return;
      done = true;
      resolve({ acceptedLive, nonLive, checkedCount: completedCount });
    };

    const pump = () => {
      if (done) return;
      while (active < limit && nextIndex < list.length && acceptedLive.length < targetLive) {
        const index = nextIndex++;
        const channel = list[index];
        active++;
        let promise;
        try {
          if (typeof checkLive !== 'function') throw new Error('checkLive is not a function');
          promise = Promise.resolve(checkLive(channel, index));
        } catch (err) {
          promise = Promise.resolve({ status: 'error', message: err && err.message ? err.message : String(err) });
        }
        promise.then(
          (raw) => settle(index, channel, normalizeResult(raw)),
          (err) => settle(index, channel, {
            status: 'error',
            message: err && err.message ? err.message : String(err),
          }),
        );
      }
      if (done) return;
      if (acceptedLive.length >= targetLive || (active === 0 && nextIndex >= list.length)) finish();
    };

    const settle = (index, channel, result) => {
      active--;
      notify(channel, result);
      if (done) return; // late result: reported to onResult, ignored for selection
      completedCount++;
      if (result.status === 'live') {
        acceptedLive.push({ channel, index });
      } else {
        nonLive.push({ channel, index, status: result.status });
      }
      if (acceptedLive.length >= targetLive) {
        finish();
        return;
      }
      pump();
    };

    pump();
  });
}

function prioritizeByIds(candidates, preferredIds) {
  if (!Array.isArray(preferredIds) || preferredIds.length === 0) return candidates;
  const available = new Map();
  for (const candidate of candidates) available.set(candidate.id, candidate);
  const ordered = [];
  const used = new Set();
  for (const id of preferredIds) {
    if (typeof id !== 'string' || used.has(id) || !available.has(id)) continue;
    ordered.push(available.get(id));
    used.add(id);
  }
  for (const candidate of candidates) {
    if (!used.has(candidate.id)) ordered.push(candidate);
  }
  return ordered;
}

async function runCategory({ category, channels, checkLive, concurrency, cap, target, onResult, layout = 'focus-4', slotCount = FOCUS_SLOTS, focusChannelId = null, preferredChannelIds = null }) {
  let candidates = sortByRank(
    (Array.isArray(channels) ? channels : []).filter(
      (c) => c && Array.isArray(c.categories) && c.categories.includes(category),
    ),
    category,
  );
  candidates = prioritizeByIds(candidates, preferredChannelIds);
  let focusChannel = null;
  if (focusChannelId) {
    const i = candidates.findIndex((c) => c && c.id === focusChannelId);
    if (i !== -1) {
      focusChannel = candidates[i];
      if (i > 0) {
        const [picked] = candidates.splice(i, 1);
        candidates.unshift(picked);
      }
    }
  }
  const { acceptedLive, nonLive, checkedCount } = await runChecks({
    candidates,
    checkLive,
    concurrency,
    cap,
    target,
    onResult,
  });
  const liveChannels = acceptedLive.slice().sort((a, b) => a.index - b.index).map((x) => x.channel);
  const fillerChannels = nonLive.slice().sort((a, b) => a.index - b.index).map((x) => x.channel);
  const liveCount = liveChannels.length;
  const wall = buildFocusWall(liveChannels, fillerChannels, { slotCount, layout, focusChannelId, focusChannel });
  return { wall, liveCount, checkedCount, category };
}

function zeroLiveNotice(category) {
  return `No ${CATEGORY_LABEL[category] || category} channels are live right now — they'll start automatically when live.`;
}

/**
 * Build a Focus 4 wall for a preset.
 *
 * Returns:
 *   { wall, notice, needsCountry, liveCount, checkedCount, fallback, category, preset }
 * where fallback is null | 'uncovered' | 'no-live' and category is the
 * category actually used for the wall (local falls back to 'world').
 * For fallbacks, liveCount/checkedCount describe the fallback (World) build;
 * checks performed for the first attempt still report through onResult.
 */
export async function buildPreset({
  preset,
  channels,
  homeCountry = null,
  countryLabel = null,
  checkLive,
  concurrency = 4,
  cap = 16,
  target = 4,
  onResult,
  layout = 'focus-4',
  slotCount = FOCUS_SLOTS,
  focusChannelId = null,
} = {}) {
  const list = Array.isArray(channels) ? channels : [];
  const name = typeof preset === 'string' && PRESET_CATEGORY[preset] ? preset : 'world';

  if (name === 'local') {
    const home = typeof homeCountry === 'string' ? homeCountry.trim().toUpperCase() : '';
    if (!home) {
      return {
        wall: null,
        notice: 'Choose a country for Local News',
        needsCountry: true,
        liveCount: 0,
        checkedCount: 0,
        fallback: null,
        category: 'news',
        preset: 'local',
      };
    }

    const localCandidates = list.filter(
      (c) => c && c.country === home && Array.isArray(c.categories) && c.categories.includes('news'),
    );

    if (localCandidates.length === 0) {
      // Country not covered: show World News instead.
      const world = await runCategory({ category: 'world', channels: list, checkLive, concurrency, cap, target, onResult, layout, slotCount, focusChannelId });
      const label = countryLabel || home;
      let notice = `No local channels for ${label} yet — showing World News instead.`;
      if (world.liveCount === 0) notice += ` ${zeroLiveNotice('world')}`;
      return {
        wall: world.wall,
        notice,
        needsCountry: false,
        liveCount: world.liveCount,
        checkedCount: world.checkedCount,
        fallback: 'uncovered',
        category: 'world',
        preset: 'local',
      };
    }

    const local = await runCategory({
      category: 'news',
      channels: localCandidates,
      checkLive,
      concurrency,
      cap,
      target,
      onResult,
      layout,
      slotCount,
      focusChannelId,
      preferredChannelIds: LOCAL_PREFERRED_IDS[home] || null,
    });
    if (local.liveCount > 0) {
      return {
        wall: local.wall,
        notice: null,
        needsCountry: false,
        liveCount: local.liveCount,
        checkedCount: local.checkedCount,
        fallback: null,
        category: 'news',
        preset: 'local',
      };
    }

    // Covered but nothing live: fall back to World News.
    const world = await runCategory({ category: 'world', channels: list, checkLive, concurrency, cap, target, onResult, layout, slotCount, focusChannelId });
    let notice = 'No local channels are live right now — showing World News instead.';
    if (world.liveCount === 0) notice += ` ${zeroLiveNotice('world')}`;
    return {
      wall: world.wall,
      notice,
      needsCountry: false,
      liveCount: world.liveCount,
      checkedCount: world.checkedCount,
      fallback: 'no-live',
      category: 'world',
      preset: 'local',
    };
  }

  const category = PRESET_CATEGORY[name];
  const built = await runCategory({ category, channels: list, checkLive, concurrency, cap, target, onResult, layout, slotCount, focusChannelId });
  if (built.liveCount > 0) {
    return {
      wall: built.wall,
      notice: null,
      needsCountry: false,
      liveCount: built.liveCount,
      checkedCount: built.checkedCount,
      fallback: null,
      category,
      preset: name,
    };
  }
  return {
    wall: built.wall,
    notice: zeroLiveNotice(category),
    needsCountry: false,
    liveCount: 0,
    checkedCount: built.checkedCount,
    fallback: 'no-live',
    category,
    preset: name,
  };
}
