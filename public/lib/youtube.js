// Parsing and validation for YouTube links and channel /live pages.
// Pure functions only: no network, no state.

export const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
export const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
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
 * Parse the author_url from a YouTube oEmbed response into a channel source.
 * Returns {type:'youtubeChannel', channelId} | {type:'youtubeChannel', handle}
 *       | null. Never throws.
 */
export function parseOEmbedAuthor(authorUrl) {
  if (typeof authorUrl !== 'string') return null;
  const source = parseYouTubeInput(authorUrl);
  return source && source.type === 'youtubeChannel' ? source : null;
}

function isActuallyLive(html) {
  if (!html.includes('"isLive":true')) return false;
  // Scheduled premieres/upcoming streams and unavailable videos can include
  // isLive:true in metadata while not being currently playable live streams.
  // Trust playabilityStatus when present; fall back to the isLive marker only
  // when no playability status is exposed.
  const m = html.match(/"playabilityStatus"\s*:\s*\{.*?"status"\s*:\s*"([A-Z_]+)"/s);
  if (m) {
    const status = m[1];
    if (status === 'OK') return true;
    if (
      status === 'LIVE_STREAM_OFFLINE' ||
      status === 'UNPLAYABLE' ||
      status === 'LOGIN_REQUIRED' ||
      status === 'ERROR'
    ) {
      return false;
    }
  }
  return true;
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
    if (isActuallyLive(html)) {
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

/**
 * Interpret the JSON response from YouTube's innertube player endpoint.
 * Returns 'live' | 'offline' | 'unknown'. The player endpoint can return
 * UNPLAYABLE without a browser PoToken while still exposing videoDetails, so
 * the authoritative live signal here is videoDetails.isLive/isUpcoming.
 */
export function parsePlayerLive(data, videoId = null) {
  if (!data || typeof data !== 'object') return 'unknown';
  const details = data.videoDetails;
  if (details && (!videoId || details.videoId === videoId)) {
    if (details.isLive === true) return 'live';
    if (details.isUpcoming === true || details.isLive === false) return 'offline';
  }
  const status = data.playabilityStatus && data.playabilityStatus.status;
  if (status === 'LIVE_STREAM_OFFLINE') return 'offline';
  return 'unknown';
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

/**
 * Return a minimal clean copy of a valid source, or null when invalid.
 * Extra fields are dropped; a valid channelId is preferred over a handle.
 */
export function normalizeSource(source) {
  if (!isValidSource(source)) return null;
  if (source.type === 'youtubeVideo') {
    return { type: 'youtubeVideo', videoId: source.videoId };
  }
  if (typeof source.channelId === 'string' && CHANNEL_ID.test(source.channelId)) {
    return { type: 'youtubeChannel', channelId: source.channelId };
  }
  return { type: 'youtubeChannel', handle: source.handle };
}

/** Stable cache key for a source. */
export function sourceKey(source) {
  if (source.type === 'youtubeVideo') return `video:${source.videoId}`;
  if (typeof source.channelId === 'string' && source.channelId) return `channel:${source.channelId}`;
  return `handle:${source.handle}`;
}

/** True when both inputs are valid sources with the same identity. */
export function sameSource(a, b) {
  const na = normalizeSource(a);
  const nb = normalizeSource(b);
  return !!na && !!nb && sourceKey(na) === sourceKey(nb);
}
