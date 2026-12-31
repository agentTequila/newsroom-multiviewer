// Thin wrapper around the YouTube IFrame Player API.
// One module-level promise loads the API script; createPlayer makes one player.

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

  const events = {
    onReady: (e) => {
      if (destroyed) return;
      try {
        player.mute();
        player.playVideo();
      } catch { /* player may already be gone */ }
      if (typeof onReady === 'function') onReady(e);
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

  player = new window.YT.Player(div, {
    videoId,
    playerVars: {
      autoplay: 1,
      mute: 1,
      controls: 0,
      rel: 0,
      playsinline: 1,
      iv_load_policy: 3,
      fs: 0,
      disablekb: 1,
      origin: window.location.origin,
    },
    events,
  });

  return {
    mute() {
      try {
        if (player && typeof player.mute === 'function') player.mute();
      } catch { /* ignore */ }
    },
    unmute() {
      try {
        if (player && typeof player.unMute === 'function') player.unMute();
        if (player && typeof player.setVolume === 'function') player.setVolume(100);
      } catch { /* ignore */ }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      try {
        if (player && typeof player.destroy === 'function') player.destroy();
      } catch { /* ignore */ }
      player = null;
      if (div.parentNode) div.parentNode.removeChild(div);
    },
  };
}
