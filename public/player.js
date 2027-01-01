// Thin wrapper around the YouTube IFrame Player API.
// One module-level promise loads the API script; createPlayer makes one player.
// The player is only ever driven by code: no YouTube controls or keyboard access.

let apiPromise = null;

export function loadYouTubeApi() {
  if (apiPromise) return apiPromise;

  apiPromise = new Promise((resolve, reject) => {
    if (window.YT && window.YT.Player) {
      resolve(window.YT);
      return;
    }

    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === 'function') {
        try { previous(); } catch { /* ignore foreign callback errors */ }
      }
      if (window.YT && window.YT.Player) resolve(window.YT);
      else reject(new Error('YouTube API loaded without Player'));
    };

    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      // Allow a later retry to try loading the script again.
      apiPromise = null;
      reject(new Error('Failed to load YouTube API'));
    };
    document.head.appendChild(script);
  });

  return apiPromise;
}

export function createPlayer(hostEl, { videoId, onReady, onError, onStateChange }) {
  const div = document.createElement('div');
  hostEl.appendChild(div);

  let destroyed = false;
  let player = null;
  let ready = false;

  // The wrapper is returned immediately; the player is created once the
  // IFrame API script has loaded. Calls made before then are ignored, and
  // `onReady` fires after tiles.js has applied the desired audio state.
  const events = {
    onReady: () => {
      if (destroyed) return;
      ready = true;
      try {
        player.mute();
        player.playVideo();
      } catch { /* player may already be gone */ }
      if (typeof onReady === 'function') onReady();
    },
    onError: (e) => {
      if (destroyed) return;
      if (typeof onError === 'function') onError(e && e.data);
    },
    onStateChange: (e) => {
      if (destroyed) return;
      if (typeof onStateChange === 'function') onStateChange(e && e.data);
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
    try { player[name](...args); } catch { /* player may already be gone */ }
  };

  return {
    mute() { call('mute'); },
    unmute() { call('unMute'); },
    setVolume(volume) {
      const v = Math.max(0, Math.min(100, Math.round(Number(volume) || 0)));
      call('setVolume', v);
    },
    play() { call('playVideo'); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ready = false;
      try {
        if (player && typeof player.destroy === 'function') player.destroy();
      } catch { /* ignore */ }
      player = null;
      if (div.parentNode) div.parentNode.removeChild(div);
    },
  };
}
