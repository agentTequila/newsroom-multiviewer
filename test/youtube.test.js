import test from 'node:test';
import assert from 'node:assert/strict';
import { parseYouTubeInput, parseLivePage, isValidSource, sourceKey } from '../src/youtube.js';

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

test('unrecognised HTML is unknown', () => {
  assert.deepEqual(parseLivePage('<html><body>Before you continue to YouTube</body></html>'), { status: 'unknown' });
});

test('validates sources', () => {
  assert.equal(isValidSource({ type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' }), true);
  assert.equal(isValidSource({ type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' }), true);
  assert.equal(isValidSource({ type: 'youtubeChannel', handle: '@somoytvbd360' }), true);
  assert.equal(isValidSource({ type: 'youtubeVideo', videoId: 'short' }), false);
  assert.equal(isValidSource({ type: 'hls', url: 'https://x/y.m3u8' }), false);
  assert.equal(isValidSource({ type: 'youtubeChannel', handle: 'somoy' }), false);
  assert.equal(isValidSource(null), false);
});

test('builds stable cache keys', () => {
  assert.equal(sourceKey({ type: 'youtubeVideo', videoId: 'Gd66yq0Qy8Q' }), 'video:Gd66yq0Qy8Q');
  assert.equal(sourceKey({ type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' }), 'channel:UCxHoBXkY88Tb8z1Ssj6CWsQ');
  assert.equal(sourceKey({ type: 'youtubeChannel', handle: '@somoytvbd360' }), 'handle:@somoytvbd360');
});
