import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '../src/spotify/api.js';
import { mountLibraryWindow } from '../src/ui/library-window.js';

const NOT_SHARED = "Spotify doesn't share this track list.";
const track = (id, title = id.toUpperCase()) => ({
  uri: `spotify:track:${id}`, title, artist: 'X', durationMs: 1000, url: `https://open.spotify.com/track/${id}`,
});
const playlist = (id, name = id.toUpperCase()) => ({ id, uri: `spotify:playlist:${id}`, name });

let body, api, controller;

const settle = () => new Promise((resolve) => setTimeout(resolve));
// The playlist and the search results take turns; only the one showing counts.
const visible = (selector) => [...body.querySelectorAll(selector)].filter((el) => !el.closest('[hidden]'));
const rows = () => visible('li');
const labels = () => rows().map((row) => row.querySelector('span').textContent);
const button = (cmd) => visible(`[data-cmd=${cmd}]`)[0] ?? null;
const doubleClick = (el) => el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
const press = (el, key, options) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }));

// A promise per argument, settled by the test in whatever order it needs.
function deferred() {
  const pending = {};
  const call = (key) => new Promise((resolve, reject) => { pending[key] = { resolve, reject }; });
  return { call: vi.fn(call), pending };
}

beforeEach(() => {
  body = document.createElement('div');
  document.body.replaceChildren(body);
  api = {
    playlists: vi.fn().mockResolvedValue([playlist('p'), playlist('q')]),
    playlistTracks: vi.fn().mockResolvedValue([track('a'), track('b')]),
    search: vi.fn().mockResolvedValue([track('a'), track('b')]),
  };
  controller = { playTracks: vi.fn(), enqueue: vi.fn() };
});

