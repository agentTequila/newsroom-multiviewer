// One tile's live engine: resolve a channel's current live video, mount a clean
// player, cover every non-playing state, follow stream restarts and self-heal.
// The DOM elements and player factory are injected so the module stays testable.

import { createPlayer as defaultCreatePlayer } from './player.js';

const YT_ENDED = 0;
const YT_PLAYING = 1;
const YT_PAUSED = 2;
const YT_BUFFERING = 3;

export const TILE_TIMINGS = {
  playerPollMs: 120_000,
  retryMs: 60_000,
  problemFirstMs: 5_000,
  problemRepeatMs: 30_000,
  pauseRecoverMs: 2_000,
  visibilityStaleMs: 30_000,
  liveEdgeToleranceSec: 30,
  flashMs: 5_000,
};

function isFixed(snapshot) {
  return !!snapshot && snapshot.source && snapshot.source.type === 'youtubeVideo';
}

function clockLabel(timestamp) {
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function createTile(options) {
  const {
    tileEl,
    playerHostEl,
    coverEl,
    statusEl,
    detailEl,
    flashEl,
    now = Date.now,
    resolveSource,
    createPlayerImpl = defaultCreatePlayer,
    getAutoUpdate,
    getQuality,
    getDocumentHidden = () => typeof document !== 'undefined' && document.hidden === true,
    onStatus,
    onRestart,
  } = options;

  let timings = { ...TILE_TIMINGS, ...(options.timings || {}) };
  let autoUpdate = typeof getAutoUpdate === 'function' ? getAutoUpdate() !== false : true;
  let desiredQuality = typeof getQuality === 'function' ? (getQuality() || 'auto') : 'auto';

  let snapshot = null;
  let status = 'placeholder';
  let label = defaultLabel('placeholder');
  let videoId = null;
  let player = null;
  let fallbackIframe = null;
  let playerSeq = 0;
  let runToken = 0;
  let timerId = null;
  let pauseTimerId = null;
  let flashTimerId = null;
  let badIds = new Set();
  let embedBlocked = false;
  let lastResolveAt = 0;
  let pendingRestartNotice = null;
  let desiredAudio = { unmuted: false, volume: 100 };
  let liveEdgeSeeked = false;

  function defaultLabel(s) {
    const fixed = isFixed(snapshot);
    switch (s) {
      case 'placeholder': return 'Select a channel';
      case 'resolving': return 'Checking live stream…';
      case 'loading': return 'Connecting…';
      case 'playing': return '';
      case 'offline':
        return autoUpdate ? 'Channel is offline — retrying' : 'Channel is offline — Resync';
      case 'error':
        return autoUpdate
          ? "Couldn't check live stream — retrying"
          : "Couldn't load this stream — Resync";
      case 'problem':
        if (fixed) return 'Stream problem';
        return autoUpdate ? 'Stream problem — retrying' : 'Stream stopped — Resync';
      case 'ended': return 'Stream ended';
      case 'unavailable': return "This stream can't be embedded";
      default: return '';
    }
  }

  function emit() {
    if (typeof onStatus === 'function') {
      try {
        onStatus({ status, label, snapshot, videoId, tileEl });
      } catch { /* UI callbacks must not break the tile */ }
    }
  }

  function paint() {
    if (tileEl) tileEl.dataset.status = status;
    if (statusEl) statusEl.textContent = label;
    if (detailEl) detailEl.textContent = '';
    if (coverEl) coverEl.hidden = status === 'playing';
    emit();
  }

  function setStatus(next, labelOverride) {
    status = next;
    label = labelOverride !== undefined ? labelOverride : defaultLabel(next);
    paint();
  }

  function refreshLabels() {
    if (status === 'offline' || status === 'error' || status === 'problem') {
      label = defaultLabel(status);
      paint();
    }
  }

  function cancelTimer() {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  }

  function cancelPauseTimer() {
    if (pauseTimerId !== null) {
      clearTimeout(pauseTimerId);
      pauseTimerId = null;
    }
  }

  function cancelFlash() {
    if (flashTimerId !== null) {
      clearTimeout(flashTimerId);
      flashTimerId = null;
    }
    if (flashEl) flashEl.hidden = true;
  }

  function schedule(ms, fn) {
    cancelTimer();
    timerId = setTimeout(() => {
      timerId = null;
      fn();
    }, ms);
  }

  function destroyFallback() {
    if (!fallbackIframe) return;
    try { fallbackIframe.remove(); } catch { /* ignore */ }
    fallbackIframe = null;
  }

  function destroyPlayer() {
    playerSeq++;
    const p = player;
    player = null;
    if (p) {
      try { p.destroy(); } catch { /* ignore */ }
    }
    destroyFallback();
  }

  function applyAudio() {
    if (!player) return;
    if (desiredAudio.unmuted) {
      player.unmute();
      player.setVolume(desiredAudio.volume);
    } else {
      player.mute();
    }
  }

  function liveEdgeSnapshot() {
    if (!player) return null;
    let data = null;
    try {
      data = typeof player.getVideoData === 'function' ? player.getVideoData() : null;
    } catch {
      return null;
    }
    if (!data || data.isLive !== true) return null;
    let progress = null;
    try {
      progress = typeof player.getProgressState === 'function' ? player.getProgressState() : null;
    } catch {
      progress = null;
    }
    let liveEdge = NaN;
    let current = NaN;
    if (progress && typeof progress === 'object') {
      const end = Number(progress.seekableEnd);
      const progressCurrent = Number(progress.current);
      if (Number.isFinite(end) && end > 0) {
        liveEdge = end;
        if (Number.isFinite(progressCurrent) && progressCurrent > 0) current = progressCurrent;
      }
    }
    if (!Number.isFinite(current)) {
      try {
        current = Number(typeof player.getCurrentTime === 'function' ? player.getCurrentTime() : NaN);
      } catch {
        return null;
      }
    }
    if (!Number.isFinite(liveEdge)) {
      try {
        liveEdge = Number(typeof player.getDuration === 'function' ? player.getDuration() : NaN);
      } catch {
        return null;
      }
    }
    if (!Number.isFinite(liveEdge) || !Number.isFinite(current) || liveEdge <= 0) return null;
    return { liveEdge, gap: liveEdge - current };
  }

  function syncLiveEdge({ force = false } = {}) {
    if (!player) return;
    const edge = liveEdgeSnapshot();
    if (!edge) return;
    if (edge.gap <= timings.liveEdgeToleranceSec) return;
    if (!force && liveEdgeSeeked) return;
    liveEdgeSeeked = true;
    try { player.seekTo(edge.liveEdge, true); } catch { /* ignore */ }
  }

  function showRestartFlash(at) {
    if (!flashEl) return;
    if (flashTimerId !== null) clearTimeout(flashTimerId);
    flashEl.textContent = `Stream restarted — updated ${clockLabel(at)}`;
    flashEl.hidden = false;
    flashTimerId = setTimeout(() => {
      flashTimerId = null;
      if (flashEl) flashEl.hidden = true;
    }, timings.flashMs);
  }

  function scheduleLivePoll() {
    if (!autoUpdate) return;
    schedule(timings.playerPollMs, () => {
      runResolve({ force: false, reason: 'poll' });
    });
  }

  function mountChannelEmbed(channelId) {
    destroyPlayer();
    videoId = null;
    setStatus('loading');
    const origin = (typeof window !== 'undefined' && window.location && window.location.origin) ? window.location.origin : '';
    const src = 'https://www.youtube.com/embed/live_stream?channel=' + encodeURIComponent(channelId)
      + '&autoplay=1&mute=1&controls=0&rel=0&modestbranding=1&playsinline=1&iv_load_policy=3&cc_load_policy=0&enablejsapi=1'
      + (origin ? '&origin=' + encodeURIComponent(origin) : '');
    const iframe = document.createElement('iframe');
    iframe.src = src;
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture';
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.title = snapshot ? (snapshot.name || 'Live stream') : 'Live stream';
    iframe.style.width = '100%';
    iframe.style.height = '100%';
    iframe.style.border = '0';
    iframe.onload = () => {
      if (fallbackIframe !== iframe) return;
      setStatus('playing');
    };
    fallbackIframe = iframe;
    playerHostEl.appendChild(iframe);
  }

  function mountPlayer(id) {
    const seq = ++playerSeq;
    liveEdgeSeeked = false;
    setStatus('loading');
    const p = createPlayerImpl(playerHostEl, {
      videoId: id,
      quality: desiredQuality,
      onReady: () => {
        if (seq !== playerSeq) return;
        applyAudio();
      },
      onError: (code) => {
        if (seq !== playerSeq) return;
        handlePlayerError(code);
      },
      onStateChange: (state) => {
        if (seq !== playerSeq) return;
        handlePlayerState(state);
      },
    });
    if (seq !== playerSeq) {
      try { if (p && p.destroy) p.destroy(); } catch { /* ignore */ }
      return;
    }
    player = p;
    applyAudio();
  }

  function handlePauseTimeout(seq) {
    if (seq !== playerSeq) return;
    if (!player || status === 'playing') return;
    handleProblem(videoId);
  }

  function handlePlayerState(state) {
    if (state === YT_PLAYING) {
      cancelPauseTimer();
      const wasNotPlaying = status !== 'playing';
      if (wasNotPlaying) {
        setStatus('playing');
      }
      applyAudio();
      syncLiveEdge();
      if (pendingRestartNotice !== null) {
        const at = pendingRestartNotice;
        pendingRestartNotice = null;
        showRestartFlash(at);
        if (typeof onRestart === 'function') {
          try { onRestart({ at, snapshot }); } catch { /* ignore */ }
        }
      }
      return;
    }

    if (state === YT_PAUSED) {
      if (getDocumentHidden()) return;
      cancelPauseTimer();
      setStatus('loading', 'Resuming stream…');
      try { if (player) player.play(); } catch { /* ignore */ }
      const seq = playerSeq;
      pauseTimerId = setTimeout(() => {
        pauseTimerId = null;
        handlePauseTimeout(seq);
      }, timings.pauseRecoverMs);
      return;
    }

    if (state === YT_ENDED) {
      cancelPauseTimer();
      const endedId = videoId;
      destroyPlayer();
      videoId = null;
      pendingRestartNotice = null;
      cancelTimer();
      if (isFixed(snapshot)) {
        setStatus('ended');
        return;
      }
      handleProblem(endedId);
      return;
    }

    // Buffering / cued / unstarted: keep the cover up; never expose YouTube's
    // own paused/ended chrome underneath.
    if (status === 'playing') setStatus('loading');
  }

  function handleProblem(badId) {
    if (badId) badIds.add(badId);
    destroyPlayer();
    videoId = null;
    pendingRestartNotice = null;
    cancelPauseTimer();
    cancelTimer();
    if (!snapshot) {
      setStatus('placeholder');
      return;
    }
    setStatus('problem');
    if (isFixed(snapshot)) return;
    if (autoUpdate) {
      schedule(timings.problemFirstMs, () => {
        runResolve({ force: true, reason: 'problem' });
      });
    }
  }

  function handlePlayerError(code) {
    if (code === 101 || code === 150) {
      embedBlocked = true;
      destroyPlayer();
      videoId = null;
      pendingRestartNotice = null;
      cancelPauseTimer();
      cancelTimer();
      setStatus('unavailable');
      return;
    }
    if (isFixed(snapshot)) {
      destroyPlayer();
      videoId = null;
      pendingRestartNotice = null;
      cancelPauseTimer();
      cancelTimer();
      setStatus('problem');
      return;
    }
    handleProblem(videoId);
  }

  async function runResolve({ force = false, reason = 'poll', remountSame = false } = {}) {
    if (!snapshot) return;
    const token = runToken;
    cancelTimer();
    lastResolveAt = now();
    let result;
    try {
      result = await resolveSource(snapshot, { force });
    } catch {
      result = { status: 'error' };
    }
    if (token !== runToken) return;
    lastResolveAt = now();
    if (!result || typeof result !== 'object') result = { status: 'error' };

    if (result.status === 'live' && typeof result.videoId === 'string' && result.videoId) {
      const newId = result.videoId;

      if (badIds.has(newId)) {
        destroyPlayer();
        videoId = null;
        pendingRestartNotice = null;
        setStatus('problem');
        if (!isFixed(snapshot) && autoUpdate) {
          schedule(timings.problemRepeatMs, () => {
            runResolve({ force: true, reason: 'problem' });
          });
        }
        return;
      }

      const previousId = videoId;
      const alreadyMounted = player !== null && previousId === newId;
      if (!alreadyMounted || remountSame) {
        destroyPlayer();
        videoId = newId;
        pendingRestartNotice = previousId && previousId !== newId ? now() : null;
        mountPlayer(newId);
      }
      if (!isFixed(snapshot)) scheduleLivePoll();
      return;
    }

    if (result.status === 'live') {
      // Invalid live result: treat as a lookup error.
      result = { status: 'error' };
    }

    if (result.status === 'offline') {
      if (isFixed(snapshot)) {
        destroyPlayer();
        videoId = null;
        setStatus('offline');
        return;
      }
      destroyPlayer();
      videoId = null;
      pendingRestartNotice = null;
      cancelPauseTimer();
      setStatus('offline');
      if (autoUpdate) {
        schedule(timings.retryMs, () => {
          runResolve({ force: false, reason: 'retry' });
        });
      }
      return;
    }

        // Lookup error / anything else.
    if (player) {
      // Keep playing through lookup failures; try again later.
      if (!isFixed(snapshot) && autoUpdate) {
        schedule(timings.retryMs, () => {
          runResolve({ force: false, reason: 'retry' });
        });
      }
      return;
    }
    // Client-side fallback: load channel live embed directly (user IP) when server lookup fails.
    if (snapshot && snapshot.source && snapshot.source.type === 'youtubeChannel' && snapshot.source.channelId) {
      if (!fallbackIframe) mountChannelEmbed(snapshot.source.channelId);
      if (!isFixed(snapshot) && autoUpdate) schedule(timings.retryMs, () => { runResolve({ force: true, reason: 'retry' }); });
      return;
    }
    setStatus('error');
    if (!isFixed(snapshot) && autoUpdate) {
      schedule(timings.retryMs, () => {
        runResolve({ force: false, reason: 'retry' });
      });
    }
  }

  function setChannel(nextSnapshot) {
    runToken++;
    cancelTimer();
    cancelPauseTimer();
    cancelFlash();
    destroyPlayer();
    videoId = null;
    badIds = new Set();
    embedBlocked = false;
    lastResolveAt = 0;
    pendingRestartNotice = null;
    snapshot = nextSnapshot ? { ...nextSnapshot, source: { ...nextSnapshot.source } } : null;

    if (!snapshot) {
      setStatus('placeholder');
      return;
    }
    setStatus('resolving');
    runResolve({ force: false, reason: 'assign' });
  }

  function resync() {
    if (!snapshot) return;
    cancelTimer();
    cancelPauseTimer();
    cancelFlash();
    badIds = new Set();
    embedBlocked = false;
    pendingRestartNotice = null;

    // Manual resync should always refresh the actual player (same videoId too)
    // so a DVR-drifted/stuck stream jumps back to the real live edge.
    // We still avoid destroying first: resolve, then remount on result.
    if (player && videoId) {
      runResolve({ force: true, reason: 'resync', remountSame: true });
      return;
    }

    runToken++;
    destroyPlayer();
    videoId = null;
    setStatus('resolving');
    runResolve({ force: true, reason: 'resync', remountSame: true });
  }

  function setAudio({ unmuted = false, volume = 100 } = {}) {
    desiredAudio = { unmuted: unmuted === true, volume: Math.max(0, Math.min(100, Math.round(Number(volume) || 0))) };
    applyAudio();
  }

  function setQuality(next) {
    const q = next === '1080p' || next === '720p' ? next : 'auto';
    if (q === desiredQuality) return;
    desiredQuality = q;
    if (player && typeof player.setPlaybackQuality === 'function') {
      try { player.setPlaybackQuality(q); } catch {}
    }
  }

  function setAutoUpdate(on) {
    const next = on !== false;
    if (next === autoUpdate) return;
    autoUpdate = next;

    if (!autoUpdate) {
      cancelTimer();
      refreshLabels();
      return;
    }

    // Turning auto-update back ON: re-arm labels and immediately check every
    // visibly assigned channel tile once (non-forced).
    refreshLabels();
    if (!snapshot || embedBlocked) return;
    if (isFixed(snapshot)) {
      // Fixed videos never auto-loop; they stay terminal until Resync.
      return;
    }
    if (status === 'placeholder') return;
    runResolve({ force: false, reason: 'auto-on' });
  }

  function handleVisibility(visible) {
    if (!snapshot) return;
    if (!visible) return;

    if (player && status !== 'playing' && !embedBlocked) {
      try { player.play(); } catch { /* ignore */ }
    }
    syncLiveEdge({ force: true });

    if (
      autoUpdate &&
      !embedBlocked &&
      !isFixed(snapshot) &&
      status !== 'resolving' &&
      status !== 'unavailable' &&
      lastResolveAt > 0 &&
      now() - lastResolveAt > timings.visibilityStaleMs
    ) {
      runResolve({ force: false, reason: 'visible' });
    }
  }

  function destroy() {
    runToken++;
    cancelTimer();
    cancelPauseTimer();
    cancelFlash();
    destroyPlayer();
    snapshot = null;
    videoId = null;
    badIds = new Set();
    embedBlocked = false;
    pendingRestartNotice = null;
    status = 'placeholder';
    label = defaultLabel('placeholder');
    if (tileEl) tileEl.dataset.status = 'placeholder';
    if (coverEl) coverEl.hidden = false;
    if (statusEl) statusEl.textContent = label;
    if (detailEl) detailEl.textContent = '';
  }

  // Initial placeholder paint.
  paint();

  return {
    setChannel,
    resync,
    setAudio,
    setAutoUpdate,
    setQuality,
    handleVisibility,
    destroy,
    getStatus: () => status,
    getLabel: () => label,
    getVideoId: () => videoId,
    getSnapshot: () => snapshot,
    // Test seam: lets timing-sensitive checks advance without waiting minutes.
    _setTimings(next) {
      timings = { ...timings, ...next };
    },
  };
}
