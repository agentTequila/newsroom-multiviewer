import test from 'node:test';
import assert from 'node:assert/strict';
import { createTile } from '../public/tiles.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function fakePlayer() {
  const calls = [];
  return {
    calls,
    unmute() { calls.push('unmute'); },
    mute() { calls.push('mute'); },
    setVolume(v) { calls.push(['volume', v]); },
    destroy() { calls.push('destroy'); },
    getVideoData: () => ({ isLive: false }),
    addEventListener() {},
    removeEventListener() {},
  };
}

function makeTile(resolveSource) {
  const players = [];
  const ctrl = createTile({
    tileEl: { dataset: {} },
    playerHostEl: { appendChild() {} },
    coverEl: { hidden: false },
    statusEl: { textContent: '' },
    detailEl: { textContent: '' },
    flashEl: { hidden: true, textContent: '' },
    resolveSource,
    createPlayerImpl: () => {
      const player = fakePlayer();
      players.push(player);
      return player;
    },
    getAutoUpdate: () => false,
  });
  return { ctrl, players };
}

test('resolved players apply mute/unmute and volume from tile audio state', async () => {
  const { ctrl, players } = makeTile(async () => ({ status: 'live', videoId: 'Gd66yq0Qy8Q' }));
  ctrl.setChannel({
    channelId: 'somoy-tv',
    name: 'Somoy TV',
    source: { type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' },
  });
  await tick();
  await tick();

  assert.equal(players.length, 1);
  const player = players[0];
  assert.deepEqual(player.calls.filter((x) => x === 'mute'), ['mute']);

  ctrl.setAudio({ unmuted: true, volume: 100 });
  assert.ok(player.calls.includes('unmute'));
  assert.ok(player.calls.some((x) => Array.isArray(x) && x[0] === 'volume' && x[1] === 100));

  ctrl.setAudio({ unmuted: false, volume: 0 });
  const muteCalls = player.calls.filter((x) => x === 'mute');
  assert.equal(muteCalls.length, 2);
  // Muting is the authoritative audio state; YouTube retains the prior volume.
  assert.ok(player.calls.some((x) => Array.isArray(x) && x[0] === 'volume' && x[1] === 100));

  ctrl.destroy();
  assert.ok(player.calls.includes('destroy'));
});

test('fixed video sources also apply audio to the mounted player', async () => {
  const { ctrl, players } = makeTile(async () => ({ status: 'live', videoId: 'KKNiokAsfk4' }));
  ctrl.setChannel({
    channelId: 'channel-one-news',
    name: 'Channel One News',
    source: { type: 'youtubeVideo', videoId: 'KKNiokAsfk4' },
  });
  await tick();
  await tick();

  ctrl.setAudio({ unmuted: true, volume: 80 });
  assert.equal(players.length, 1);
  assert.ok(players[0].calls.includes('unmute'));
  assert.ok(players[0].calls.some((x) => Array.isArray(x) && x[1] === 80));
  ctrl.destroy();
});
