// Resolves a YouTube channel source to its current live video ID,
// with an async cache adapter, stale-on-error fallback, and force rate limit.

import { parseLivePage, sourceKey } from './youtube.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const HEADERS = {
  'user-agent': USER_AGENT,
  'accept-language': 'en-US,en;q=0.9',
};
const LOOKUP_FAILED = 'YouTube lookup failed';

export const RESOLVER_DEFAULTS = {
  ttl: { live: 180_000, offline: 60_000, error: 20_000 },
  staleMs: 30 * 60_000,
  forceCooldownMs: 30_000,
  fetchTimeoutMs: 10_000,
};

function memoryCache() {
  const entries = new Map();
  return {
    async get(key) {
      return entries.has(key) ? entries.get(key) : null;
    },
    async set(key, entry) {
      entries.set(key, entry);
    },
  };
}

function isCacheEntry(entry) {
  return (
    !!entry &&
    typeof entry === 'object' &&
    !!entry.result &&
    typeof entry.result === 'object' &&
    typeof entry.result.status === 'string' &&
    typeof entry.expiresAt === 'number' &&
    Number.isFinite(entry.expiresAt)
  );
}

export function createResolver(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const now = options.now || Date.now;
  const ttl = { ...RESOLVER_DEFAULTS.ttl, ...(options.ttl || {}) };
  const staleMs = options.staleMs ?? RESOLVER_DEFAULTS.staleMs;
  const forceCooldownMs = options.forceCooldownMs ?? RESOLVER_DEFAULTS.forceCooldownMs;
  const fetchTimeoutMs = options.fetchTimeoutMs ?? RESOLVER_DEFAULTS.fetchTimeoutMs;
  const cache = options.cache || memoryCache();
  // Shared cache retention is the stale window so lastSuccess survives TTL expiry.
  const cacheTtlSeconds = Math.max(1, Math.ceil(staleMs / 1000));

  const inFlight = new Map(); // key -> Promise<Result>
  const handleToChannel = new Map(); // handle -> channelId

  async function cacheGet(key) {
    try {
      const entry = await cache.get(key);
      return isCacheEntry(entry) ? entry : null;
    } catch {
      return null;
    }
  }

  async function cacheSet(key, entry) {
    try {
      await cache.set(key, entry, cacheTtlSeconds);
    } catch {
      // Best-effort cache: a failed write must never break resolution.
    }
  }

  async function lookup(source) {
    let url;
    if (source.type === 'youtubeChannel' && source.handle) {
      const known = handleToChannel.get(source.handle);
      const handlePath = source.handle.startsWith('/') ? source.handle : `/${source.handle}`;
      url = known
        ? `https://www.youtube.com/channel/${known}/live?hl=en&gl=BD`
        : `https://www.youtube.com${handlePath}/live?hl=en&gl=BD`;
    } else {
      url = `https://www.youtube.com/channel/${source.channelId}/live?hl=en&gl=BD`;
    }

    const res = await fetchImpl(url, {
      headers: HEADERS,
      redirect: 'follow',
      signal: AbortSignal.timeout(fetchTimeoutMs),
    });
    if (!res.ok) throw new Error(`YouTube returned ${res.status}`);
    const page = parseLivePage(await res.text());

    if (page.status === 'live') {
      if (source.handle && page.channelId) handleToChannel.set(source.handle, page.channelId);
      return { status: 'live', videoId: page.videoId };
    }
    if (page.status === 'offline') {
      if (source.handle && page.channelId) handleToChannel.set(source.handle, page.channelId);
      return { status: 'offline' };
    }
    throw new Error('Unrecognised YouTube page');
  }

  async function refresh(key, source, prev, lastForcedAt) {
    let outcome;
    try {
      outcome = await lookup(source);
    } catch {
      const t = now();
      const lastSuccess = prev && prev.lastSuccess ? prev.lastSuccess : null;
      if (lastSuccess && t - lastSuccess.at <= staleMs) {
        outcome = { status: 'live', videoId: lastSuccess.videoId, stale: true };
      } else {
        outcome = { status: 'error', message: LOOKUP_FAILED };
      }
      await cacheSet(key, {
        result: outcome,
        expiresAt: t + ttl.error,
        lastForcedAt,
        lastSuccess,
      });
      return { ...outcome };
    }

    const t = now();
    const base = prev || { lastForcedAt: 0, lastSuccess: null };
    if (outcome.status === 'live') {
      await cacheSet(key, {
        result: outcome,
        expiresAt: t + ttl.live,
        lastForcedAt,
        lastSuccess: { videoId: outcome.videoId, at: t },
      });
    } else {
      await cacheSet(key, {
        result: outcome,
        expiresAt: t + ttl.offline,
        lastForcedAt,
        lastSuccess: base.lastSuccess || null,
      });
    }
    return { ...outcome };
  }

  async function resolveKey(key, source, force) {
    const cached = await cacheGet(key);
    const t = now();
    let prev = cached;
    let lastForcedAt = cached && typeof cached.lastForcedAt === 'number' ? cached.lastForcedAt : 0;

    if (cached && cached.expiresAt > t) {
      const cooldownOver = t - (Number.isFinite(lastForcedAt) ? lastForcedAt : 0) >= forceCooldownMs;
      if (!force || !cooldownOver) return { ...cached.result };
      lastForcedAt = t;
      prev = { ...cached, lastForcedAt: t };
    } else if (force) {
      lastForcedAt = t;
      if (cached) prev = { ...cached, lastForcedAt: t };
    }

    return refresh(key, source, prev, lastForcedAt);
  }

  async function resolve(source, { force = false } = {}) {
    if (source.type === 'youtubeVideo') {
      return { status: 'live', videoId: source.videoId };
    }

    const key = sourceKey(source);
    const pending = inFlight.get(key);
    if (pending) return pending;

    const p = resolveKey(key, source, force === true);
    inFlight.set(key, p);
    try {
      return await p;
    } finally {
      if (inFlight.get(key) === p) inFlight.delete(key);
    }
  }

  return { resolve };
}
