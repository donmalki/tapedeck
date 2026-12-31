import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { createSession, TOKENS_KEY } from '../src/auth/session.js';

// The real page, so that the ids the app looks up cannot drift from it.
const PAGE = readFileSync('index.html', 'utf8').split(/<body>|<\/body>/)[1];
const SESSION_ENDED = 'Your Spotify session ended. Log in again.';
const NO_TOKEN = 'Could not get a token from Spotify. Check your connection and reload.';

let storage, players, tokenReply, apiReply, fetch, loadSdk, onConnect, session;

function fakeStorage() {
  const items = new Map();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key),
  };
}

class FakePlayer {
  constructor(options) {
    this.options = options;
    this.listeners = {};
    this.disconnect = vi.fn();
    this.activateElement = vi.fn();
    this.pause = vi.fn().mockResolvedValue();
    this.setVolume = vi.fn().mockResolvedValue();
    this.getCurrentState = vi.fn().mockResolvedValue(null);
    players.push(this);
  }

  addListener(event, fn) {
    (this.listeners[event] ??= []).push(fn);
  }

  emit(event, data = {}) {
    this.listeners[event]?.forEach((fn) => fn(data));
  }

  connect() {
    return onConnect(this);
  }
}

const sdkState = {
  paused: true,
  position: 0,
  shuffle: false,
  repeat_mode: 0,
  track_window: { current_track: { uri: 'spotify:track:a', name: 'A', artists: [{ name: 'X' }], duration_ms: 3000 } },
};

const response = (status, body = {}) => ({ ok: status < 300, status, json: async () => body });

const login = (expiresIn = 3_600_000) => storage.setItem(TOKENS_KEY, JSON.stringify({
  accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + expiresIn,
}));
// From here on getToken() has to refresh, and gets whatever tokenReply says.
const expire = () => login(0);
const revoke = () => {
  expire();
  tokenReply = async () => response(400, { error: 'invalid_grant' });
};
const goOffline = () => {
  expire();
  tokenReply = async () => { throw new TypeError('offline'); };
};

const $ = (id) => document.getElementById(id);
const mainWindow = () => document.querySelector('.window[data-id=main]');
const allWindows = () => [...document.querySelectorAll('.window')];
const part = (name) => mainWindow().querySelector(`[data-part=${name}]`);
const click = (cmd) => mainWindow().querySelector(`[data-cmd=${cmd}]`).click();
const settle = () => new Promise((resolve) => setTimeout(resolve));
const menu = () => document.querySelector('.menu');
const menuItem = (cmd) => menu()?.querySelector(`[data-cmd=${cmd}]`);

async function start() {
  await createApp({ session, storage, fetch, loadSdk }).start();
  await settle();
  return players[0];
}

function expectLoggedOut() {
  expect(menuItem('login').hidden).toBe(false);
  expect(menuItem('logout').hidden).toBe(true);
  // The player stays, without its controls.
  expect(allWindows().map((el) => el.hidden)).toEqual([false, false, true]);
  expect(mainWindow().querySelector('[data-cmd=play]')).toBeNull();
  expect(players[0].disconnect).toHaveBeenCalledTimes(1);
}

function expectStillLoggedIn() {
  expect(storage.getItem(TOKENS_KEY)).not.toBeNull();
  expect(menuItem('login').hidden).toBe(true);
  expect(menuItem('logout').hidden).toBe(false);
  expect(mainWindow().hidden).toBe(false);
  expect(players[0].disconnect).not.toHaveBeenCalled();
}

beforeEach(() => {
  document.body.innerHTML = PAGE;
  history.replaceState(null, '', '/');
  storage = fakeStorage();
  players = [];
  tokenReply = async () => response(200, { access_token: 'new', expires_in: 3600 });
  // Reads get an empty page, commands no content.
  apiReply = async (url, options) => (options.method === 'GET' ? response(200, { items: [], next: null }) : response(204));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  fetch = vi.fn((url, options) => (url.startsWith('https://accounts.spotify.com/') ? tokenReply() : apiReply(url, options)));
  loadSdk = vi.fn(async () => ({ Player: FakePlayer }));
  onConnect = async () => true;
  session = createSession({ clientId: 'id', redirectUri: 'http://127.0.0.1:5173/callback', storage, fetch, navigate: vi.fn() });
});