describe('playlists', () => {
  const picker = () => body.querySelector('select');
  const options = () => [...picker().options].slice(1).map((option) => option.textContent);

  async function mount() {
    mountLibraryWindow(body, { api, controller });
    await settle();
  }

  async function select(index) {
    picker().value = String(index);
    picker().dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  }

  test('lists the playlists and loads no tracks until one is chosen', async () => {
    await mount();
    expect(options()).toEqual(['P', 'Q']);
    expect(api.playlistTracks).not.toHaveBeenCalled();
  });

  test('choosing a playlist shows its tracks', async () => {
    await mount();
    await select(1);
    expect(api.playlistTracks).toHaveBeenCalledWith('q');
    expect(labels()).toEqual(['X - A', 'X - B']);
  });

  test('double-click on a track plays it inside its playlist', async () => {
    await mount();
    await select(0);
    doubleClick(rows()[1]);
    expect(controller.playTracks).toHaveBeenCalledWith({ contextUri: 'spotify:playlist:p', offsetUri: 'spotify:track:b' });
  });

  test('Enter on a focused track plays it too', async () => {
    await mount();
    await select(0);
    expect(rows()[0].tabIndex).toBe(0);
    press(rows()[0], 'Enter');
    expect(controller.playTracks).toHaveBeenCalledWith({ contextUri: 'spotify:playlist:p', offsetUri: 'spotify:track:a' });
  });

  test.each([404, 403])('404 (editorial) or 403 on a track list offers to play it anyway: %i', async (status) => {
    api.playlistTracks.mockRejectedValue(new ApiError(status, 'Spotify request failed.'));
    await mount();
    await select(0);
    expect(body.textContent).toContain(NOT_SHARED);
    expect(button('play-all')).not.toBeNull();
    button('play-all').click();
    expect(controller.playTracks).toHaveBeenCalledWith({ contextUri: 'spotify:playlist:p' });
  });

  test('any other failure shows its message, without a play-all button', async () => {
    api.playlistTracks.mockRejectedValue(new ApiError(0, 'Could not reach Spotify.'));
    await mount();
    await select(0);
    expect(body.textContent).toContain('Could not reach Spotify.');
    expect(body.textContent).not.toContain(NOT_SHARED);
    expect(button('play-all')).toBeNull();
  });

  test('a slow earlier playlist does not overwrite a newer selection', async () => {
    const tracks = deferred();
    api.playlistTracks = tracks.call;
    await mount();
    await select(0);
    await select(1);
    tracks.pending.q.resolve([track('new')]);
    await settle();
    tracks.pending.p.resolve([track('old')]);
    await settle();
    expect(labels()).toEqual(['X - NEW']);
  });

  test('a slow earlier failure does not overwrite a newer selection', async () => {
    const tracks = deferred();
    api.playlistTracks = tracks.call;
    await mount();
    await select(0);
    await select(1);
    tracks.pending.q.resolve([track('new')]);
    await settle();
    tracks.pending.p.reject(new ApiError(404, 'Spotify request failed.'));
    await settle();
    expect(labels()).toEqual(['X - NEW']);
    expect(body.textContent).not.toContain(NOT_SHARED);
  });

  test('the previous tracks are gone while the next ones load', async () => {
    await mount();
    await select(0);
    api.playlistTracks.mockReturnValue(new Promise(() => {}));
    await select(1);
    expect(rows()).toHaveLength(0);
    expect(body.textContent).toContain('Loading');
  });

  test('an empty playlist says so', async () => {
    api.playlistTracks.mockResolvedValue([]);
    await mount();
    await select(0);
    expect(body.textContent).toContain('This playlist is empty.');
  });

  test('having no playlists says so', async () => {
    api.playlists.mockResolvedValue([]);
    await mount();
    expect(body.textContent).toContain('You have no playlists.');
    expect(picker().disabled).toBe(true);
  });

  test('a failure to list the playlists shows its message', async () => {
    api.playlists.mockRejectedValue(new ApiError(429, 'Spotify request failed (429).'));
    await mount();
    expect(body.textContent).toContain('Spotify request failed (429).');
    expect(picker().disabled).toBe(true);
  });

  describe('Reload', () => {
    async function reload() {
      button('reload').click();
      await settle();
    }

    test('picks up new playlists and keeps the chosen one', async () => {
      await mount();
      await select(1);
      api.playlists.mockResolvedValue([playlist('n'), playlist('p'), playlist('q')]);
      api.playlistTracks.mockResolvedValue([track('c')]);
      await reload();
      expect(options()).toEqual(['N', 'P', 'Q']);
      expect(picker().selectedOptions[0].textContent).toBe('Q');
      expect(api.playlistTracks).toHaveBeenLastCalledWith('q');
      expect(labels()).toEqual(['X - C']);
      api.playlistTracks.mockClear();
      await select(0);
      expect(api.playlistTracks.mock.calls).toEqual([['n']]);
    });

    test('tries a failed playlist again', async () => {
      api.playlistTracks.mockRejectedValueOnce(new ApiError(0, 'Could not reach Spotify.'));
      await mount();
      await select(0);
      await reload();
      expect(labels()).toEqual(['X - A', 'X - B']);
      expect(body.textContent).not.toContain('Could not reach Spotify.');
    });

    test('tries a failed playlist list again', async () => {
      api.playlists.mockRejectedValueOnce(new ApiError(0, 'Could not reach Spotify.'));
      await mount();
      await reload();
      expect(options()).toEqual(['P', 'Q']);
      expect(picker().disabled).toBe(false);
      expect(body.textContent).not.toContain('Could not reach Spotify.');
      await select(0);
      expect(labels()).toEqual(['X - A', 'X - B']);
    });

    test('that fails keeps the playlists already listed', async () => {
      await mount();
      api.playlists.mockRejectedValue(new ApiError(0, 'Could not reach Spotify.'));
      await reload();
      expect(options()).toEqual(['P', 'Q']);
      expect(picker().disabled).toBe(false);
      expect(body.textContent).toContain('Could not reach Spotify.');
      expect(button('reload').disabled).toBe(false);
    });

    test('drops a chosen playlist that is gone', async () => {
      await mount();
      await select(1);
      api.playlists.mockResolvedValue([playlist('p')]);
      await reload();
      expect(picker().selectedOptions[0].textContent).toBe('Choose a playlist');
      expect(rows()).toHaveLength(0);
    });

    test('waits for the list before it can be pressed again', async () => {
      api.playlists.mockReturnValue(new Promise(() => {}));
      await mount();
      expect(button('reload').type).toBe('button');
      expect(button('reload').disabled).toBe(true);
    });

    test('is not overwritten by tracks asked for before it', async () => {
      await mount();
      const tracks = deferred();
      api.playlistTracks = tracks.call;
      await select(0);
      api.playlists.mockResolvedValue([playlist('q')]);
      await reload();
      tracks.pending.p.resolve([track('old')]);
      await settle();
      expect(rows()).toHaveLength(0);
    });
  });

  test('playlist names and track titles are text, not markup', async () => {
    api.playlists.mockResolvedValue([playlist('p', '<img src=x>')]);
    api.playlistTracks.mockResolvedValue([track('a', '<img src=y>')]);
    await mount();
    await select(0);
    expect(body.querySelector('img')).toBeNull();
    expect(options()).toEqual(['<img src=x>']);
    expect(labels()).toEqual(['X - <img src=y>']);
  });
});

