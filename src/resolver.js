// Resolves a YouTube channel source to its current live video ID,
// with an in-memory cache, stale-on-error fallback, and force rate limit.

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

export function createResolver(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const now = options.now || Date.now;
  const ttl = { ...RESOLVER_DEFAULTS.ttl, ...(options.ttl || {}) };
  const staleMs = options.staleMs ?? RESOLVER_DEFAULTS.staleMs;
  const forceCooldownMs = options.forceCooldownMs ?? RESOLVER_DEFAULTS.forceCooldownMs;
  const fetchTimeoutMs = options.fetchTimeoutMs ?? RESOLVER_DEFAULTS.fetchTimeoutMs;

  const cache = new Map(); // key -> { result, expiresAt, lastForcedAt, lastSuccess }
  const inFlight = new Map(); // key -> Promise<Result>
  const handleToChannel = new Map(); // handle -> channelId

  async function lookup(source) {
    let url;
    if (source.type === 'youtubeChannel' && source.handle) {
      const known = handleToChannel.get(source.handle);
      const handlePath = source.handle.startsWith('/') ? source.handle : `/${source.handle}`;
      url = known
        ? `https://www.youtube.com/channel/${known}/live?hl=en`
        : `https://www.youtube.com${handlePath}/live?hl=en`;
    } else {
      url = `https://www.youtube.com/channel/${source.channelId}/live?hl=en`;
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

  async function refresh(key, source) {
    let outcome;
    try {
      outcome = await lookup(source);
    } catch {
      const t = now();
      const prev = cache.get(key);
      if (prev && prev.lastSuccess && t - prev.lastSuccess.at <= staleMs) {
        outcome = { status: 'live', videoId: prev.lastSuccess.videoId, stale: true };
      } else {
        outcome = { status: 'error', message: LOOKUP_FAILED };
      }
      cache.set(key, {
        result: outcome,
        expiresAt: t + ttl.error,
        lastForcedAt: prev ? prev.lastForcedAt : 0,
        lastSuccess: prev ? prev.lastSuccess : null,
      });
      return { ...outcome };
    }

    const t = now();
    const prev = cache.get(key) || { lastForcedAt: 0, lastSuccess: null };
    if (outcome.status === 'live') {
      cache.set(key, {
        result: outcome,
        expiresAt: t + ttl.live,
        lastForcedAt: prev.lastForcedAt,
        lastSuccess: { videoId: outcome.videoId, at: t },
      });
    } else {
      cache.set(key, {
        result: outcome,
        expiresAt: t + ttl.offline,
        lastForcedAt: prev.lastForcedAt,
        lastSuccess: prev.lastSuccess,
      });
    }
    return { ...outcome };
  }

  async function resolve(source, { force = false } = {}) {
    if (source.type === 'youtubeVideo') {
      return { status: 'live', videoId: source.videoId };
    }

    const key = sourceKey(source);
    const pending = inFlight.get(key);
    if (pending) return pending;

    const entry = cache.get(key);
    const t = now();
    if (entry && entry.expiresAt > t) {
      const canForce = force && t - entry.lastForcedAt >= forceCooldownMs;
      if (!canForce) return { ...entry.result };
      entry.lastForcedAt = t;
    }

    const p = refresh(key, source);
    inFlight.set(key, p);
    try {
      return await p;
    } finally {
      if (inFlight.get(key) === p) inFlight.delete(key);
    }
  }

  return { resolve };
}