// Ends the login, so that no retry or window listener outlives its test.
afterEach(() => {
  menuItem('logout')?.click();
  vi.useRealTimers();
});

describe('start', () => {
  test('without a login the player shows, offers to log in and fetches no SDK', async () => {
    session.login = vi.fn();
    await start();
    expect(allWindows().map((el) => el.dataset.id)).toEqual(['main', 'library', 'queue']);
    expect(mainWindow().textContent).toContain('Open the menu to log in.');
    expect(menuItem('logout').hidden).toBe(true);
    expect(loadSdk).not.toHaveBeenCalled();
    menuItem('login').click();
    expect(session.login).toHaveBeenCalledTimes(1);
  });

  test('the menu says who is connected', async () => {
    apiReply = async (url) => response(200, url.endsWith('/me') ? { display_name: 'Ana' } : { items: [], next: null });
    login();
    await start();
    expect(menu().textContent).toContain('Connected as Ana');
    menuItem('logout').click();
    expect(menu().textContent).toContain('Not connected');
    expect(menu().textContent).not.toContain('Ana');
  });

  test('a name that cannot be fetched is not an error', async () => {
    apiReply = async (url) => (url.endsWith('/me') ? response(500) : response(200, { items: [], next: null }));
    login();
    await start();
    expect(menu().textContent).toContain('Connected to Spotify');
    expect($('error').textContent).toBe('');
    expect($('player-error').textContent).toBe('');
  });

  test('with a login it opens the main window and connects a player named Tapedeck', async () => {
    login();
    const player = await start();
    expect(player.options.name).toBe('Tapedeck');
    expect(menuItem('login').hidden).toBe(true);
    expect(menuItem('logout').hidden).toBe(false);
    expect(mainWindow().hidden).toBe(false);
    expect(mainWindow().querySelector('[data-cmd=play]')).not.toBeNull();
  });

  test('it also opens the library and queue windows, stacked under the player', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 100, bottom: 100, top: 0, left: 0, right: 320, width: 320 });
    login();
    await start();
    expect(allWindows().map((el) => [el.dataset.id, el.hidden])).toEqual([
      ['main', false], ['library', false], ['queue', true],
    ]);
    expect(allWindows().slice(0, 2).map((el) => [el.style.left, el.style.top])).toEqual([['16px', '16px'], ['16px', '116px']]);
    expect(document.querySelector('.window[data-id=library]').textContent).toContain('You have no playlists.');
  });

  test('the menu offers the skins the app is given', async () => {
    login();
    const skins = { list: Promise.resolve([{ id: 'amber', name: 'Amber' }]), current: () => 'amber', choose: vi.fn() };
    await createApp({ session, storage, fetch, loadSdk, skins }).start();
    await settle();
    expect(menu().querySelector('[data-part=skin]').value).toBe('amber');
  });

  test.each([
    'initialization_error', 'authentication_error', 'account_error', 'playback_error', 'autoplay_failed',
  ])('%s is logged with its name and message', async (event) => {
    login();
    const player = await start();
    player.emit(event, { message: 'details from the SDK' });
    expect(console.warn).toHaveBeenCalledWith(`Spotify ${event}:`, 'details from the SDK');
  });

  test('shows Connecting until the player is ready', async () => {
    login();
    const player = await start();
    expect($('status').textContent).toBe('Connecting…');
    player.emit('ready', { device_id: 'dev1' });
    expect($('status').textContent).toBe('');
    player.emit('not_ready');
    expect($('status').textContent).toBe('Player went offline.');
  });

  test('the controller listens before connect, so early events are not lost', async () => {
    login();
    onConnect = async (player) => {
      player.emit('account_error', { message: 'x' });
      player.emit('ready', { device_id: 'dev1' });
      return true;
    };
    await start();
    expect($('player-error').textContent).toBe('Spotify Premium is required to play here.');
  });

  test.each(['initialization_error', 'account_error', 'authentication_error'])('%s is shown and ends Connecting', async (event) => {
    login();
    const player = await start();
    player.emit(event, { message: 'x' });
    expect($('player-error').textContent).not.toBe('');
    expect($('status').textContent).toBe('');
  });

  test('play transfers playback to the connected device', async () => {
    login();
    const player = await start();
    player.emit('ready', { device_id: 'dev1' });
    click('play');
    await settle();
    const [url, options] = fetch.mock.calls.at(-1);
    expect(url).toBe('https://api.spotify.com/v1/me/player');
    expect(JSON.parse(options.body)).toEqual({ device_ids: ['dev1'], play: true });
    expect(options.headers.Authorization).toBe('Bearer access');
  });

  test('a refused connection is reported', async () => {
    login();
    onConnect = async () => false;
    await start();
    expect($('error').textContent).toBe('The player could not connect to Spotify.');
    expect($('status').textContent).toBe('');
  });

  test('a blocked SDK script is reported', async () => {
    login();
    loadSdk.mockRejectedValue(new Error('blocked'));
    await start();
    expect($('error').textContent).toContain('Could not load the Spotify player.');
    expect($('status').textContent).toBe('');
    expect(menuItem('logout').hidden).toBe(false);
  });

  test('a failed callback is reported and the code leaves the address bar', async () => {
    history.replaceState(null, '', '/callback?code=x&state=bad');
    await start();
    expect($('error').textContent).toContain('Spotify login failed.');
    expect(location.pathname + location.search).toBe('/');
    expect(menuItem('login').hidden).toBe(false);
  });

  test('a login revoked before opening the page asks to log in again', async () => {
    revoke();
    await start();
    expect(menuItem('login').hidden).toBe(false);
    expect($('error').textContent).toBe(SESSION_ENDED);
    expect(loadSdk).not.toHaveBeenCalled();
  });

  test('offline at start keeps the login and says so', async () => {
    goOffline();
    await start();
    expect(storage.getItem(TOKENS_KEY)).not.toBeNull();
    expect(menuItem('logout').hidden).toBe(false);
    expect($('error').textContent).toBe(NO_TOKEN);
    expect($('status').textContent).toBe('');
  });

  // The page must not sit blank while Spotify is asked for a token.
  test('says Connecting while the first token refresh runs', async () => {
    expire();
    let answer;
    tokenReply = () => new Promise((resolve) => { answer = resolve; });
    const started = createApp({ session, storage, fetch, loadSdk }).start();
    await settle();
    expect($('status').textContent).toBe('Connecting…');
    answer(response(200, { access_token: 'new', expires_in: 3600 }));
    await started;
  });

  test('says Connecting while the code from the login is exchanged', async () => {
    await session.login();
    const { state } = JSON.parse(storage.getItem('tapedeck.pkce'));
    history.replaceState(null, '', `/callback?code=x&state=${state}`);
    let answer;
    tokenReply = () => new Promise((resolve) => { answer = resolve; });
    const started = createApp({ session, storage, fetch, loadSdk }).start();
    await settle();
    expect($('status').textContent).toBe('Connecting…');
    answer(response(400, { error: 'invalid_request' }));
    await started;
    expect($('status').textContent).toBe('');
  });
});