describe('search', () => {
  const input = () => body.querySelector('input');

  beforeEach(() => mountLibraryWindow(body, { api, controller }));

  async function search(query) {
    input().value = query;
    press(input(), 'Enter');
    await settle();
  }

  test('search runs on Enter, not while typing', async () => {
    input().value = 'abc';
    input().dispatchEvent(new Event('input', { bubbles: true }));
    press(input(), 'c');
    press(input(), 'Enter', { isComposing: true });
    expect(api.search).not.toHaveBeenCalled();
    await search('abc');
    expect(api.search).toHaveBeenCalledWith('abc', 'track');
    expect(labels()).toEqual(['X - A', 'X - B']);
  });

  test('queue button enqueues the track', async () => {
    await search('abc');
    button('queue').click();
    expect(controller.enqueue).toHaveBeenCalledWith('spotify:track:a');
    expect(controller.playTracks).not.toHaveBeenCalled();
  });

  describe('Queue', () => {
    afterEach(() => vi.useRealTimers());

    const queueButton = () => button('queue');
    const shown = () => [queueButton().textContent, queueButton().getAttribute('aria-label')];

    test('says Queued for a moment once Spotify has taken the song', async () => {
      controller.enqueue.mockResolvedValue(true);
      await search('abc');
      vi.useFakeTimers();
      queueButton().click();
      await vi.advanceTimersByTimeAsync(0);
      expect(shown()).toEqual(['Queued', 'Queued X - A']);
      await vi.advanceTimersByTimeAsync(1000);
      queueButton().click();
      await vi.advanceTimersByTimeAsync(1000);
      expect(shown()).toEqual(['Queued', 'Queued X - A']);
      await vi.advanceTimersByTimeAsync(500);
      expect(shown()).toEqual(['Queue', 'Queue X - A']);
    });

    test('does not say so when it failed', async () => {
      controller.enqueue.mockResolvedValue(false);
      await search('abc');
      queueButton().click();
      await settle();
      expect(shown()).toEqual(['Queue', 'Queue X - A']);
    });
  });

  test('a local file is listed as not playable, with nothing to press', async () => {
    api.search.mockResolvedValue([{ ...track('a'), uri: 'spotify:local:X::A:1' }, track('b')]);
    await search('abc');
    const [local, other] = rows();
    expect(labels()).toEqual(['X - A', 'X - B']);
    expect(local.textContent).toContain('not playable');
    expect(local.querySelector('button')).toBeNull();
    expect(local.hasAttribute('tabindex')).toBe(false);
    doubleClick(local);
    press(local, 'Enter');
    expect(controller.playTracks).not.toHaveBeenCalled();
    expect(other.querySelector('button')).not.toBeNull();
    expect(other.textContent).not.toContain('not playable');
  });

  test('double-click on a result plays it', async () => {
    await search('abc');
    doubleClick(rows()[1]);
    expect(controller.playTracks).toHaveBeenCalledWith({ uris: ['spotify:track:b'] });
  });

  test('double-click or Enter on the queue button does not also play', async () => {
    await search('abc');
    doubleClick(button('queue'));
    press(button('queue'), 'Enter');
    expect(controller.playTracks).not.toHaveBeenCalled();
  });

  test('a slow earlier search does not overwrite a newer one', async () => {
    const results = deferred();
    api.search.mockImplementation(results.call);
    await search('first');
    await search('second');
    results.pending.second.resolve([track('new')]);
    await settle();
    results.pending.first.resolve([track('old')]);
    await settle();
    expect(labels()).toEqual(['X - NEW']);
  });

  test('a slow earlier failure does not overwrite a newer search', async () => {
    const results = deferred();
    api.search.mockImplementation(results.call);
    await search('first');
    await search('second');
    results.pending.second.resolve([track('new')]);
    await settle();
    results.pending.first.reject(new ApiError(0, 'Could not reach Spotify.'));
    await settle();
    expect(labels()).toEqual(['X - NEW']);
    expect(body.textContent).not.toContain('Could not reach Spotify.');
  });

  test('an emptied search box clears the results, also those still on the way', async () => {
    const results = deferred();
    api.search.mockImplementation(results.call);
    await search('first');
    await search('  ');
    results.pending.first.resolve([track('old')]);
    await settle();
    expect(rows()).toHaveLength(0);
    expect(body.textContent).not.toContain('Searching');
    expect(api.search).toHaveBeenCalledTimes(1);
  });

  test('no results says so', async () => {
    api.search.mockResolvedValue([]);
    await search('zzz');
    expect(body.textContent).toContain('No songs found.');
  });

  test('a failure shows its message', async () => {
    api.search.mockRejectedValue(new ApiError(0, 'Could not reach Spotify.'));
    await search('abc');
    expect(body.textContent).toContain('Could not reach Spotify.');
  });

  test('results are text, not markup', async () => {
    api.search.mockResolvedValue([track('a', '<img src=x>')]);
    await search('abc');
    expect(body.querySelector('img')).toBeNull();
    expect(labels()).toEqual(['X - <img src=x>']);
  });
});

