// One tile controller owns one slot's stream lifecycle:
// resolve the live video id, mount a player, watch its state, and retry.

import { loadYouTubeApi, createPlayer } from './player.js';
import { sourceKey } from './state.js';

export const TIMINGS = {
  poll: 120_000,          // re-resolve the channel's current live video
  offlineRetry: 60_000,   // channel is offline; try again
  errorRetry: 60_000,     // lookup failed; try again
  playerProblemRetry: 5_000, // player errored/ended; force a fresh resolve soon
  badVideoRecheck: 30_000,   // resolved to a video we already know is broken
};

const DEFAULT_PLAYER_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };

export function createTileController(tileEl, { resolve }) {
  const host = tileEl.querySelector('.tile-video');
  const statusEl = tileEl.querySelector('.tile-status');

  let destroyed = false;
  let assignment = null;
  let run = 0;       // bumps on every reset / destroy
  let flowSeq = 0;   // bumps on every resolveFlow; latest call wins

  let player = null;
  let mountedVideoId = null;
  let mountingVideoId = null;
  let currentVideoId = null;

  let badIds = new Set();
  let mutedFlag = true;      // tiles start muted
  let unmutedWanted = false;

  let pollTimer = null;
  let retryTimer = null;

  function setStatus(state, text) {
    statusEl.dataset.state = state;
    statusEl.textContent = text;
  }

  function clearPoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function clearRetry() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function clearTimers() {
    clearPoll();
    clearRetry();
  }

  function stopPlayer() {
    mountedVideoId = null;
    mountingVideoId = null;
    if (player) {
      const p = player;
      player = null;
      try { p.destroy(); } catch { /* ignore */ }
    }
  }

  // At most one pending retry timer; a newer schedule replaces the old one.
  function scheduleRetry(ms, fn) {
    clearRetry();
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (destroyed) return;
      fn();
    }, ms);
  }

  function startPoll() {
    clearPoll();
    pollTimer = setInterval(() => {
      resolveFlow({ force: false });
    }, TIMINGS.poll);
  }

  function applyMuted() {
    if (!player) return;
    if (mutedFlag) player.mute();
    else player.unmute();
  }

  function playerProblem(videoId) {
    badIds.add(videoId);
    stopPlayer();
    setStatus('error', 'Stream problem — retrying');
    scheduleRetry(TIMINGS.playerProblemRetry, () => resolveFlow({ force: true }));
  }

  function handleStateChange(myRun, myPlayer, videoId, state) {
    if (destroyed || myRun !== run || myPlayer !== player) return;
    const PlayerState = window.YT?.PlayerState || DEFAULT_PLAYER_STATE;
    if (state === PlayerState.PLAYING || state === PlayerState.BUFFERING) {
      setStatus('playing', '');
    } else if (state === PlayerState.ENDED) {
      playerProblem(videoId);
    }
  }

  function handleError(myRun, myPlayer, videoId, code) {
    if (destroyed || myRun !== run || myPlayer !== player) return;
    if (code === 101 || code === 150) {
      stopPlayer();
      setStatus('unavailable', "This stream can't be embedded");
      clearTimers();
      return;
    }
    playerProblem(videoId);
  }

  async function resolveFlow({ force }) {
    if (destroyed || !assignment) return;
    const myRun = run;
    const myAssignment = assignment;
    const mySeq = ++flowSeq;

    const current = () =>
      !destroyed && myRun === run && mySeq === flowSeq && assignment === myAssignment;

    let result;
    try {
      result = await resolve(myAssignment.source, { force });
    } catch {
      result = { status: 'error' };
    }
    if (!current()) return;

    if (result && result.status === 'live') {
      const videoId = result.videoId;

      if (badIds.has(videoId)) {
        setStatus('error', 'Stream problem — retrying');
        scheduleRetry(TIMINGS.badVideoRecheck, () => resolveFlow({ force: true }));
        return;
      }
      if ((player && mountedVideoId === videoId) || mountingVideoId === videoId) return;

      stopPlayer();
      currentVideoId = videoId;
      mountingVideoId = videoId;
      setStatus('loading', 'Connecting…');

      let YT;
      try {
        YT = await loadYouTubeApi();
      } catch {
        if (!current()) return;
        mountingVideoId = null;
        setStatus('error', "Couldn't load this stream — retrying");
        scheduleRetry(TIMINGS.errorRetry, () => resolveFlow({ force: false }));
        return;
      }
      if (!current()) return;

      let p;
      try {
        p = createPlayer(host, {
          videoId,
          onReady: () => {
            if (destroyed || myRun !== run || p !== player) return;
            if (unmutedWanted) p.unmute();
            else p.mute();
          },
          onStateChange: (state) => handleStateChange(myRun, p, videoId, state),
          onError: (code) => handleError(myRun, p, videoId, code),
        });
      } catch {
        if (!current()) return;
        mountingVideoId = null;
        setStatus('error', "Couldn't load this stream — retrying");
        scheduleRetry(TIMINGS.errorRetry, () => resolveFlow({ force: false }));
        return;
      }
      // Guard: a newer flow may have started while createPlayer was running.
      if (!current()) {
        try { p.destroy(); } catch { /* ignore */ }
        return;
      }
      mountingVideoId = null;
      player = p;
      mountedVideoId = videoId;
      applyMuted();
      return;
    }

    if (result && result.status === 'offline') {
      stopPlayer();
      currentVideoId = null;
      setStatus('offline', 'Channel is offline — retrying');
      scheduleRetry(TIMINGS.offlineRetry, () => resolveFlow({ force: false }));
      return;
    }

    // error (or anything unexpected)
    if (player) return; // keep the mounted player; a forced retry may already be pending
    setStatus('error', "Couldn't load this stream — retrying");
    scheduleRetry(TIMINGS.errorRetry, () => resolveFlow({ force: false }));
  }

  function resetForAssignment(a) {
    run++;
    flowSeq++;
    clearTimers();
    stopPlayer();
    badIds = new Set();
    currentVideoId = null;
    assignment = a;
    unmutedWanted = !mutedFlag;
  }

  function setAssignment(a) {
    if (destroyed) return;
    if (a == null && assignment == null) return;
    if (
      a && assignment &&
      a.channelId === assignment.channelId &&
      sourceKey(a.source) === sourceKey(assignment.source)
    ) {
      return;
    }

    resetForAssignment(a ?? null);

    if (!a) {
      setStatus('placeholder', 'Select a channel');
      return;
    }

    startPoll();
    resolveFlow({ force: false });
  }

  function setMuted(muted) {
    mutedFlag = !!muted;
    unmutedWanted = !mutedFlag;
    applyMuted();
  }

  function resync() {
    if (destroyed || !assignment) return;
    const a = assignment;
    resetForAssignment(a);
    startPoll();
    resolveFlow({ force: true });
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    run++;
    flowSeq++;
    clearTimers();
    stopPlayer();
    assignment = null;
  }

  return { setAssignment, resync, setMuted, destroy };
}
