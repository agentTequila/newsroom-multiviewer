import test from 'node:test';
import assert from 'node:assert/strict';
import { createTile } from '../public/tiles.js';

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function makeHarness(initialState = {}) {
  const state = { isLive: true, duration: 1000, currentTime: 995, progress: null, ...initialState };
  const calls = { seekTo: [], mute: 0, unmute: 0, setVolume: [], play: 0, paused: false, destroyed: false };
  const player = {
    mute() { calls.mute++; },
    unmute() { calls.unmute++; },
    setVolume(v) { calls.setVolume.push(v); },
    play() { calls.play++; calls.paused = false; },
    pause() { calls.paused = true; },
    getVideoData() { return { isLive: state.isLive }; },
    getDuration() { return state.duration; },
    getCurrentTime() { return state.currentTime; },
    getProgressState() { return state.progress; },
    seekTo(seconds, allowSeekAhead) { calls.seekTo.push([seconds, allowSeekAhead]); },
    destroy() { calls.destroyed = true; },
  };
  const created = [];
  const ctrl = createTile({
    tileEl: { dataset: {} },
    playerHostEl: { appendChild() {} },
    coverEl: {},
    statusEl: { textContent: '' },
    detailEl: { textContent: '' },
    flashEl: { hidden: true },
    resolveSource: async () => ({ status: 'live', videoId: 'KKNiokAsfk4' }),
    createPlayerImpl: (host, options) => {
      created.push({ options, player, calls, state });
      return player;
    },
    getAutoUpdate: () => false,
  });
  return { ctrl, created, calls, state };
}

const FIXED_SNAPSHOT = {
  channelId: 'channel-one-news',
  name: 'Channel One News',
  source: { type: 'youtubeVideo', videoId: 'KKNiokAsfk4' },
};

test('live player resumes behind the live edge and jumps to live on playing', async () => {
  const h = makeHarness({ isLive: true, duration: 1000, currentTime: 100 });
  h.ctrl.setChannel(FIXED_SNAPSHOT);
  await tick();

  assert.equal(h.created.length, 1);
  h.created[0].options.onStateChange(1);

  assert.deepEqual(h.calls.seekTo, [[1000, true]]);
});

test('live player already near the live edge is not re-seeked', async () => {
  const h = makeHarness({ isLive: true, duration: 1000, currentTime: 980 });
  h.ctrl.setChannel(FIXED_SNAPSHOT);
  await tick();

  h.created[0].options.onStateChange(1);

  assert.deepEqual(h.calls.seekTo, []);
});

test('a behind-live player jumps to the progressState live edge instead of getDuration', async () => {
  const h = makeHarness({
    isLive: true,
    duration: 4600,
    currentTime: 1000,
    progress: { seekableEnd: 5000, current: 1000, isAtLiveHead: false },
  });
  h.ctrl.setChannel(FIXED_SNAPSHOT);
  await tick();

  h.created[0].options.onStateChange(1);

  assert.deepEqual(h.calls.seekTo, [[5000, true]]);
});

test('a live player at the live head is not seeked when getDuration is an hour ahead', async () => {
  const h = makeHarness({
    isLive: true,
    duration: 8595,
    currentTime: 4995,
    progress: { seekableEnd: 5000, current: 4995, isAtLiveHead: true },
  });
  h.ctrl.setChannel(FIXED_SNAPSHOT);
  await tick();

  h.created[0].options.onStateChange(1);

  assert.deepEqual(h.calls.seekTo, []);
});

test('non-live video behind its duration is never live-seeked', async () => {
  const h = makeHarness({ isLive: false, duration: 1000, currentTime: 100 });
  h.ctrl.setChannel(FIXED_SNAPSHOT);
  await tick();

  h.created[0].options.onStateChange(1);

  assert.deepEqual(h.calls.seekTo, []);
});

test('resync remounts the live video and jumps the new player to the live edge', async () => {
  const h = makeHarness({ isLive: true, duration: 1000, currentTime: 995 });
  h.ctrl.setChannel(FIXED_SNAPSHOT);
  await tick();
  h.created[0].options.onStateChange(1);
  assert.deepEqual(h.calls.seekTo, []);

  // A fresh mount would resume at YouTube's saved (behind-live) position.
  h.state.currentTime = 50;
  h.ctrl.resync();
  await tick();

  assert.equal(h.created.length, 2);
  assert.equal(h.created[0].calls.destroyed, true);
  h.created[1].options.onStateChange(1);

  assert.deepEqual(h.created[1].calls.seekTo, [[1000, true]]);
});

test('returning to a visible tab re-syncs a live player that drifted behind', async () => {
  const h = makeHarness({ isLive: true, duration: 1000, currentTime: 995 });
  h.ctrl.setChannel(FIXED_SNAPSHOT);
  await tick();
  h.created[0].options.onStateChange(1);

  h.state.currentTime = 120;
  h.ctrl.handleVisibility(true);

  assert.deepEqual(h.calls.seekTo, [[1000, true]]);
});

test('repeated playing states do not hammer seekTo in the same mount', async () => {
  const h = makeHarness({ isLive: true, duration: 1000, currentTime: 100 });
  h.ctrl.setChannel(FIXED_SNAPSHOT);
  await tick();

  h.created[0].options.onStateChange(1);
  h.created[0].options.onStateChange(1);
  h.created[0].options.onStateChange(1);
  assert.deepEqual(h.calls.seekTo, [[1000, true]]);
});

test('a live player that starts healthy still jumps if a later playing state is behind', async () => {
  const h = makeHarness({ isLive: true, duration: 1000, currentTime: 980 });
  h.ctrl.setChannel(FIXED_SNAPSHOT);
  await tick();
  h.created[0].options.onStateChange(1);
  assert.deepEqual(h.calls.seekTo, []);

  h.state.currentTime = 100;
  h.created[0].options.onStateChange(1);
  assert.deepEqual(h.calls.seekTo, [[1000, true]]);
});

test('returning to a visible tab retries live-edge correction after a previous seek', async () => {
  const h = makeHarness({ isLive: true, duration: 1000, currentTime: 100 });
  h.ctrl.setChannel(FIXED_SNAPSHOT);
  await tick();
  h.created[0].options.onStateChange(1);
  assert.deepEqual(h.calls.seekTo, [[1000, true]]);

  h.ctrl.handleVisibility(true);
  assert.deepEqual(h.calls.seekTo, [[1000, true], [1000, true]]);
});
