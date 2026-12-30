import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { createSession, TOKENS_KEY } from '../src/auth/session.js';

const PAGE = readFileSync('index.html', 'utf8').split(/<body>|<\/body>/)[1];
const LOGGED_OUT = 'Open the menu to log in.';

let storage, players, youtubes, createYouTube, loadSdk, fetch, session, apiReply, tokenReply;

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
    this.connect = vi.fn().mockResolvedValue(true);
    players.push(this);
  }

  addListener(event, fn) {
    (this.listeners[event] ??= []).push(fn);
  }

  emit(event, data = {}) {
    this.listeners[event]?.forEach((fn) => fn(data));
  }
}

const sdkState = (paused) => ({
  paused,
  position: 0,
  shuffle: false,
  repeat_mode: 0,
  track_window: { current_track: { uri: 'spotify:track:a', name: 'A', artists: [{ name: 'X' }], duration_ms: 3000 } },
});

const song = { uri: 'youtube:y', id: 'y', title: 'Why', artist: 'Z', durationMs: 1000, imageUrl: null, url: 'https://music.youtube.com/watch?v=y' };

// A YouTube controller the test moves by hand.
function fakeYouTube(volume) {
  let state = { active: false, paused: true, track: null, positionMs: 0, shuffle: false, repeat: 'off', volume, error: null };
  const subscribers = new Set();
  const controller = {
    emit(changes) {
      state = { ...state, ...changes };
      for (const each of subscribers) each(state);
    },
    subscribe(fn) {
      subscribers.add(fn);
      fn(state);
      return () => subscribers.delete(fn);
    },
    pause: vi.fn(async () => controller.emit({ paused: true })),
    setVolume: vi.fn(async (level) => controller.emit({ volume: level })),
    release: vi.fn(),
    upcoming: () => ({ current: state.track, next: [] }),
    onQueued: () => () => {},
    playTracks: vi.fn(),
    enqueue: vi.fn(),
    playNext: vi.fn(),
    play: vi.fn(),
  };
  return { controller, api: { search: vi.fn().mockResolvedValue([song]), playlist: vi.fn() } };
}

const response = (status, body = {}) => ({ ok: status < 300, status, json: async () => body });
const login = () => storage.setItem(TOKENS_KEY, JSON.stringify({ accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 3_600_000 }));
const revoke = () => {
  storage.setItem(TOKENS_KEY, JSON.stringify({ accessToken: 'access', refreshToken: 'refresh', expiresAt: 0 }));
  tokenReply = async () => response(400, { error: 'invalid_grant' });
};

const $ = (id) => document.getElementById(id);
const win = (id) => document.querySelector(`.window[data-id=${id}]`);
// What is on screen in a window.
const shown = (id, selector) => [...win(id).querySelectorAll(selector)].filter((el) => !el.closest('.window-body [hidden]'));
const one = (id, selector) => shown(id, selector)[0] ?? null;
const paneText = (id) => [...win(id).querySelector('.window-body').children]
  .filter((el) => !el.hidden && el.tagName === 'DIV' && el.className !== 'search-row').map((el) => el.textContent).join('');
const settle = () => new Promise((resolve) => setTimeout(resolve));
const choose = async (source) => {
  win('library').querySelector(`[data-source=${source}]`).click();
  await settle();
};
const asleep = () => win('main').querySelector('.zzz').style.display !== 'none';
const youtube = () => youtubes[0].controller;

async function start(options) {
  await createApp({ session, storage, fetch, loadSdk, createYouTube, ...options }).start();
  await settle();
}

beforeEach(() => {
  document.body.innerHTML = PAGE;
  history.replaceState(null, '', '/');
  storage = fakeStorage();
  players = [];
  youtubes = [];
  createYouTube = vi.fn((volume) => {
    youtubes.push(fakeYouTube(volume));
    return youtubes.at(-1);
  });
  tokenReply = async () => response(200, { access_token: 'new', expires_in: 3600 });
  apiReply = async (url, options) => (options.method === 'GET' ? response(200, { items: [], next: null }) : response(204));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  fetch = vi.fn((url, options) => (url.startsWith('https://accounts.spotify.com/') ? tokenReply() : apiReply(url, options)));
  loadSdk = vi.fn(async () => ({ Player: FakePlayer }));
  session = createSession({ clientId: 'id', redirectUri: 'http://127.0.0.1:5173/callback', storage, fetch, navigate: vi.fn() });
});

afterEach(() => document.querySelector('.menu [data-cmd=logout]')?.click());

test('the pet paints while a YouTube song is on its way, and not with Spotify', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(new Proxy({}, { get: () => () => {}, set: () => true }));
  await start({ spotifyReady: false });
  // Nothing is laid out here: rolled up is the one way it needs no measures.
  win('main').classList.add('collapsed');
  const thrown = () => win('main').querySelector('.junk').style.display !== 'none';
  youtube().emit({ loading: 20, coming: song });
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(win('main').querySelector('.beret').style.display).toBe('');
  expect(thrown()).toBe(false);
  await choose('spotify');
  await vi.waitFor(() => expect(asleep()).toBe(true), 3000);
  expect(win('main').querySelector('.beret').style.display).toBe('none');
});

