import { TOKENS_KEY } from './auth/session.js';
import { createController } from './player/controller.js';
import { isApp } from './shell/fit.js';
import { createApi } from './spotify/api.js';
import { createDock } from './ui/dock.js';
import { mountMainWindow, setText } from './ui/main-window.js';
import { mountLibraryWindow } from './ui/library-window.js';
import { banner, mark, wordmark } from './ui/logo.js';
import { mountMenu } from './ui/menu.js';
import { mountQueueWindow } from './ui/queue-window.js';
import { note } from './ui/track-list.js';
import { createPet } from './mascot/pet.js';
import { mountYouTubeLibrary } from './youtube/library-pane.js';

const SESSION_ENDED = 'Your Spotify session ended. Log in again.';
const NO_TOKEN = 'Could not get a token from Spotify. Check your connection and reload.';
// Between tries at the token the SDK is waiting for.
const RETRY_MS = 5000;
const LOGGED_OUT = 'Open the menu to log in.';
const NOT_SET_UP = 'Spotify is not set up on this computer. YouTube works without it.';
const VOLUME_KEY = 'tapedeck.volume';
const SOURCE_KEY = 'tapedeck.source';
const VIEW_KEY = 'tapedeck.view';
const SOURCES = [['spotify', 'Spotify'], ['youtube', 'YouTube']];
// How often the YouTube queue is looked at, for changes nothing else tells of.
const QUEUE_POLL_MS = 500;
// Browsers do not go much narrower than this.
const WINDOW_WIDTH = 500;
// Room for Spotify's login page, which opens in the app's own window.
const LOGIN_SIZE = { width: 500, height: 750 };
// After these the player never becomes ready, so there is nothing to wait for.
const NEVER_READY = ['initialization_error', 'authentication_error', 'account_error'];
const SDK_ERRORS = [...NEVER_READY, 'playback_error', 'autoplay_failed'];