describe('volume', () => {
  const stored = () => storage.getItem('tapedeck.volume');

  function slide(level) {
    part('volume').value = level;
    part('volume').dispatchEvent(new Event('input'));
    return settle();
  }

  async function reload() {
    menuItem('logout').click();
    document.body.innerHTML = PAGE;
    players = [];
    login();
    return start();
  }

  test('is full the first time', async () => {
    login();
    expect((await start()).options.volume).toBe(1);
    expect(part('volume').value).toBe('1');
  });

  test('is remembered, and the next player is created with it', async () => {
    login();
    await start();
    await slide('0.4');
    expect(stored()).toBe('0.4');
    expect((await reload()).options.volume).toBe(0.4);
    expect(part('volume').value).toBe('0.4');
  });

  test('silence is remembered too', async () => {
    login();
    await start();
    await slide('0');
    expect((await reload()).options.volume).toBe(0);
  });

  test.each(['', 'loud', '2', '-1'])('a stored %j is ignored', async (value) => {
    storage.setItem('tapedeck.volume', value);
    login();
    expect((await start()).options.volume).toBe(1);
  });

  test('storage that refuses writes does not stop the slider', async () => {
    login();
    const player = await start();
    storage.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    await slide('0.4');
    expect(player.setVolume).toHaveBeenCalledWith(0.4);
    expect(part('volume').value).toBe('0.4');
  });
});