describe('without a Spotify client ID', () => {
  const NOT_SET_UP = 'Spotify is not set up on this computer. YouTube works without it.';

  test('YouTube is the source at first, with no message', async () => {
    await start({ spotifyReady: false });
    expect(createYouTube).toHaveBeenCalledTimes(1);
    expect(win('library').querySelector('[data-source=youtube]').getAttribute('aria-pressed')).toBe('true');
    expect($('error').textContent).toBe('');
  });

  test('Spotify says it is not set up, and is remembered as the source', async () => {
    await start({ spotifyReady: false });
    await choose('spotify');
    expect(paneText('library')).toBe(NOT_SET_UP);
    document.body.innerHTML = PAGE;
    await start({ spotifyReady: false });
    expect(win('library').querySelector('[data-source=spotify]').getAttribute('aria-pressed')).toBe('true');
  });

  test('logging in goes nowhere and says why', async () => {
    session.login = vi.fn();
    await start({ spotifyReady: false });
    win('main').querySelector('.menu [data-cmd=login]').click();
    await settle();
    expect(session.login).not.toHaveBeenCalled();
    expect($('error').textContent).toBe(NOT_SET_UP);
  });
});

describe('the switch', () => {
  test('is at the top of the Library window, and Spotify at first', async () => {
    await start();
    const buttons = [...win('library').querySelector('.window-body').firstElementChild.children];
    expect(buttons.map((el) => [el.textContent, el.getAttribute('aria-pressed')])).toEqual([['Spotify', 'true'], ['YouTube', 'false']]);
    expect(createYouTube).not.toHaveBeenCalled();
  });

  test('any other stored value is Spotify', async () => {
    storage.setItem('tapedeck.source', 'radio');
    await start();
    expect(win('library').querySelector('[data-source=spotify]').getAttribute('aria-pressed')).toBe('true');
    expect(createYouTube).not.toHaveBeenCalled();
  });

  test('is remembered, and then no Spotify player is loaded until Spotify is chosen', async () => {
    login();
    storage.setItem('tapedeck.source', 'youtube');
    await start();
    expect(createYouTube).toHaveBeenCalledTimes(1);
    expect(loadSdk).not.toHaveBeenCalled();
    expect($('status').textContent).toBe('');
    await choose('spotify');
    expect(storage.getItem('tapedeck.source')).toBe('spotify');
    expect(youtube().release).toHaveBeenCalled();
    expect(players[0].connect).toHaveBeenCalledTimes(1);
    await choose('youtube');
    await choose('spotify');
    expect(players).toHaveLength(1);
    expect(players[0].disconnect).not.toHaveBeenCalled();
    expect(createYouTube).toHaveBeenCalledTimes(1);
  });

  test('pauses the source left, and shows the other as it was left', async () => {
    login();
    await start();
    await choose('youtube');
    expect(players[0].pause).toHaveBeenCalled();
    const input = one('library', 'input');
    expect(input.placeholder).toBe('Song or playlist, then Enter');
    input.value = 'why';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    youtube().emit({ track: song, paused: false });
    await choose('spotify');
    expect(youtube().pause).toHaveBeenCalled();
    expect(one('library', 'input').placeholder).toBe('Song, album or artist, then Enter');
    expect(one('main', '[data-cmd=shuffle]')).not.toBeNull();
    await choose('youtube');
    expect(one('library', 'input').value).toBe('why');
    expect(shown('library', 'li')).toHaveLength(1);
    expect(one('main', '[data-part=title]').textContent).toBe('Z - Why');
    expect(one('main', '[data-cmd=shuffle]')).toBeNull();
    expect(shown('library', 'input')).toHaveLength(1);
  });

  test('the window buttons of both players agree, and the queue follows', async () => {
    await start();
    await choose('youtube');
    one('main', '[data-toggle=queue]').click();
    youtube().emit({ track: song });
    await settle();
    expect(shown('queue', 'li')).toHaveLength(1);
    await choose('spotify');
    expect(paneText('queue')).toBe(LOGGED_OUT);
    await choose('youtube');
    one('main', '[data-toggle=library]').click();
    expect(win('library').hidden).toBe(true);
    expect(one('main', '[data-toggle=queue]').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('without a login', () => {
  test('the windows say how to log in, and the player offers YouTube', async () => {
    await start();
    expect([win('library').hidden, win('queue').hidden]).toEqual([false, true]);
    expect(paneText('library')).toBe(LOGGED_OUT);
    expect(paneText('queue')).toBe(LOGGED_OUT);
    expect(one('main', '.logo')).not.toBeNull();
    expect(paneText('main')).toContain(LOGGED_OUT);
    const use = one('main', '[data-cmd=use-youtube]');
    expect(use.textContent).toBe('Use YouTube');
    use.click();
    expect(createYouTube).toHaveBeenCalledTimes(1);
    expect(one('main', '[data-cmd=play]')).not.toBeNull();
    expect(loadSdk).not.toHaveBeenCalled();
  });

  test('returning from logging in makes Spotify the source', async () => {
    storage.setItem('tapedeck.source', 'youtube');
    await session.login();
    const { state } = JSON.parse(storage.getItem('tapedeck.pkce'));
    history.replaceState(null, '', `/callback?code=x&state=${state}`);
    tokenReply = async () => response(200, { access_token: 'new', refresh_token: 'r', expires_in: 3600 });
    await start();
    expect(storage.getItem('tapedeck.source')).toBe('spotify');
    expect(createYouTube).not.toHaveBeenCalled();
    expect(players).toHaveLength(1);
  });
});

describe('the hidden source', () => {
  test('a late Spotify start is paused, and changes nothing on screen', async () => {
    login();
    await start();
    players[0].emit('ready', { device_id: 'd' });
    await choose('youtube');
    players[0].pause.mockClear();
    players[0].emit('player_state_changed', sdkState(false));
    await settle();
    expect(players[0].pause).toHaveBeenCalled();
    players[0].emit('autoplay_failed');
    players[0].emit('not_ready');
    expect($('player-error').textContent).toBe('');
    expect($('status').textContent).toBe('');
    expect(asleep()).toBe(true);
    expect(one('main', '[data-part=title]').textContent).toBe('Nothing playing');
    await choose('spotify');
    expect($('status').textContent).toBe('Player went offline.');
    expect($('player-error').textContent).not.toBe('');
  });

  test('a player that arrives late is not shown', async () => {
    login();
    let loaded;
    loadSdk.mockReturnValue(new Promise((resolve) => { loaded = resolve; }));
    await start();
    await choose('youtube');
    loaded({ Player: FakePlayer });
    await settle();
    expect(one('library', 'input').placeholder).toBe('Song or playlist, then Enter');
    expect(shown('main', '[data-cmd=shuffle]')).toHaveLength(0);
    expect($('status').textContent).toBe('');
  });

  test('a late YouTube start or error changes nothing while Spotify is used', async () => {
    login();
    await start();
    await choose('youtube');
    await choose('spotify');
    youtube().pause.mockClear();
    youtube().emit({ track: song, paused: false, error: 'The YouTube helper is not running.' });
    expect(youtube().pause).toHaveBeenCalledTimes(1);
    expect($('player-error').textContent).toBe('');
    expect(asleep()).toBe(true);
    await choose('youtube');
    expect($('player-error').textContent).toBe('The YouTube helper is not running.');
  });

  test('the mascot and the bars move only while the source in use plays', async () => {
    await start();
    await choose('youtube');
    youtube().emit({ track: song, paused: false });
    expect(asleep()).toBe(false);
    expect(one('main', '.bars').classList.contains('playing')).toBe(true);
    await choose('spotify');
    expect(asleep()).toBe(true);
    expect(shown('main', '.bars.playing')).toHaveLength(0);
  });

  test('one volume for both, remembered', async () => {
    login();
    await start();
    await choose('youtube');
    const slider = one('main', '[data-part=volume]');
    slider.value = '0.3';
    slider.dispatchEvent(new Event('input'));
    await settle();
    expect(storage.getItem('tapedeck.volume')).toBe('0.3');
    await choose('spotify');
    expect(players[0].setVolume).toHaveBeenCalledWith(0.3);
    expect(one('main', '[data-part=volume]').value).toBe('0.3');
  });
});

describe('the end of a login while YouTube plays', () => {
  async function playing() {
    login();
    await start();
    await choose('youtube');
    youtube().emit({ track: song, paused: false });
    youtube().pause.mockClear();
  }

  function expectStillPlaying() {
    expect(youtube().pause).not.toHaveBeenCalled();
    expect(players[0].disconnect).toHaveBeenCalled();
    expect(asleep()).toBe(false);
    expect(one('main', '[data-part=title]').textContent).toBe('Z - Why');
    expect(one('library', 'input').placeholder).toBe('Song or playlist, then Enter');
    expect($('error').textContent).toBe('');
  }

  test('logging out leaves it playing', async () => {
    await playing();
    document.querySelector('.menu [data-cmd=logout]').click();
    expectStillPlaying();
    await choose('spotify');
    expect(paneText('library')).toBe(LOGGED_OUT);
  });

  test('an ended session leaves it playing, and is told when Spotify is chosen', async () => {
    await playing();
    revoke();
    await players[0].options.getOAuthToken(vi.fn());
    expectStillPlaying();
    await choose('spotify');
    expect($('error').textContent).toBe('Your Spotify session ended. Log in again.');
    expect(one('main', '[data-cmd=use-youtube]')).not.toBeNull();
  });
});
