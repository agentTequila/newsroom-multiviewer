// YouTube IFrame player wrapper for tile live engines.

const PLAYBACK = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
};

export function qualityToYt(quality) {
  if (quality === '1080p') return 'hd1080';
  if (quality === '720p') return 'hd720';
  return null; // auto
}

export function loadYouTubeApi() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('YouTube IFrame API requires a browser window'));
  }
  if (window.YT && typeof window.YT.Player === 'function') return Promise.resolve(window.YT);
  if (window.__ytApiPromise) return window.__ytApiPromise;

  window.__ytApiPromise = new Promise((resolve, reject) => {
    const prior = window.onYouTubeIframeAPIReady;
    let done = false;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { script.removeEventListener('error', onError); } catch {}
      if (typeof prior === 'function' && window.onYouTubeIframeAPIReady === wrapped) {
        window.onYouTubeIframeAPIReady = prior;
      }
      fn(value);
    };
    const wrapped = () => {
      try { if (typeof prior === 'function') prior(); } catch {}
      if (window.YT && typeof window.YT.Player === 'function') finish(resolve, window.YT);
    };
    const onError = () => finish(reject, new Error('Failed to load YouTube IFrame API'));
    const timer = setTimeout(() => finish(reject, new Error('Timed out loading YouTube IFrame API')), 15000);

    window.onYouTubeIframeAPIReady = wrapped;
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = onError;
    (document.head || document.body || document.documentElement).appendChild(script);
  }).catch((err) => {
    // Allow a later retry if the network/script failed.
    window.__ytApiPromise = null;
    throw err;
  });

  return window.__ytApiPromise;
}

export function createPlayer(hostEl, { videoId, quality = 'auto', onReady, onError, onStateChange }) {
  const div = document.createElement('div');
  hostEl.appendChild(div);

  let destroyed = false;
  let player = null;
  let ready = false;
  let currentQuality = quality;
  let lastProgressState = null;
  let messageTarget = null;

  const handleWindowMessage = (event) => {
    if (!messageTarget || event.source !== messageTarget) return;
    let data = event.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch { return; }
    }
    if (!data || data.event !== 'infoDelivery' || !data.info) return;
    const progress = data.info.progressState;
    if (progress && typeof progress === 'object') lastProgressState = progress;
  };

  const detachProgressListener = () => {
    if (messageTarget && typeof window !== 'undefined') {
      window.removeEventListener('message', handleWindowMessage);
    }
    messageTarget = null;
  };

  const attachProgressListener = (p) => {
    if (!p || typeof window === 'undefined' || typeof p.getIframe !== 'function') return;
    try {
      const iframe = p.getIframe();
      const target = iframe && iframe.contentWindow;
      if (!target || target === messageTarget) return;
      detachProgressListener();
      messageTarget = target;
      window.addEventListener('message', handleWindowMessage);
    } catch { /* ignore */ }
  };

  const applyQuality = () => {
    const ytq = qualityToYt(currentQuality);
    if (!ytq) return;
    call('setPlaybackQualityRange', ytq, ytq);
    call('setPlaybackQuality', ytq);
  };

  // The wrapper is returned immediately; the player is created once the
  // IFrame API script has loaded. Calls made before then are ignored, and
  // `onReady` fires after tiles.js has applied the desired audio state.
  const events = {
    onReady: (e) => {
      if (destroyed) return;
      ready = true;
      player = e && e.target ? e.target : player;
      attachProgressListener(player);
      applyQuality();
      try { if (typeof onReady === 'function') onReady(player); } catch {}
    },
    onError: (e) => {
      if (destroyed) return;
      const code = e && typeof e.data === 'number' ? e.data : 0;
      try { if (typeof onError === 'function') onError(code); } catch {}
    },
    onStateChange: (e) => {
      if (destroyed) return;
      const code = e && typeof e.data === 'number' ? e.data : -2;
      if (code === PLAYBACK.PLAYING || code === PLAYBACK.BUFFERING) applyQuality();
      try { if (typeof onStateChange === 'function') onStateChange(code); } catch {}
    },
  };

  loadYouTubeApi().then(
    (YT) => {
      if (destroyed) return;
      try {
        player = new YT.Player(div, {
          videoId,
          playerVars: {
            autoplay: 1,
            mute: 1,
            controls: 0,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            iv_load_policy: 3,
            fs: 0,
            disablekb: 1,
            origin: window.location.origin,
          },
          events,
        });
        attachProgressListener(player);
      } catch {
        if (typeof onError === 'function') onError(2);
      }
    },
    () => {
      if (!destroyed && typeof onError === 'function') onError(2);
    },
  );

  const call = (name, ...args) => {
    if (destroyed || !ready || !player || typeof player[name] !== 'function') return;
    try { return player[name](...args); } catch {}
  };

  return {
    play() { call('playVideo'); },
    pause() { call('pauseVideo'); },
    mute() { call('mute'); },
    unmute() { call('unMute'); },
    setVolume(value) {
      const v = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
      call('setVolume', v);
    },
    setPlaybackQuality(next) {
      currentQuality = next;
      applyQuality();
    },
    getCurrentTime() {
      return call('getCurrentTime');
    },
    getDuration() {
      return call('getDuration');
    },
    getVideoData() {
      return call('getVideoData');
    },
    getProgressState() {
      return lastProgressState;
    },
    seekTo(seconds, allowSeekAhead = true) {
      call('seekTo', seconds, allowSeekAhead);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      detachProgressListener();
      lastProgressState = null;
      const p = player;
      player = null;
      ready = false;
      if (p && typeof p.destroy === 'function') {
        try { p.destroy(); } catch {}
      } else {
        try { div.remove(); } catch {}
      }
    },
  };
}
