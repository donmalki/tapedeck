import './styles.css';
import './mascot/mascot.css';
import { createApp } from './app.js';
import { createSession } from './auth/session.js';
import { createSkins } from './skins/loader.js';
import { createYouTubeApi } from './youtube/api.js';
import { createYouTubeController } from './youtube/controller.js';

const SDK_URL = 'https://sdk.scdn.co/spotify-player.js';

const clientId = import.meta.env.VITE_SPOTIFY_CLIENT_ID;

function loadSdk() {
  if (window.Spotify) return Promise.resolve(window.Spotify);
  return new Promise((resolve, reject) => {
    window.onSpotifyWebPlaybackSDKReady = () => resolve(window.Spotify);
    const script = document.createElement('script');
    script.src = SDK_URL;
    script.onerror = reject;
    document.head.append(script);
  });
}

// Called the first time YouTube is the source: the controller contacts the helper.
function createYouTube(volume) {
  const api = createYouTubeApi({ fetch: window.fetch.bind(window) });
  const controller = createYouTubeController({
    api, audio: new Audio(), MediaSource: window.MediaSource, volume, mediaSession: navigator.mediaSession,
  });
  return { api, controller };
}

// Only the built app is kept on the computer: while developing, files change.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js');
  navigator.storage?.persist?.();
}

// Applied whether or not there is a login, so the whole page is skinned.
const skins = createSkins({
  storage: localStorage,
  fetch: window.fetch.bind(window),
  root: document.documentElement,
});

createApp({
  session: createSession({
    clientId,
    redirectUri: `${location.origin}/callback`,
    storage: localStorage,
    fetch: window.fetch.bind(window),
    navigate: (url) => location.assign(url),
  }),
  storage: localStorage,
  fetch: window.fetch.bind(window),
  loadSdk,
  createYouTube,
  skins,
  spotifyReady: Boolean(clientId),
}).start();
