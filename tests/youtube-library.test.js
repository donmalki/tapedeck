import { existsSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mountQueueWindow } from '../src/ui/queue-window.js';
import { mountMainWindow } from '../src/ui/main-window.js';
import { mountYouTubeLibrary, pictureUrl } from '../src/youtube/library-pane.js';

const PICTURE = 'https://lh3.googleusercontent.com/a';
const song = (id, more) => ({
  uri: `youtube:${id}`, id, title: id.toUpperCase(), artist: 'X', durationMs: 1000,
  imageUrl: PICTURE, url: `https://music.youtube.com/watch?v=${id}`, ...more,
});
const playlist = (id, title = id.toUpperCase()) => ({
  id, title, author: 'Y', imageUrl: null, url: `https://music.youtube.com/playlist?list=${id}`,
});

let body, api, controller;

const settle = () => new Promise((resolve) => setTimeout(resolve));
const visible = (selector) => [...body.querySelectorAll(selector)].filter((el) => !el.closest('[hidden]'));
const rows = () => visible('li');
const labels = () => rows().map((row) => row.querySelector('span').textContent);
const button = (cmd) => visible(`[data-cmd=${cmd}]`)[0] ?? null;
const filter = (kind) => body.querySelector(`[data-kind=${kind}]`);
const input = () => body.querySelector('input');
const text = () => visible('.note').map((el) => el.textContent).join('|');
const press = (el, key, options) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }));
const doubleClick = (el) => el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
const down = () => Object.assign(new TypeError('Failed to fetch'), { down: true });

async function search(query) {
  input().value = query;
  press(input(), 'Enter');
  await settle();
}

function deferred() {
  const pending = {};
  const call = (key) => new Promise((resolve, reject) => { pending[key] = { resolve, reject }; });
  return { call: vi.fn(call), pending };
}

beforeEach(() => {
  body = document.createElement('div');
  document.body.replaceChildren(body);
  api = {
    search: vi.fn(async (query, kind) => (kind === 'playlist' ? [playlist('p'), playlist('q')] : [song('a'), song('b')])),
    playlist: vi.fn(async () => ({ title: 'P', tracks: [song('c'), song('d')] })),
  };
  controller = {
    playTracks: vi.fn(), enqueue: vi.fn().mockResolvedValue(true), playNext: vi.fn().mockResolvedValue(true),
  };
  mountYouTubeLibrary(body, { api, controller });
});

afterEach(() => vi.useRealTimers());

