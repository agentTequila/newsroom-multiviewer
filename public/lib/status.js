// Shared client live-status cache: TTL freshness, in-flight dedupe, bounded concurrency.

const DEFAULT_TTL = { live: 180000, offline: 60000, error: 20000 };
const STATUSES = new Set(['live', 'offline', 'error']);

function sourceKey(source) {
  if (!source || typeof source !== 'object') return null;
  if (source.type === 'youtubeVideo') {
    return typeof source.videoId === 'string' && source.videoId ? `video:${source.videoId}` : null;
  }
  if (source.type === 'youtubeChannel') {
    if (typeof source.channelId === 'string' && source.channelId) return `channel:${source.channelId}`;
    if (typeof source.handle === 'string' && source.handle) return `handle:${source.handle}`;
  }
  return null;
}

function errorResult() {
  return { status: 'error', message: 'Lookup failed' };
}

function normalizeResult(result) {
  if (!result || typeof result !== 'object' || !STATUSES.has(result.status)) return null;
  if (result.status === 'live') {
    const out = { status: 'live' };
    if (typeof result.videoId === 'string') out.videoId = result.videoId;
    if (typeof result.stale === 'boolean') out.stale = result.stale;
    return out;
  }
  if (result.status === 'offline') return { status: 'offline' };
  return {
    status: 'error',
    message: typeof result.message === 'string' && result.message ? result.message : 'Lookup failed',
  };
}

export function createStatusChecker({
  checkLive,
  now = Date.now,
  concurrency = 3,
  ttl = DEFAULT_TTL,
} = {}) {
  const limit = Number.isInteger(concurrency) && concurrency > 0 ? concurrency : 3;
  const ttlCfg = { ...DEFAULT_TTL, ...(ttl && typeof ttl === 'object' ? ttl : {}) };
  const cache = new Map();
  const inflight = new Map();
  const queue = [];
  let active = 0;

  const freshEntry = (entry) => {
    if (!entry) return false;
    const maxAge = ttlCfg[entry.result.status];
    if (typeof maxAge !== 'number' || !Number.isFinite(maxAge)) return true;
    return now() - entry.at < maxAge;
  };

  function pump() {
    while (active < limit && queue.length > 0) {
      const job = queue.shift();
      active++;
      Promise.resolve()
        .then(() => checkLive(job.source))
        .then(
          (raw) => normalizeResult(raw) ?? errorResult(),
          () => errorResult(),
        )
        .then((result) => {
          const at = now();
          cache.set(job.key, { result, at });
          inflight.delete(job.key);
          active--;
          job.resolve(result);
          pump();
        });
    }
  }

  function get(source) {
    const key = sourceKey(source);
    if (!key) return null;
    const entry = cache.get(key);
    if (!entry) return null;
    return { result: entry.result, at: entry.at, fresh: freshEntry(entry) };
  }

  function isFresh(source) {
    const key = sourceKey(source);
    if (!key) return false;
    const entry = cache.get(key);
    return !!entry && freshEntry(entry);
  }

  function check(source, { force = false } = {}) {
    const key = sourceKey(source);
    if (!key) return Promise.resolve(errorResult());
    const entry = cache.get(key);
    if (!force && entry && freshEntry(entry)) return Promise.resolve(entry.result);
    const pending = inflight.get(key);
    if (pending) return pending;
    let resolveFn;
    const promise = new Promise((resolve) => {
      resolveFn = resolve;
    });
    inflight.set(key, promise);
    queue.push({ key, source, resolve: resolveFn });
    pump();
    return promise;
  }

  function update(source, result) {
    const key = sourceKey(source);
    if (!key) return null;
    const normalized = normalizeResult(result);
    if (!normalized) return null;
    cache.set(key, { result: normalized, at: now() });
    return normalized;
  }

  return { get, isFresh, check, update };
}