// Wires login, player and windows to the page. loadSdk resolves to the SDK's
// Spotify namespace; createYouTube(volume) makes YouTube's api and controller;
// skins, if given, is offered in the menu. spotifyReady is false without a client
// ID: there is then no way to log in, and YouTube is the source at first.
export function createApp({ session, storage, fetch, loadSdk, createYouTube, skins, spotifyReady = true }) {
  const loggedOut = spotifyReady ? LOGGED_OUT : NOT_SET_UP;
  const $ = (id) => document.getElementById(id);
  // What belongs to the current login; null while logged out. Callbacks that
  // answer late compare against it and do nothing once it has changed.
  let live = null;
  // Made by start(): the windows and the menu last as long as the page.
  let main;
  let library;
  let queue;
  let menu;
  let pet;
  // The source in use, and what each has: its part of the three windows, and its
  // controller once there is one. The hidden one stays as it was left.
  let source = 'spotify';
  const sides = { spotify: {}, youtube: {} };
  let switches = [];
  // Spotify's messages, kept while YouTube is the source.
  const messages = { status: '', error: '' };
  const dock = createDock({ storage, root: document.body, app: isApp(window), win: window });

  // Writes the messages and moves the mascot for the source in use.
  function render() {
    const side = sides[source];
    const spotify = source === 'spotify';
    setText($('status'), spotify ? messages.status : '');
    setText($('error'), spotify ? messages.error : '');
    setText($('player-error'), side.state?.error ?? '');
    pet.setPlaying(Boolean(side.playing));
    pet.setLoading(side.state?.coming, side.state?.loading, side.state?.track);
  }

  function showStatus(text) {
    messages.status = text;
    render();
  }

  function showError(text) {
    messages.error = text;
    render();
  }

  // The remembered volume, or full if there is none that can be used.
  function savedVolume() {
    const level = Number.parseFloat(storage.getItem(VOLUME_KEY));
    return level >= 0 && level <= 1 ? level : 1;
  }

  // One for both sources.
  let volume = savedVolume();

  function remember(key, value) {
    try {
      storage.setItem(key, String(value));
    } catch {
      // Storage is full or refuses writes: it is just not remembered.
    }
  }

  // Follows a controller. Only the source in use changes the screen, the mascot
  // and the volume; the other is paused again if it starts to play.
  function watch(side, controller) {
    side.controller = controller;
    side.volume = volume;
    return controller.subscribe((state) => {
      side.state = state;
      const playing = state.track && !state.paused ? state.track.uri : null;
      const started = playing && playing !== side.playing;
      side.playing = playing;
      const used = side === sides[source];
      if (state.volume !== side.volume) {
        side.volume = state.volume;
        if (used && state.volume !== volume) {
          volume = state.volume;
          remember(VOLUME_KEY, volume);
        }
      }
      // Command errors belong with the page's messages: a window can be collapsed.
      if (used) render();
      else if (started) controller.pause();
    });
  }

  const showAccount = (loggedIn, name = null) => menu.setAccount({ loggedIn, name });

  // Spotify's player without its controls: the logo, and what to do.
  function emptyPlayer(loggedIn) {
    const { player } = sides.spotify;
    player.className = '';
    // The Library window, which has the switch, may be hidden.
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.cmd = 'use-youtube';
    button.textContent = 'Use YouTube';
    button.addEventListener('click', () => setSource('youtube'));
    player.replaceChildren(banner(), ...(loggedIn ? [] : [note(loggedOut)]), button);
    dock.refresh();
  }

  // Spotify's part of the three windows, with nobody logged in.
  function emptySpotify() {
    sides.spotify.library.replaceChildren(note(loggedOut));
    sides.spotify.queue.replaceChildren(note(loggedOut));
    emptyPlayer(false);
  }

  function showLoggedOut() {
    const ended = live;
    live = null;
    ended?.ended.abort();
    ended?.unsubscribe?.();
    const { spotify } = sides;
    spotify.controller = spotify.queued = spotify.state = spotify.playing = null;
    ended?.player?.disconnect();
    emptySpotify();
    showAccount(false);
    showStatus('');
  }

  function endSession() {
    showLoggedOut();
    showError(SESSION_ENDED);
  }

  // getToken() gave nothing: either the login is over or Spotify is unreachable.
  function onNoToken() {
    if (storage.getItem(TOKENS_KEY)) showError(NO_TOKEN);
    else endSession();
  }

  const open = (options) => dock.add({ ...options, width: WINDOW_WIDTH });

  // The windows the player can show and hide.
  const panels = () => [
    { id: 'library', label: 'Library', win: library },
    {
      id: 'queue',
      label: 'Queue',
      win: queue,
      onToggle: (on) => Object.values(sides).forEach((side) => side.queued?.setActive(on)),
    },
  ];

  async function connect() {
    // Once per login.
    if (live) return;
    // ended is aborted when this login is over.
    const current = { ended: new AbortController() };
    live = current;
    showStatus('Connecting…');

    let Spotify;
    try {
      Spotify = await loadSdk();
    } catch {
      if (live !== current) return;
      showStatus('');
      showError('Could not load the Spotify player. Check your connection or content blocker.');
      return;
    }
    if (live !== current) return;

    // The SDK asks once and then waits, so what it asked is kept until answered.
    const waiting = [];
    let retry;
    const clearNoToken = () => { if (messages.error === NO_TOKEN) showError(''); };

    // For the SDK and the API client alike.
    async function getToken(rejected) {
      const token = await session.getToken(rejected);
      if (live !== current) return null;
      if (!token) onNoToken();
      // While the SDK waits, the player is still without its token.
      else if (!waiting.length) clearNoToken();
      return token;
    }

    async function answerSdk() {
      if (!waiting.length) return;
      const token = await getToken();
      clearTimeout(retry);
      if (live !== current) return;
      if (!token) {
        retry = setTimeout(answerSdk, RETRY_MS);
        return;
      }
      for (const done of waiting.splice(0)) done(token);
      clearNoToken();
    }

    const { signal } = current.ended;
    window.addEventListener('online', answerSdk, { signal });
    signal.addEventListener('abort', () => clearTimeout(retry));

    const player = new Spotify.Player({
      name: 'Tapedeck',
      volume,
      getOAuthToken: (done) => {
        waiting.push(done);
        return answerSdk();
      },
    });
    const api = createApi({
      getToken,
      fetch,
      onAuthLost: () => {
        if (live !== current) return;
        session.logout();
        endSession();
      },
    });
    // The menu does without the name if it cannot be had.
    api.me().then((name) => { if (live === current) showAccount(true, name); }).catch(() => {});
    // Before connect(), or it would miss ready and account_error.
    const controller = createController({ player, api, volume });

    const status = (text) => { if (live === current) showStatus(text); };
    player.addListener('ready', () => status(''));
    player.addListener('not_ready', () => status('Player went offline.'));
    for (const event of NEVER_READY) player.addListener(event, () => status(''));
    // The page only shows plain messages; the SDK's own words go to the console.
    for (const event of SDK_ERRORS) {
      player.addListener(event, (error) => console.warn(`Spotify ${event}:`, error?.message ?? ''));
    }

    const side = sides.spotify;
    const stopWatching = watch(side, controller);
    side.library.replaceChildren();
    mountLibraryWindow(side.library, { api, controller });
    side.queue.replaceChildren();
    const queued = mountQueueWindow(side.queue, { api, controller, active: queue.isVisible() });
    side.queued = queued;
    const unmount = mountMainWindow(side.player, controller, { panels: panels() });
    Object.assign(current, {
      player,
      unsubscribe: () => {
        stopWatching();
        unmount();
        queued.destroy();
      },
    });

    dock.refresh();

    if (!await player.connect() && live === current) {
      showStatus('');
      showError('The player could not connect to Spotify.');
    }
  }

  // The first time YouTube is the source. It then lasts as long as the page.
  function openYouTube() {
    const side = sides.youtube;
    const { api, controller } = createYouTube(volume);
    mountYouTubeLibrary(side.library, { api, controller });
    side.queued = mountQueueWindow(side.queue, {
      api: controller, controller, active: queue.isVisible(), delay: 0, poll: QUEUE_POLL_MS,
    });
    mountMainWindow(side.player, controller, {
      panels: panels(),
      youtube: true,
      wave: storage.getItem(VIEW_KEY) === 'wave',
      onWave: (on) => remember(VIEW_KEY, on ? 'wave' : 'bars'),
    });
    watch(side, controller);
  }

  // Shows the parts of the source in use and hides the other's.
  function show() {
    for (const [name, side] of Object.entries(sides)) {
      for (const el of [side.player, side.library, side.queue]) el.hidden = name !== source;
    }
    for (const button of switches) button.setAttribute('aria-pressed', button.dataset.source === source);
    // Each player has its own buttons for the same windows.
    for (const button of main.body.querySelectorAll('[data-toggle]')) {
      button.setAttribute('aria-pressed', (button.dataset.toggle === 'library' ? library : queue).isVisible());
    }
    render();
    dock.refresh();
  }

  function setSource(name) {
    if (name === source) return;
    const left = sides[source];
    source = name;
    remember(SOURCE_KEY, name);
    left.controller?.pause();
    if (left === sides.youtube) left.controller?.release();
    const side = sides[name];
    if (side.controller && side.volume !== volume) side.controller.setVolume(volume);
    show();
    if (name === 'youtube') {
      if (!side.controller) openYouTube();
    } else if (storage.getItem(TOKENS_KEY)) connect();
  }

  // Makes each window's two parts, and the buttons that choose between them.
  function makeSides() {
    const row = document.createElement('div');
    row.className = 'search-row';
    switches = SOURCES.map(([name, label]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.source = name;
      button.textContent = label;
      button.addEventListener('click', () => setSource(name));
      return button;
    });
    row.append(...switches);
    library.body.classList.add('library');
    library.body.append(row);
    for (const side of Object.values(sides)) {
      side.player = document.createElement('div');
      side.library = document.createElement('div');
      side.queue = document.createElement('div');
      side.library.className = side.queue.className = 'library';
      main.body.append(side.player);
      library.body.append(side.library);
      queue.body.append(side.queue);
    }
  }

  async function start() {
    const returning = location.pathname === '/callback';
    // Coming back from logging in is choosing Spotify.
    if (returning) remember(SOURCE_KEY, 'spotify');
    else if ((storage.getItem(SOURCE_KEY) ?? (spotifyReady ? 'spotify' : 'youtube')) === 'youtube') source = 'youtube';
    main = open({ id: 'main', title: 'Tapedeck' });
    const titleBar = main.el.querySelector('.window-title');
    titleBar.replaceChildren(mark(), wordmark());
    menu = mountMenu(titleBar, {
      skins,
      onLogin: () => {
        if (!spotifyReady) {
          setSource('spotify');
          showError(NOT_SET_UP);
          return undefined;
        }
        dock.makeRoom(LOGIN_SIZE);
        return session.login();
      },
      onLogout: () => {
        session.logout();
        showError('');
        showLoggedOut();
      },
    });
    // It lives in the title bar, which it makes a little taller.
    pet = createPet(main.el, { reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches });
    library = open({ id: 'library', title: 'Library' });
    queue = open({ id: 'queue', title: 'Queue', visible: false });
    makeSides();
    show();
    if (source === 'youtube') openYouTube();

    if (returning) {
      showStatus('Connecting…');
      if (!await session.handleCallback(location.href)) {
        showError(`Spotify login failed. Open the app at ${location.origin} and try again.`);
      }
      // Drop the one-time code from the address bar and history.
      history.replaceState(null, '', '/');
    }

    const hadLogin = Boolean(storage.getItem(TOKENS_KEY));
    // A refresh can take a while, and the page must not sit blank meanwhile.
    showStatus(hadLogin ? 'Connecting…' : '');
    showAccount(hadLogin);
    const token = await session.getToken();
    const loggedIn = Boolean(storage.getItem(TOKENS_KEY));
    showAccount(loggedIn);
    // Choosing Spotify may have connected meanwhile.
    if (!live) {
      if (loggedIn) emptyPlayer(true);
      else emptySpotify();
    }
    // The SDK is only fetched once Spotify is the source and there is a login.
    if (token && source === 'spotify') {
      connect();
      return;
    }
    if (!live) showStatus('');
    if (hadLogin) onNoToken();
  }

  return { start };
}