describe('songs', () => {
  test('the box and the two filters', () => {
    expect(input().placeholder).toBe('Song or playlist, then Enter');
    expect([filter('song').textContent, filter('playlist').textContent]).toEqual(['Songs', 'Playlists']);
    expect(filter('song').getAttribute('aria-pressed')).toBe('true');
  });

  test('a song plays alone on double-click or Enter', async () => {
    await search('x');
    expect(api.search).toHaveBeenCalledWith('x', 'song');
    doubleClick(rows()[1]);
    press(rows()[0], 'Enter');
    expect(controller.playTracks.mock.calls).toEqual([
      [{ tracks: [song('b')], index: 0 }], [{ tracks: [song('a')], index: 0 }],
    ]);
  });

  test.each([['next', 'Next', 'playNext'], ['queue', 'Queue', 'enqueue']])('%s adds the song and confirms', async (cmd, word, method) => {
    await search('x');
    vi.useFakeTimers();
    button(cmd).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(controller[method]).toHaveBeenCalledWith(song('a'));
    expect([button(cmd).textContent, button(cmd).getAttribute('aria-label')]).toEqual(['Queued', 'Queued X - A']);
    await vi.advanceTimersByTimeAsync(1500);
    expect(button(cmd).textContent).toBe(word);
    expect(controller.playTracks).not.toHaveBeenCalled();
  });

  test('links say Open in YouTube', async () => {
    await search('x');
    const link = rows()[0].querySelector('a');
    expect(link.title).toBe('Open in YouTube');
    expect(link.getAttribute('aria-label')).toBe('Open X - A in YouTube');
  });

  test('a wait, an empty result and errors each have a line', async () => {
    api.search.mockReturnValueOnce(new Promise(() => {}));
    await search('x');
    expect(text()).toBe('Searching…');
    api.search.mockResolvedValueOnce([]);
    await search('x');
    expect(text()).toBe('No songs found.');
    api.search.mockRejectedValueOnce(new Error('YouTube said no.'));
    await search('x');
    expect(text()).toBe('YouTube said no.');
    api.search.mockRejectedValueOnce(down());
    await search('x');
    expect(text()).toBe('The YouTube helper is not running.');
    filter('playlist').click();
    api.search.mockResolvedValueOnce([]);
    await search('y');
    expect(text()).toBe('No playlists found.');
  });

  test('a late answer does not overwrite a newer one, or an emptied box', async () => {
    const answers = deferred();
    api.search = answers.call;
    body.replaceChildren();
    mountYouTubeLibrary(body, { api, controller });
    await search('first');
    await search('second');
    answers.pending.second.resolve([song('new')]);
    answers.pending.first.resolve([song('old')]);
    await settle();
    expect(labels()).toEqual(['X - NEW']);
    await search('third');
    input().value = '';
    input().dispatchEvent(new Event('input'));
    answers.pending.third.resolve([song('late')]);
    await settle();
    expect(rows()).toHaveLength(0);
  });

  test('titles, names and errors are text, not markup', async () => {
    api.search.mockResolvedValueOnce([song('a', { title: '<img src=x>' })]);
    await search('x');
    expect(labels()).toEqual(['X - <img src=x>']);
    filter('playlist').click();
    await settle();
    api.search.mockResolvedValueOnce([playlist('p', '<img src=y>')]);
    await search('y');
    api.playlist.mockRejectedValueOnce(new Error('<img src=z>'));
    doubleClick(rows()[0]);
    await settle();
    expect(text()).toBe('<img src=y>|<img src=z>');
    expect(body.querySelector('img')).toBeNull();
  });
});

describe('playlists', () => {
  beforeEach(async () => {
    filter('playlist').click();
    await search('x');
  });

  async function open(event = doubleClick) {
    event(rows()[0]);
    await settle();
  }

  test.each([['double-click', doubleClick], ['Enter', (row) => press(row, 'Enter')]])('opens on %s', async (name, event) => {
    expect(api.search).toHaveBeenCalledWith('x', 'playlist');
    expect(labels()).toEqual(['Y - P', 'Y - Q']);
    await open(event);
    expect(api.playlist).toHaveBeenCalledWith('p');
    expect(text()).toBe('P');
    expect(labels()).toEqual(['X - C', 'X - D']);
  });

  test('Play all, and double-click plays it from there', async () => {
    await open();
    button('play-all').click();
    doubleClick(rows()[1]);
    const tracks = [song('c'), song('d')];
    expect(controller.playTracks.mock.calls).toEqual([[{ tracks, index: 0 }], [{ tracks, index: 1 }]]);
    expect(button('next')).not.toBeNull();
    expect(button('queue')).not.toBeNull();
  });

  test('Back returns to the results', async () => {
    await open();
    button('back').click();
    expect(labels()).toEqual(['Y - P', 'Y - Q']);
  });

  test('a wait, an empty playlist and errors each have a line', async () => {
    api.playlist.mockReturnValueOnce(new Promise(() => {}));
    await open();
    expect(text()).toBe('P|Loading playlist…');
    expect(button('back')).not.toBeNull();
    button('back').click();
    api.playlist.mockResolvedValueOnce({ title: 'P', tracks: [] });
    await open();
    expect(text()).toBe('P|This playlist is empty.');
    expect(button('play-all')).toBeNull();
    button('back').click();
    api.playlist.mockRejectedValueOnce(down());
    await open();
    expect(text()).toBe('P|The YouTube helper is not running.');
  });

  test('a playlist left behind does not come back when it answers', async () => {
    let answer;
    api.playlist.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await open();
    button('back').click();
    answer({ title: 'P', tracks: [song('late')] });
    await settle();
    expect(labels()).toEqual(['Y - P', 'Y - Q']);
  });
});