describe('no token', () => {
  const asSdk = async (player) => {
    const done = vi.fn();
    await player.options.getOAuthToken(done);
    return done;
  };
  const asApi = async (player) => {
    player.emit('ready', { device_id: 'dev1' });
    click('play');
    await settle();
  };

  test('the SDK is given the token', async () => {
    login();
    expect(await asSdk(await start())).toHaveBeenCalledWith('access');
  });

  test.each([['an SDK', asSdk], ['an API', asApi]])('a revoked login found by %s request brings the login button back', async (name, request) => {
    login();
    const player = await start();
    revoke();
    await request(player);
    expectLoggedOut();
    expect($('error').textContent).toBe(SESSION_ENDED);
  });

  test.each([['an SDK', asSdk], ['an API', asApi]])('being offline during %s request keeps the login', async (name, request) => {
    login();
    const player = await start();
    goOffline();
    await request(player);
    expectStillLoggedIn();
    expect($('error').textContent).toBe(NO_TOKEN);
  });

  test('the offline message goes away once a token arrives', async () => {
    login();
    const player = await start();
    goOffline();
    await asSdk(player);
    tokenReply = async () => response(200, { access_token: 'new', expires_in: 3600 });
    expect(await asSdk(player)).toHaveBeenCalledWith('new');
    expect($('error').textContent).toBe('');
  });

  test.each([
    ['a 401', () => { apiReply = async () => response(401); }],
    ['a revoked login', () => { revoke(); }],
  ])('%s found while loading the playlists ends the session', async (name, lose) => {
    login();
    // Between the token used to start and the first list request.
    loadSdk.mockImplementation(async () => { lose(); return { Player: FakePlayer }; });
    await start();
    expectLoggedOut();
    expect($('error').textContent).toBe(SESSION_ENDED);
  });

  test('a single 401 is tried again with a fresh token and keeps the login', async () => {
    login();
    const player = await start();
    let refused = 0;
    apiReply = async () => response(refused++ ? 204 : 401);
    await asApi(player);
    expectStillLoggedIn();
    expect(fetch.mock.calls.at(-1)[1].headers.Authorization).toBe('Bearer new');
    expect($('player-error').textContent).toBe('');
  });

  test('a 401 from the API ends the session', async () => {
    login();
    const player = await start();
    apiReply = async () => response(401);
    await asApi(player);
    expectLoggedOut();
    expect(storage.getItem(TOKENS_KEY)).toBeNull();
    expect($('error').textContent).toBe(SESSION_ENDED);
  });
});