describe('one window', () => {
  const input = () => body.querySelector('input');
  const picker = () => body.querySelector('select');
  const PLAYLIST = ['X - A', 'X - B'];

  beforeEach(async () => {
    api.search.mockResolvedValue([track('r'), track('s')]);
    mountLibraryWindow(body, { api, controller });
    await settle();
  });

  async function choose(index) {
    picker().value = String(index);
    picker().dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  }

  function type(query) {
    input().value = query;
    input().dispatchEvent(new Event('input', { bubbles: true }));
  }

  async function search(query) {
    type(query);
    press(input(), 'Enter');
    await settle();
  }

  test('results replace the playlist, and clearing the box brings it back', async () => {
    await choose(0);
    await search('x');
    expect(labels()).toEqual(['X - R', 'X - S']);
    type('');
    expect(labels()).toEqual(PLAYLIST);
  });

  test('choosing a playlist leaves the search', async () => {
    await search('x');
    await choose(0);
    expect(input().value).toBe('');
    expect(labels()).toEqual(PLAYLIST);
  });

  test('a late search answer does not cover a cleared box', async () => {
    await choose(0);
    const results = deferred();
    api.search.mockImplementation(results.call);
    await search('x');
    type('');
    results.pending.x.resolve([track('r')]);
    await settle();
    expect(labels()).toEqual(PLAYLIST);
  });

  test('Reload leaves the search, to show what it loaded', async () => {
    await choose(0);
    await search('x');
    button('reload').click();
    await settle();
    expect(input().value).toBe('');
    expect(labels()).toEqual(PLAYLIST);
  });

  test('rows and the chosen playlist link to Spotify', async () => {
    const playlistLink = () => body.querySelector('[data-part=playlist-link]');
    expect(playlistLink().hidden).toBe(true);
    await choose(0);
    expect(playlistLink().hidden).toBe(false);
    expect(playlistLink().href).toBe('https://open.spotify.com/playlist/p');
    expect(playlistLink().textContent).toBe('OPEN SPOTIFY');
    const link = rows()[0].querySelector('a');
    expect(link.href).toBe('https://open.spotify.com/track/a');
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noreferrer');
    expect(link.getAttribute('aria-label')).toBe('Open X - A in Spotify');
  });

  test('a playlist gone on reload takes its link with it', async () => {
    await choose(1);
    api.playlists.mockResolvedValue([playlist('p')]);
    button('reload').click();
    await settle();
    expect(body.querySelector('[data-part=playlist-link]').hidden).toBe(true);
  });

  test('using a row link does not play the row', async () => {
    await choose(0);
    const link = rows()[0].querySelector('a');
    doubleClick(link);
    press(link, 'Enter');
    expect(controller.playTracks).not.toHaveBeenCalled();
  });

  test('playlist rows can be queued', async () => {
    await choose(0);
    rows()[1].querySelector('[data-cmd=queue]').click();
    expect(controller.enqueue).toHaveBeenCalledWith('spotify:track:b');
    expect(controller.playTracks).not.toHaveBeenCalled();
  });
});