describe('pictures', () => {
  test.each([PICTURE, 'https://i.ytimg.com/a', 'https://yt3.ggpht.com/a', 'https://ggpht.com/a'])('%s is shown', (address) => {
    expect(pictureUrl(address)).toBe(address);
  });

  test.each([
    null, '', 'http://i.ytimg.com/a', 'https://example.com/a', 'https://evilytimg.com/a',
    'https://ytimg.com.example.com/a', 'data:image/png;base64,AA', 'https://i.ytimg.com@example.com/a',
  ])('%s is not', (address) => {
    expect(pictureUrl(address)).toBeNull();
  });

  test('a song from another host reaches the controller without its picture', async () => {
    api.search.mockResolvedValueOnce([song('a', { imageUrl: 'https://example.com/a' })]);
    await search('x');
    doubleClick(rows()[0]);
    button('next').click();
    button('queue').click();
    filter('playlist').click();
    await settle();
    api.playlist.mockResolvedValueOnce({ title: 'P', tracks: [song('b', { imageUrl: 'https://example.com/b' })] });
    doubleClick(rows()[0]);
    await settle();
    button('play-all').click();
    const sent = [
      ...controller.playTracks.mock.calls.flatMap(([{ tracks }]) => tracks),
      controller.playNext.mock.calls[0][0], controller.enqueue.mock.calls[0][0],
    ];
    expect(sent.map((track) => track.imageUrl)).toEqual([null, null, null, null]);
  });
});

describe('the other windows', () => {
  const state = { track: null, paused: true, positionMs: 0, shuffle: false, repeat: 'off', volume: 1 };

  test('the player has no shuffle or repeat, and names YouTube', () => {
    let emit;
    const player = document.createElement('div');
    mountMainWindow(player, { subscribe: (fn) => { emit = fn; fn(state); } }, { youtube: true });
    emit({ ...state, track: song('a') });
    expect(player.querySelector('[data-cmd=shuffle], [data-cmd=repeat], .spotify-mark')).toBeNull();
    expect(player.querySelector('.brand').textContent.replace(/\s+/g, ' ').trim()).toBe('View in YouTube');
    expect(player.querySelector('[data-part=open]').href).toBe(song('a').url);
    expect(player.querySelector('.bars').classList.contains('playing')).toBe(false);
  });

  test('the font of the names comes with the app, and with its license', () => {
    const [, file] = /@font-face \{[^}]*url\('(\/fonts\/[^']+)'\)/.exec(readFileSync('src/styles.css', 'utf8'));
    expect(existsSync(`public${file}`)).toBe(true);
    expect(readFileSync('public/fonts/sixtyfour-OFL.txt', 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1');
  });

  test('the queue shows every change at once or shortly, and redraws only then', async () => {
    vi.useFakeTimers();
    let queued;
    let upcoming = { current: null, next: [] };
    const quiet = { subscribe: () => () => {}, onQueued: (fn) => { queued = fn; return () => {}; } };
    const pane = document.createElement('div');
    const queue = mountQueueWindow(pane, { api: { upcoming: () => upcoming }, controller: quiet, delay: 0, poll: 500 });
    await vi.advanceTimersByTimeAsync(0);
    expect(pane.textContent).toBe('Nothing in the queue.');
    upcoming = { current: null, next: [song('a'), song('b')] };
    queued();
    await vi.advanceTimersByTimeAsync(0);
    expect(pane.querySelectorAll('li')).toHaveLength(2);
    // A change nothing tells of, such as a skipped song.
    upcoming = { current: song('a'), next: [] };
    await vi.advanceTimersByTimeAsync(500);
    expect(pane.querySelector('li[aria-current] a').title).toBe('Open in YouTube');
    const row = pane.querySelector('li');
    await vi.advanceTimersByTimeAsync(2000);
    expect(pane.querySelector('li')).toBe(row);
    queue.setActive(false);
    queue.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(pane.querySelectorAll('li')).toHaveLength(1);
    queue.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