describe('the SDK waiting for a token', () => {
  const restore = () => { tokenReply = async () => response(200, { access_token: 'new', expires_in: 3600 }); };
  const wait = (ms = 5000) => vi.advanceTimersByTimeAsync(ms);
  const online = async () => {
    window.dispatchEvent(new Event('online'));
    await wait(0);
  };

  // The SDK asks while the network is down, as it does after sleep.
  async function askOffline() {
    login();
    const player = await start();
    vi.useFakeTimers();
    goOffline();
    const done = vi.fn();
    await player.options.getOAuthToken(done);
    expect(done).not.toHaveBeenCalled();
    return { player, done };
  }

  test('is answered by a later retry, which also clears the message', async () => {
    const { done } = await askOffline();
    await wait();
    await wait();
    expect(done).not.toHaveBeenCalled();
    expect($('error').textContent).toBe(NO_TOKEN);
    restore();
    await wait();
    expect(done.mock.calls).toEqual([['new']]);
    expect($('error').textContent).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  // Writing it again would make screen readers announce it at every retry.
  test('does not rewrite the message while it keeps trying', async () => {
    await askOffline();
    const changes = vi.fn();
    const observer = new MutationObserver(changes);
    observer.observe($('error'), { childList: true });
    await wait();
    await wait();
    observer.disconnect();
    expect(changes).not.toHaveBeenCalled();
  });

  test('is answered as soon as the browser is back online', async () => {
    const { done } = await askOffline();
    restore();
    await online();
    expect(done.mock.calls).toEqual([['new']]);
    expect($('error').textContent).toBe('');
  });

  test('keeps the message while it waits, even when an API call gets through', async () => {
    const { player, done } = await askOffline();
    restore();
    player.emit('ready', { device_id: 'dev1' });
    click('play');
    await wait(0);
    expect(fetch.mock.calls.at(-1)[0]).toBe('https://api.spotify.com/v1/me/player');
    expect(done).not.toHaveBeenCalled();
    expect($('error').textContent).toBe(NO_TOKEN);
    await wait();
    expect(done).toHaveBeenCalledWith('new');
    expect($('error').textContent).toBe('');
  });

  test('is dropped on logout, with its retries', async () => {
    const { done } = await askOffline();
    menuItem('logout').click();
    restore();
    fetch.mockClear();
    expect(vi.getTimerCount()).toBe(0);
    await online();
    await wait(60_000);
    expect(fetch).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
  });

  test('is dropped when a retry finds the login revoked', async () => {
    const { done } = await askOffline();
    revoke();
    await wait();
    expectLoggedOut();
    expect($('error').textContent).toBe(SESSION_ENDED);
    fetch.mockClear();
    await online();
    await wait(60_000);
    expect(fetch).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
  });
});

describe('messages', () => {
  test('every message shares one place, outside the windows', async () => {
    login();
    await start();
    for (const id of ['status', 'error', 'player-error']) {
      expect($(id).closest('#notices'), id).not.toBeNull();
    }
    expect($('notices').closest('.window')).toBeNull();
    expect(mainWindow().querySelector('[role=alert]')).toBeNull();
  });

  // The windows are position: fixed with no z-index of their own.
  test('that place is fixed above the windows', () => {
    const rule = readFileSync('src/styles.css', 'utf8').match(/^#notices \{[^}]*\}/m)?.[0] ?? '';
    expect(rule).toContain('position: fixed;');
    expect(rule).toContain('z-index: 1;');
  });

  test('a player error follows the player state, and is written only when it changes', async () => {
    login();
    const player = await start();
    player.emit('autoplay_failed', {});
    expect($('player-error').textContent).toBe('The browser blocked playback. Press play again.');
    const changes = vi.fn();
    const observer = new MutationObserver(changes);
    observer.observe($('player-error'), { childList: true });
    player.emit('player_state_changed', sdkState);
    await settle();
    observer.disconnect();
    expect(changes).not.toHaveBeenCalled();
    click('pause');
    await settle();
    expect($('player-error').textContent).toBe('');
  });

  test('logout clears the player error', async () => {
    login();
    const player = await start();
    player.emit('autoplay_failed', {});
    menuItem('logout').click();
    expect($('player-error').textContent).toBe('');
  });
});

describe('logout', () => {
  test('disconnects, empties the player and stops updating it', async () => {
    login();
    const player = await start();
    menuItem('logout').click();
    expectLoggedOut();
    expect(storage.getItem(TOKENS_KEY)).toBeNull();
    expect($('status').textContent).toBe('');
    expect($('error').textContent).toBe('');

    player.emit('player_state_changed', sdkState);
    player.emit('account_error');
    player.emit('ready', { device_id: 'dev1' });
    player.emit('not_ready');
    expect(part('title')).toBeNull();
    expect($('player-error').textContent).toBe('');
    expect($('status').textContent).toBe('');
    expect(allWindows()).toHaveLength(3);
  });

  test('while the SDK is still loading, no player is created', async () => {
    login();
    let loaded;
    loadSdk.mockReturnValue(new Promise((resolve) => { loaded = resolve; }));
    await start();
    menuItem('logout').click();
    loaded({ Player: FakePlayer });
    await settle();
    expect(players).toHaveLength(0);
    expect(mainWindow().querySelector('[data-cmd=play]')).toBeNull();
    expect(menuItem('login').hidden).toBe(false);
  });

  test('while a token is being refreshed, it does not report a lost session', async () => {
    login();
    const player = await start();
    let answer;
    expire();
    tokenReply = () => new Promise((resolve) => { answer = resolve; });
    const done = vi.fn();
    const asked = player.options.getOAuthToken(done);
    menuItem('logout').click();
    answer(response(200, { access_token: 'new', expires_in: 3600 }));
    await asked;
    expect(done).not.toHaveBeenCalled();
    expect($('error').textContent).toBe('');
  });
});

describe('window buttons', () => {
  const toggle = (id) => mainWindow().querySelector(`[data-toggle=${id}]`);
  const win = (id) => document.querySelector(`.window[data-id=${id}]`);
  const queueRequests = () => fetch.mock.calls.filter(([url]) => url.endsWith('/me/player/queue')).length;

  test('at first the library shows and the queue does not, and the buttons say so', async () => {
    login();
    await start();
    expect([win('library').hidden, win('queue').hidden]).toEqual([false, true]);
    expect(toggle('library').textContent).toBe('Library');
    expect(toggle('library').getAttribute('aria-pressed')).toBe('true');
    expect(toggle('queue').textContent).toBe('Queue');
    expect(toggle('queue').getAttribute('aria-pressed')).toBe('false');
  });

  test('the hidden queue asks Spotify nothing until it is shown', async () => {
    login();
    await start();
    expect(queueRequests()).toBe(0);
    toggle('queue').click();
    await settle();
    expect(win('queue').hidden).toBe(false);
    expect(toggle('queue').getAttribute('aria-pressed')).toBe('true');
    expect(queueRequests()).toBe(1);
  });

  test('what is shown is remembered', async () => {
    login();
    await start();
    toggle('library').click();
    toggle('queue').click();
    menuItem('logout').click();
    document.body.innerHTML = PAGE;
    players = [];
    login();
    await start();
    expect([win('library').hidden, win('queue').hidden]).toEqual([true, false]);
    expect(toggle('library').getAttribute('aria-pressed')).toBe('false');
    expect(queueRequests()).toBeGreaterThan(0);
  });
});

describe('logging in from the installed app', () => {
  afterEach(() => {
    delete window.matchMedia;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.documentElement.className = '';
  });

  // The window is only as tall as the player, too small for Spotify's page.
  test('the window is made large enough before leaving for Spotify', async () => {
    window.matchMedia = () => ({ matches: true });
    vi.stubGlobal('screen', { availWidth: 1920, availHeight: 1040 });
    const resizeTo = vi.spyOn(window, 'resizeTo').mockImplementation(() => {});
    session.login = vi.fn();
    await start();
    resizeTo.mockClear();
    menuItem('login').click();
    const [width, height] = resizeTo.mock.calls[0];
    expect(width).toBeGreaterThanOrEqual(500);
    expect(height).toBeGreaterThanOrEqual(750);
    expect(resizeTo.mock.invocationCallOrder[0]).toBeLessThan(session.login.mock.invocationCallOrder[0]);
  });
});

describe('the look of the windows', () => {
  const windows = () => allWindows().map((el) => el.style.width);
  const title = () => mainWindow().querySelector('.window-title');

  test('they are all 500px wide', async () => {
    login();
    await start();
    expect(windows()).toEqual(['500px', '500px', '500px']);
  });

  test('the player carries the Tapedeck logo, logged out too', async () => {
    await start();
    expect(title().querySelector('.logo-mark').textContent.trim()).toBe('[o=o]');
    expect(title().querySelector('.logo-mark').getAttribute('aria-hidden')).toBe('true');
    expect(title().querySelector('.wordmark').textContent).toBe('Tapedeck');
    // Once only: the name replaces the plain title.
    expect(title().textContent.match(/Tapedeck/g)).toHaveLength(1);
    expect(title().firstElementChild.hasAttribute('data-menu')).toBe(true);
    expect(mainWindow().querySelector('.window-body .logo')).not.toBeNull();
    expect(mainWindow().textContent).toContain('Open the menu to log in.');
  });
});

describe('the mascot', () => {
  const asleep = () => mainWindow().querySelector('.zzz').style.display !== 'none';

  test('sleeps until music plays, and again once it pauses or the login ends', async () => {
    login();
    const player = await start();
    player.emit('ready', { device_id: 'dev1' });
    expect(asleep()).toBe(true);
    player.emit('player_state_changed', { ...sdkState, paused: false });
    expect(asleep()).toBe(false);
    player.emit('player_state_changed', sdkState);
    expect(asleep()).toBe(true);
    player.emit('player_state_changed', { ...sdkState, paused: false });
    menuItem('logout').click();
    expect(asleep()).toBe(true);
  });

  test('is there, asleep, with nobody logged in', async () => {
    await createApp({ session, storage, fetch, loadSdk }).start();
    expect(asleep()).toBe(true);
  });
});
