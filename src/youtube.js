// Parsing and validation for YouTube links and channel /live pages.
// Pure functions only: no network, no state.

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const HANDLE = /^(@[A-Za-z0-9._-]+|\/(c|user)\/[A-Za-z0-9._-]+)$/;
const HANDLE_SEGMENT = /^@[A-Za-z0-9._-]+$/;
const NAME_SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * Parse a user-entered YouTube link into a source.
 * Returns {type:'youtubeVideo', videoId} | {type:'youtubeChannel', channelId}
 *       | {type:'youtubeChannel', handle} | null. Never throws.
 */
export function parseYouTubeInput(text) {
  if (typeof text !== 'string') return null;
  let s = text.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;

  let url;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  const host = url.hostname.toLowerCase();
  const path = url.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    return path[0] && VIDEO_ID.test(path[0]) ? { type: 'youtubeVideo', videoId: path[0] } : null;
  }
  if (!['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host)) return null;

  const first = path[0] || '';
  if (first === 'watch') {
    const v = url.searchParams.get('v');
    return v && VIDEO_ID.test(v) ? { type: 'youtubeVideo', videoId: v } : null;
  }
  if (first === 'live' || first === 'shorts' || first === 'embed') {
    return path[1] && VIDEO_ID.test(path[1]) ? { type: 'youtubeVideo', videoId: path[1] } : null;
  }
  if (first === 'channel') {
    return path[1] && CHANNEL_ID.test(path[1]) ? { type: 'youtubeChannel', channelId: path[1] } : null;
  }
  if (HANDLE_SEGMENT.test(first)) {
    return { type: 'youtubeChannel', handle: first };
  }
  if ((first === 'c' || first === 'user') && path[1] && NAME_SEGMENT.test(path[1])) {
    return { type: 'youtubeChannel', handle: `/${first}/${path[1]}` };
  }
  return null;
}

/**
 * Interpret the HTML of a channel's /live page (or the page it resolves to).
 * Returns {status:'live', videoId, channelId} | {status:'offline', channelId}
 *       | {status:'unknown'}. channelId may be null.
 */
export function parseLivePage(html) {
  if (typeof html !== 'string') return { status: 'unknown' };

  const canonical = (html.match(/<link rel="canonical" href="([^"]+)"/) || [])[1] || '';
  const ogUrl = (html.match(/<meta property="og:url" content="([^"]+)"/) || [])[1] || '';
  const watchChannelId = (html.match(/"channelId":"(UC[A-Za-z0-9_-]{22})"/) || [])[1] || null;

  const watch = canonical.match(/^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})(?:&|$)/);
  if (watch) {
    if (html.includes('"isLive":true')) {
      return { status: 'live', videoId: watch[1], channelId: watchChannelId };
    }
    return { status: 'offline', channelId: watchChannelId };
  }

  const channelFromUrl = (u) =>
    (u.match(/^https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})(?:[/?#]|$)/) || [])[1] || null;
  const channelIdFromUrls = channelFromUrl(canonical) || channelFromUrl(ogUrl);
  if (channelIdFromUrls || html.includes('"channelMetadataRenderer"')) {
    const channelId =
      channelIdFromUrls || (html.match(/"externalId":"(UC[A-Za-z0-9_-]{22})"/) || [])[1] || null;
    return { status: 'offline', channelId };
  }

  return { status: 'unknown' };
}

/** Validate a source object received from a client or data file. */
export function isValidSource(source) {
  if (!source || typeof source !== 'object') return false;
  if (source.type === 'youtubeVideo') {
    return typeof source.videoId === 'string' && VIDEO_ID.test(source.videoId);
  }
  if (source.type === 'youtubeChannel') {
    if (typeof source.channelId === 'string' && CHANNEL_ID.test(source.channelId)) return true;
    return typeof source.handle === 'string' && HANDLE.test(source.handle);
  }
  return false;
}

/** Stable cache key for a source. */
export function sourceKey(source) {
  if (source.type === 'youtubeVideo') return `video:${source.videoId}`;
  if (typeof source.channelId === 'string' && source.channelId) return `channel:${source.channelId}`;
  return `handle:${source.handle}`;
}