describe('songs or albums', () => {
  const input = () => body.querySelector('input');
  const filter = (kind) => body.querySelector(`[data-kind=${kind}]`);
  const album = { uri: 'spotify:album:z', title: 'Z', artist: 'X', url: 'https://open.spotify.com/album/z' };

  beforeEach(async () => {
    api.search.mockImplementation(async (query, kind) => (kind === 'album' ? [album] : [track('a')]));
    mountLibraryWindow(body, { api, controller });
    await settle();
  });

  async function search(query) {
    input().value = query;
    press(input(), 'Enter');
    await settle();
  }

  const pressed = () => ['track', 'album'].map((kind) => filter(kind).getAttribute('aria-pressed'));

  test('searches songs unless told otherwise, and says which', async () => {
    expect([filter('track').textContent, filter('album').textContent]).toEqual(['Songs', 'Albums']);
    expect(pressed()).toEqual(['true', 'false']);
    await search('abc');
    expect(labels()).toEqual(['X - A']);
  });

  test('choosing Albums searches the same words again, for albums', async () => {
    await search('abc');
    filter('album').click();
    await settle();
    expect(pressed()).toEqual(['false', 'true']);
    expect(api.search).toHaveBeenLastCalledWith('abc', 'album');
    expect(labels()).toEqual(['X - Z']);
  });

  test('an album plays as a whole, links to Spotify and cannot be queued', async () => {
    filter('album').click();
    await search('abc');
    doubleClick(rows()[0]);
    expect(controller.playTracks).toHaveBeenCalledWith({ contextUri: 'spotify:album:z' });
    expect(rows()[0].querySelector('a').href).toBe('https://open.spotify.com/album/z');
    expect(rows()[0].querySelector('[data-cmd=queue]')).toBeNull();
  });

  test('choosing a filter with an empty box searches nothing and keeps the playlist', async () => {
    filter('album').click();
    await settle();
    expect(api.search).not.toHaveBeenCalled();
    expect(pressed()).toEqual(['false', 'true']);
  });
});
