import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseYouTubeInput,
  parseLivePage,
  parsePlayerLive,
  parseOEmbedAuthor,
  isValidSource,
  normalizeSource,
  sourceKey,
  sameSource,
} from '../public/lib/youtube.js';

test('extracts video ids from every common video URL form', () => {
  const v = { type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' };
  for (const url of [
    'https://www.youtube.com/watch?v=Gd66yq0Qy8Q&t=10s',
    'https://youtu.be/Gd66yq0Qy8Q?t=5',
    'https://www.youtube.com/live/Gd66yq0Qy8Q?si=x',
    'https://www.youtube.com/shorts/Gd66yq0Qy8Q',
    'https://m.youtube.com/watch?v=Gd66yq0Qy8Q',
   ]) assert.deepEqual(parseYouTubeInput(url), v, url);
});

test('extracts channel sources from channel, handle, c and user URLs', () => {
  assert.deepEqual(parseYouTubeInput('https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ/live'),
    { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' });
  assert.deepEqual(parseYouTubeInput('https://www.youtube.com/@somoytvbd360/live'),
    { type: 'youtubeChannel', handle: '@somoytvbd360' });
  assert.deepEqual(parseYouTubeInput('youtube.com/@somoytvbd360'),
    { type: 'youtubeChannel', handle: '@somoytvbd360' });
  assert.deepEqual(parseYouTubeInput('https://www.youtube.com/c/SomeName'),
    { type: 'youtubeChannel', handle: '/c/SomeName' });
  assert.deepEqual(parseYouTubeInput('https://www.youtube.com/user/SomeName'),
    { type: 'youtubeChannel', handle: '/user/SomeName' });
});

test('rejects non-YouTube and malformed links', () => {
  for (const url of ['https://vimeo.com/12345', 'not a url', '', 'javascript:alert(1)',
    'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/feed/subscriptions',
    'https://youtube.com.evil.com/watch?v=Gd66yq0Qy8Q', 'https://www.youtube.com/@', undefined, 42])
    assert.equal(parseYouTubeInput(url), null, String(url));
});

const LIVE = '<link rel="canonical" href="https://www.youtube.com/watch?v=Gd66yq0Qy8Q">' +
  '<meta property="og:url" content="https://www.youtube.com/watch?v=Gd66yq0Qy8Q">' +
  '{"channelId":"UCxHoBXkY88Tb8z1Ssj6CWsQ","isLive":true}';
const OFFLINE = '<link rel="canonical" href="https://www.youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA">' +
  '<meta property="og:url" content="https://www.youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA">' +
  '"externalId":"UCX6OQ3DkcsbYNE6H8uQQuVA","channelMetadataRenderer":{},"channelId":"UCother0000000000000000"';

test('parses a live channel page', () => {
  assert.deepEqual(parseLivePage(LIVE),
    { status: 'live', videoId: 'Gd66yq0Qy8Q', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' });
});

test('parses an offline channel page (uses canonical channel id, not featured channelId)', () => {
  assert.deepEqual(parseLivePage(OFFLINE), { status: 'offline', channelId: 'UCX6OQ3DkcsbYNE6H8uQQuVA' });
});

test('a watch page without isLive:true counts as offline', () => {
  assert.deepEqual(parseLivePage('<link rel="canonical" href="https://www.youtube.com/watch?v=Gd66yq0Qy8Q">{"isLive":false}'),
    { status: 'offline', channelId: null });
});

test('a scheduled/upcoming live page is not treated as live', () => {
  const scheduled = '<link rel="canonical" href="https://www.youtube.com/watch?v=DORFAO9F238">' +
    '{"channelId":"UCja8sZ2T4ylIqjggA1Zuukg","isLive":true}' +
    '"playabilityStatus":{"status":"LIVE_STREAM_OFFLINE","reason":"This live event will begin in 15 hours.","playableInEmbed":true,' +
    '"liveStreamability":{"liveStreamabilityRenderer":{"videoId":"DORFAO9F238","offlineSlate":{"liveStreamOfflineSlateRenderer":{"scheduledStartTime":"1798819200"}}}}}';
  assert.deepEqual(parseLivePage(scheduled), { status: 'offline', channelId: 'UCja8sZ2T4ylIqjggA1Zuukg' });
});

test('an unplayable live page is not treated as live', () => {
  const unplayable = '<link rel="canonical" href="https://www.youtube.com/watch?v=QXw3ryva6MI">' +
    '{"channelId":"UC0YatYmg5JRYzXJPxIdRd8g","isLive":true}' +
    '"playabilityStatus":{"status":"UNPLAYABLE","reason":"Video unavailable"}';
  assert.deepEqual(parseLivePage(unplayable), { status: 'offline', channelId: 'UC0YatYmg5JRYzXJPxIdRd8g' });
});

test('a real live page with OK playability is treated as live', () => {
  const live = '<link rel="canonical" href="https://www.youtube.com/watch?v=Gd66yq0Qy8Q">' +
    '{"channelId":"UCxHoBXkY88Tb8z1Ssj6CWsQ","isLive":true}' +
    '"playabilityStatus":{"status":"OK","playableInEmbed":true}';
  assert.deepEqual(parseLivePage(live), { status: 'live', videoId: 'Gd66yq0Qy8Q', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' });
});

test('unrecognised HTML is unknown', () => {
  assert.deepEqual(parseLivePage('<html><body>Before you continue to YouTube</body></html>'), { status: 'unknown' });
});

test('non-string live page input is unknown', () => {
  for (const value of [null, undefined, 42, {}, []]) {
    assert.deepEqual(parseLivePage(value), { status: 'unknown' });
  }
});

test('parsePlayerLive trusts live video details despite UNPLAYABLE status', () => {
  assert.equal(parsePlayerLive({
    playabilityStatus: { status: 'UNPLAYABLE' },
    videoDetails: { videoId: 'Gd66yq0Qy8Q', isLive: true },
  }, 'Gd66yq0Qy8Q'), 'live');
});

test('parsePlayerLive identifies ended, VOD and upcoming videos as offline', () => {
  assert.equal(parsePlayerLive({ videoDetails: { videoId: 'v', isLive: false } }, 'v'), 'offline');
  assert.equal(parsePlayerLive({ videoDetails: { videoId: 'v', isUpcoming: true } }, 'v'), 'offline');
  assert.equal(parsePlayerLive({ playabilityStatus: { status: 'LIVE_STREAM_OFFLINE' } }, 'v'), 'offline');
});

test('parsePlayerLive rejects mismatched or incomplete details and malformed input', () => {
  assert.equal(parsePlayerLive({ videoDetails: { videoId: 'other', isLive: true } }, 'v'), 'unknown');
  assert.equal(parsePlayerLive({ playabilityStatus: { status: 'LOGIN_REQUIRED' } }, 'v'), 'unknown');
  assert.equal(parsePlayerLive(null, 'v'), 'unknown');
});

test('validates sources', () => {
  assert.equal(isValidSource({ type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' }), true);
  assert.equal(isValidSource({ type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' }), true);
  assert.equal(isValidSource({ type: 'youtubeChannel', handle: '@somoytvbd360' }), true);
  assert.equal(isValidSource({ type: 'youtubeChannel', handle: '/c/SomeName' }), true);
  assert.equal(isValidSource({ type: 'youtubeChannel', handle: '/user/SomeName' }), true);
  assert.equal(isValidSource({ type: 'youtubeVideo', videoId: 'short' }), false);
  assert.equal(isValidSource({ type: 'hls', url: 'https://x/y.m3u8' }), false);
  assert.equal(isValidSource({ type: 'youtubeChannel', handle: 'somoy' }), false);
  assert.equal(isValidSource({ type: 'youtubeChannel', handle: '/other/name' }), false);
  assert.equal(isValidSource({ type: 'youtubeChannel', channelId: 'UCshort' }), false);
  assert.equal(isValidSource(null), false);
  assert.equal(isValidSource(undefined), false);
  assert.equal(isValidSource('video'), false);
});

test('builds stable cache keys', () => {
  assert.equal(sourceKey({ type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' }), 'video:Gd66yq0Qy8Q');
  assert.equal(sourceKey({ type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' }), 'channel:UCxHoBXkY88Tb8z1Ssj6CWsQ');
  assert.equal(sourceKey({ type: 'youtubeChannel', handle: '@somoytvbd360' }), 'handle:@somoytvbd360');
});

test('parses oEmbed author_url values into channel sources', () => {
  assert.deepEqual(parseOEmbedAuthor('https://www.youtube.com/@aljazeeraenglish'),
    { type: 'youtubeChannel', handle: '@aljazeeraenglish' });
  assert.deepEqual(parseOEmbedAuthor('https://www.youtube.com/@aljazeeraenglish/videos'),
    { type: 'youtubeChannel', handle: '@aljazeeraenglish' });
  assert.deepEqual(parseOEmbedAuthor('https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ'),
    { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' });
  assert.deepEqual(parseOEmbedAuthor('https://www.youtube.com/channel/UCxHoBXkY88Tb8z1Ssj6CWsQ/live'),
    { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' });
  assert.deepEqual(parseOEmbedAuthor('https://www.youtube.com/c/SomeName'),
    { type: 'youtubeChannel', handle: '/c/SomeName' });
  assert.deepEqual(parseOEmbedAuthor('https://www.youtube.com/user/SomeName'),
    { type: 'youtubeChannel', handle: '/user/SomeName' });
});

test('rejects non-channel or malformed oEmbed author_url values', () => {
  for (const value of [
    'https://www.youtube.com/watch?v=Gd66yq0Qy8Q',
    'https://youtu.be/Gd66yq0Qy8Q',
    'https://www.youtube.com/live/Gd66yq0Qy8Q',
    'https://www.youtube.com/feed/subscriptions',
    'https://www.youtube.com/@',
    'https://vimeo.com/@someone',
    'https://youtube.com.evil.com/@someone',
    '', 'not a url', '@someone', null, undefined, 42, {},
  ]) {
    assert.equal(parseOEmbedAuthor(value), null, String(value));
  }
});

test('normalizeSource returns a minimal clean copy for valid sources', () => {
  assert.deepEqual(
    normalizeSource({ type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q', extra: true }),
    { type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' },
  );
  assert.deepEqual(
    normalizeSource({ type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ', extra: 1 }),
    { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' },
  );
  assert.deepEqual(
    normalizeSource({ type: 'youtubeChannel', handle: '@somoytvbd360', extra: 1 }),
    { type: 'youtubeChannel', handle: '@somoytvbd360' },
  );
  assert.deepEqual(
    normalizeSource({ type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ', handle: '@ignored', extra: 1 }),
    { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' },
  );
  assert.deepEqual(
    normalizeSource({ type: 'youtubeChannel', channelId: 'bad', handle: '@kept' }),
    { type: 'youtubeChannel', handle: '@kept' },
  );
});

test('normalizeSource returns null for invalid sources', () => {
  for (const value of [
    null, undefined, {}, [], 'video', 42,
    { type: 'youtubeVideo', videoId: 'short' },
    { type: 'youtubeChannel', channelId: 'bad' },
    { type: 'youtubeChannel', handle: 'somoy' },
    { type: 'hls', url: 'https://example.com/live.m3u8' },
  ]) {
    assert.equal(normalizeSource(value), null, String(value));
  }
});

test('sameSource compares identity and ignores extra fields', () => {
  const vid = { type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' };
  const ch = { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' };
  const handle = { type: 'youtubeChannel', handle: '@somoytvbd360' };
  assert.equal(sameSource(vid, { ...vid, extra: true }), true);
  assert.equal(sameSource(vid, { type: 'youtubeVideo', videoId: 'NEWVID00001' }), false);
  assert.equal(sameSource(ch, { ...ch, extra: true }), true);
  assert.equal(sameSource(handle, { ...handle, extra: true }), true);
  assert.equal(sameSource(ch, handle), false);
  assert.equal(sameSource(ch, null), false);
  assert.equal(sameSource(null, null), false);
  assert.equal(sameSource(vid, { type: 'youtubeVideo', videoId: 'short' }), false);
  assert.equal(sameSource({ type: 'hls' }, { type: 'hls' }), false);
});
