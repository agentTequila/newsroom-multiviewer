// Cloudflare Pages Function adapter for /api/*.
// Thin wiring only: routing, validation, and formatting live in public/lib/api.js.

import { handleApi } from '../../public/lib/api.js';
import { createResolver } from '../../public/lib/resolver.js';
import { normalizeSource, parseOEmbedAuthor } from '../../public/lib/youtube.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const CACHE_MAX_AGE = 1800; // seconds (30 minutes)
const OEMBED_TIMEOUT_MS = 5000;

function cacheUrl(key) {
  return `https://cache.internal/newsroom-mv/${encodeURIComponent(key)}`;
}

// Best-effort Cloudflare Cache API adapter. Reads/writes are isolated under
// synthetic keys; any cache failure simply behaves as a miss.
function createEdgeCache() {
  return {
    async get(key) {
      try {
        const cache = globalThis.caches?.default;
        if (!cache) return null;
        const res = await cache.match(new Request(cacheUrl(key)));
        if (!res) return null;
        return await res.json();
      } catch {
        return null;
      }
    },
    async set(key, entry, ttlSeconds) {
      try {
        const cache = globalThis.caches?.default;
        if (!cache) return;
        const maxAge =
          Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? Math.ceil(ttlSeconds) : CACHE_MAX_AGE;
        const res = new Response(JSON.stringify(entry), {
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': `public, max-age=${maxAge}`,
          },
        });
        await cache.put(new Request(cacheUrl(key)), res);
      } catch {
        // Cache is an optimization only.
      }
    },
  };
}

const edgeCache = createEdgeCache();
const resolver = createResolver({ cache: edgeCache });

async function identify(videoId) {
  const key = `oembed:${videoId}`;
  try {
    const cached = await edgeCache.get(key);
    if (cached && typeof cached === 'object' && 'source' in cached) {
      const normalized = normalizeSource(cached.source);
      return normalized && normalized.type === 'youtubeChannel' ? normalized : null;
    }
  } catch {
    // fall through to lookup
  }

  let source = null;
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
    const res = await fetch(url, {
      headers: { 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(OEMBED_TIMEOUT_MS),
    });
    if (res.ok) {
      const data = await res.json();
      source = parseOEmbedAuthor(data && data.author_url);
    }
  } catch {
    source = null;
  }

  await edgeCache.set(key, { source }, CACHE_MAX_AGE);
  return source;
}

export async function onRequest(context) {
  return handleApi(context.request, {
    resolver,
    identify,
    getCountry: (request) => request?.cf?.country ?? null,
  });
}
