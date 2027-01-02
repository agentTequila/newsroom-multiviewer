// Resolves a YouTube channel source to its current live video ID,
// with an async cache adapter, stale-on-error fallback, and force rate limit.

import {
  CHANNEL_ID,
  VIDEO_ID,
  parseLivePage,
  parsePlayerLive,
  sourceKey,
} from './youtube.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const HEADERS = {
  'user-agent': USER_AGENT,
  'accept-language': 'en-US,en;q=0.9',
};
const LOOKUP_FAILED = 'YouTube lookup failed';
// Public web client key used by youtube.com itself. The innertube resolve_url
// endpoint is not bot-gated like the channel /live HTML page is from edge IPs.
const INNERTUBE_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
const INNERTUBE_CLIENT_VERSION = '2.20261222.00.00';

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
  const verifyInnertubeLive = options.verifyInnertubeLive !== false;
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

  function extractVideoIdFromAny(html) {
    if (typeof html !== 'string') return null;
    // Only trust strong signals. Generic "videoId" matches appear on consent/error pages.
    const patterns = [
      /<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})"/,
      /<meta property="og:url" content="https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})"/,
      /"videoDetails":\{[^}]*"videoId":"([A-Za-z0-9_-]{11})"/,
    ];
    for (const p of patterns) {
      const m = html.match(p);
      if (m && m[1]) return m[1];
    }
    return null;
  }

  async function fetchText(url) {
    const res = await fetchImpl(url, {
      headers: HEADERS,
      redirect: 'follow',
      signal: AbortSignal.timeout(fetchTimeoutMs),
    });
    if (!res.ok) throw new Error(`YouTube returned ${res.status}`);
    return await res.text();
  }

  async function postInnertube(apiPath, payload) {
    const url = `https://www.youtube.com/youtubei/v1/${apiPath}?key=${INNERTUBE_KEY}`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { ...HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: INNERTUBE_CLIENT_VERSION,
            hl: 'en',
            gl: 'BD',
          },
        },
        ...payload,
      }),
      signal: AbortSignal.timeout(fetchTimeoutMs),
    });
    if (!res.ok) throw new Error(`YouTube returned ${res.status}`);
    try {
      return JSON.parse(await res.text());
    } catch {
      throw new Error('Invalid YouTube response');
    }
  }

  async function verifyInnertubeVideo(videoId) {
    const data = await postInnertube('player', {
      videoId,
      contentCheckOk: true,
      racyCheckOk: true,
    });
    return parsePlayerLive(data, videoId);
  }

  async function resolveViaInnertube(pageUrl) {
    const data = await postInnertube('navigation/resolve_url', { url: pageUrl });
    const endpoint = data && typeof data === 'object' ? data.endpoint : null;
    if (!endpoint || typeof endpoint !== 'object') {
      throw new Error('Unrecognised YouTube response');
    }
    const videoId = endpoint.watchEndpoint && endpoint.watchEndpoint.videoId;
    if (typeof videoId === 'string' && VIDEO_ID.test(videoId)) {
      if (verifyInnertubeLive) {
        let liveState = 'unknown';
        try {
          liveState = await verifyInnertubeVideo(videoId);
        } catch {
          // Verification is a safety check, not a prerequisite. A throttled or
          // timing-out player request must not discard the route-resolved ID.
          liveState = 'unknown';
        }
        if (liveState === 'offline') return { status: 'offline' };
        if (liveState !== 'live') return { status: 'unknown', videoId };
      }
      return { status: 'live', videoId };
    }
    const browseId = endpoint.browseEndpoint && endpoint.browseEndpoint.browseId;
    if (typeof browseId === 'string' && CHANNEL_ID.test(browseId)) {
      return { status: 'offline', channelId: browseId };
    }
    return { status: 'unknown' };
  }

  async function lookup(source) {
    let channelId = source.type === 'youtubeChannel' ? (source.channelId || null) : null;
    let handlePath = null;
    if (source.type === 'youtubeChannel' && source.handle) {
      const known = handleToChannel.get(source.handle);
      handlePath = source.handle.startsWith('/') ? source.handle : `/${source.handle}`;
      if (known) channelId = known;
    }
    const path = channelId ? `/channel/${channelId}/live` : `${handlePath}/live`;
    const pageUrl = `https://www.youtube.com${path}`;

    // Primary: structured innertube route resolution. Works from Cloudflare's
    // edge where YouTube serves a bot/consent page instead of the live HTML.
    let apiErr = null;
    let candidateVideoId = null;
    try {
      const outcome = await resolveViaInnertube(pageUrl);
      if (outcome.status === 'live') {
        return { status: 'live', videoId: outcome.videoId };
      }
      if (outcome.status === 'offline') {
        if (source.handle && outcome.channelId) handleToChannel.set(source.handle, outcome.channelId);
        return { status: 'offline' };
      }
      candidateVideoId = outcome.videoId || null;
    } catch (err) {
      apiErr = err;
    }

    // Fallback: scrape the canonical /live page when innertube is unavailable.
    let htmlErr = null;
    try {
      const html = await fetchText(`${pageUrl}?hl=en&gl=BD`);
      const parsed = parseLivePage(html);
      if (parsed.status === 'live') {
        if (source.handle && parsed.channelId) handleToChannel.set(source.handle, parsed.channelId);
        return { status: 'live', videoId: parsed.videoId };
      }
      if (parsed.status === 'offline') {
        if (source.handle && parsed.channelId) handleToChannel.set(source.handle, parsed.channelId);
        return { status: 'offline' };
      }
      const directVid = extractVideoIdFromAny(html);
      if (directVid) return { status: 'live', videoId: directVid };
    } catch (err) {
      htmlErr = err;
    }

    // The route endpoint already identified a watch video. If verification and
    // HTML scraping were both inconclusive, letting the tile's player recover
    // the ID is better than dropping to the unavailable muted embed fallback.
    if (candidateVideoId && VIDEO_ID.test(candidateVideoId)) {
      return { status: 'live', videoId: candidateVideoId };
    }

    throw apiErr || htmlErr || new Error('Unrecognised YouTube page');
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
