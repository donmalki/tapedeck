import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError, createApi } from '../src/spotify/api.js';

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
// A 204 has no body: reading it as JSON throws.
const noContent = () => ({ ok: true, status: 204, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } });
const item = (title) => ({
  uri: `spotify:track:${title}`, name: title, artists: [{ name: 'X' }, { name: 'Y' }], duration_ms: 1000,
});
const track = (title) => ({
  uri: `spotify:track:${title}`, title, artist: 'X, Y', durationMs: 1000,
  imageUrl: null, url: `https://open.spotify.com/track/${title}`,
});

let fetch, getToken, onAuthLost, api;

const url = (call = 0) => fetch.mock.calls[call][0];
const init = (call = 0) => fetch.mock.calls[call][1];
const sent = () => JSON.parse(init().body);

beforeEach(() => {
  fetch = vi.fn().mockResolvedValue(reply({ items: [], next: null, tracks: { items: [] } }));
  getToken = vi.fn().mockResolvedValue('tok');
  onAuthLost = vi.fn();
  api = createApi({ getToken, fetch, onAuthLost });
});

test('me gives the display name, or null without one', async () => {
  fetch.mockResolvedValueOnce(reply({ display_name: 'Ana' })).mockResolvedValueOnce(reply({ display_name: null }));
  expect(await api.me()).toBe('Ana');
  expect(url()).toBe('https://api.spotify.com/v1/me');
  expect(await api.me()).toBeNull();
});

test('upcoming gives what plays and what follows', async () => {
  fetch.mockResolvedValueOnce(reply({ currently_playing: item('a'), queue: [item('b'), null] }));
  expect(await api.upcoming()).toEqual({ current: track('a'), next: [track('b')] });
  expect(url()).toBe('https://api.spotify.com/v1/me/player/queue');
});

test('upcoming with nothing playing', async () => {
  fetch.mockResolvedValueOnce(reply({ currently_playing: null, queue: [] }));
  expect(await api.upcoming()).toEqual({ current: null, next: [] });
});

// The queue can hold podcast episodes, which have no artists.
test('upcoming takes an episode too', async () => {
  fetch.mockResolvedValueOnce(reply({ currently_playing: { uri: 'spotify:episode:e', name: 'E', duration_ms: 5 }, queue: [] }));
  expect((await api.upcoming()).current).toEqual({
    uri: 'spotify:episode:e', title: 'E', artist: '', durationMs: 5, imageUrl: null, url: 'https://open.spotify.com/episode/e',
  });
});

describe('cover art', () => {
  const image = (width) => ({ url: `https://i.scdn.co/${width}`, width });
  const cover = async (extra) => {
    fetch.mockResolvedValueOnce(reply({ currently_playing: { ...item('a'), ...extra }, queue: [] }));
    return (await api.upcoming()).current.imageUrl;
  };

  // Shown at 96px, so 192 is enough for a sharp screen.
  test('is the smallest image of at least 192px, in any order', async () => {
    expect(await cover({ album: { images: [image(640), image(160), image(64), image(300)] } })).toBe('https://i.scdn.co/300');
  });

  test('is the widest there is when all are small', async () => {
    expect(await cover({ album: { images: [image(64), image(32)] } })).toBe('https://i.scdn.co/64');
  });

  test('takes images without a width, and an episode its own', async () => {
    expect(await cover({ album: { images: [{ url: 'https://i.scdn.co/x' }] } })).toBe('https://i.scdn.co/x');
    expect(await cover({ images: [image(300)] })).toBe('https://i.scdn.co/300');
  });

  test('is null without images', async () => {
    expect(await cover({ album: { images: [] } })).toBeNull();
    expect(await cover({})).toBeNull();
  });
});

// With little to show, Spotify pads the queue by going round what it has.
test('upcoming lists each song once, however often Spotify repeats it', async () => {
  const repeated = (current, queue) => {
    fetch.mockResolvedValueOnce(reply({ currently_playing: item(current), queue: queue.map(item) }));
    return api.upcoming();
  };
  expect(await repeated('a', Array(20).fill('a'))).toEqual({ current: track('a'), next: [] });
  expect((await repeated('a', ['b', 'a', 'a', 'a'])).next).toEqual([track('b')]);
  expect((await repeated('a', ['b', 'c', 'a', 'b', 'c', 'a'])).next).toEqual([track('b'), track('c')]);
});

test('search can ask for albums instead of songs', async () => {
  fetch.mockResolvedValueOnce(reply({ albums: { items: [
    { uri: 'spotify:album:z', name: 'Z', artists: [{ name: 'X' }, { name: 'Y' }], images: [] }, null,
  ] } }));
  expect(await api.search('z', 'album')).toEqual([
    { uri: 'spotify:album:z', title: 'Z', artist: 'X, Y', imageUrl: null, url: 'https://open.spotify.com/album/z', durationMs: undefined },
  ]);
  expect(url()).toBe('https://api.spotify.com/v1/search?q=z&type=album&limit=10');
});

describe('errors', () => {
  const unauthorized = () => reply({ error: { message: 'The access token expired' } }, 401);
  const tokensSent = () => fetch.mock.calls.map(([, options]) => options.headers.Authorization);

  test('a 401 is tried once more with a renewed token', async () => {
    getToken.mockResolvedValueOnce('stale').mockResolvedValue('fresh');
    fetch.mockResolvedValueOnce(unauthorized());
    await api.playlists();
    expect(getToken.mock.calls).toEqual([[undefined], ['stale']]);
    expect(tokensSent()).toEqual(['Bearer stale', 'Bearer fresh']);
    expect(onAuthLost).not.toHaveBeenCalled();
  });

  test('a second 401 calls onAuthLost', async () => {
    fetch.mockResolvedValue(unauthorized());
    await expect(api.playlists()).rejects.toMatchObject({ status: 401 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(onAuthLost).toHaveBeenCalledTimes(1);
  });

  test('a 401 whose renewal brings no token leaves the login alone', async () => {
    getToken.mockResolvedValueOnce('stale').mockResolvedValue(null);
    fetch.mockResolvedValue(unauthorized());
    await expect(api.playlists()).rejects.toMatchObject({ status: 0 });
    expect(onAuthLost).not.toHaveBeenCalled();
  });

  test('a 404 (editorial playlist) is an ApiError with its status and Spotify message', async () => {
    fetch.mockResolvedValue(reply({ error: { message: 'Resource not found' } }, 404));
    const error = await api.playlistTracks('p').catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(404);
    expect(error.message).toBe('Spotify request failed (404): Resource not found');
    expect(onAuthLost).not.toHaveBeenCalled();
  });

  test('an error without a JSON body still carries the status', async () => {
    fetch.mockResolvedValue({ ...noContent(), ok: false, status: 502 });
    await expect(api.setShuffle('dev1', true)).rejects.toMatchObject({ status: 502, message: 'Spotify request failed (502).' });
  });

  test('a network failure is an ApiError with status 0', async () => {
    fetch.mockRejectedValue(new TypeError('offline'));
    await expect(api.playlists()).rejects.toMatchObject({ name: 'ApiError', status: 0 });
  });

  // getToken() also returns null when Spotify is merely unreachable, so this must not log out.
  test('without a token nothing is sent and the login is left alone', async () => {
    getToken.mockResolvedValue(null);
    await expect(api.playlists()).rejects.toMatchObject({ name: 'ApiError', status: 0 });
    expect(fetch).not.toHaveBeenCalled();
    expect(onAuthLost).not.toHaveBeenCalled();
  });
});

describe('player commands', () => {
  beforeEach(() => fetch.mockResolvedValue(noContent()));

  test('play sends the context and offset to the device with the token', async () => {
    await api.play('dev 1', { contextUri: 'spotify:playlist:p', offsetUri: 'spotify:track:b' });
    expect(url()).toBe('https://api.spotify.com/v1/me/player/play?device_id=dev+1');
    expect(init().method).toBe('PUT');
    expect(init().headers.Authorization).toBe('Bearer tok');
    expect(sent()).toEqual({ context_uri: 'spotify:playlist:p', offset: { uri: 'spotify:track:b' } });
  });

  test('play sends a list of uris', async () => {
    await api.play('dev1', { uris: ['spotify:track:a'] });
    expect(sent()).toEqual({ uris: ['spotify:track:a'] });
  });

  test('transfer moves playback to the device and starts it', async () => {
    await api.transfer('dev1');
    expect(url()).toBe('https://api.spotify.com/v1/me/player');
    expect(init().method).toBe('PUT');
    expect(sent()).toEqual({ device_ids: ['dev1'], play: true });
  });

  test('queue, shuffle and repeat name the device in query parameters', async () => {
    await api.queue('dev1', 'spotify:track:a');
    await api.setShuffle('dev1', true);
    await api.setRepeat('dev1', 'context');
    expect(fetch.mock.calls.map(([u, i]) => `${i.method} ${u.replace('https://api.spotify.com/v1', '')}`)).toEqual([
      'POST /me/player/queue?uri=spotify%3Atrack%3Aa&device_id=dev1',
      'PUT /me/player/shuffle?state=true&device_id=dev1',
      'PUT /me/player/repeat?state=context&device_id=dev1',
    ]);
  });
});

describe('library', () => {
  test('playlists follow pagination and skip null entries', async () => {
    const playlist = (id) => ({ id, uri: `spotify:playlist:${id}`, name: id.toUpperCase(), owner: {} });
    fetch
      .mockResolvedValueOnce(reply({ items: [playlist('a'), null], next: 'https://api.spotify.com/v1/me/playlists?offset=50' }))
      .mockResolvedValueOnce(reply({ items: [playlist('b')], next: null }));
    expect(await api.playlists()).toEqual([
      { id: 'a', uri: 'spotify:playlist:a', name: 'A' },
      { id: 'b', uri: 'spotify:playlist:b', name: 'B' },
    ]);
    expect(url(0)).toBe('https://api.spotify.com/v1/me/playlists?limit=50');
    expect(url(1)).toBe('https://api.spotify.com/v1/me/playlists?offset=50');
  });

  test('playlist tracks follow pagination and skip unavailable entries', async () => {
    fetch
      .mockResolvedValueOnce(reply({ items: [{ item: item('A') }, { item: null }], next: 'https://api.spotify.com/v1/next' }))
      .mockResolvedValueOnce(reply({ items: [{ track: item('B') }], next: null }));
    expect(await api.playlistTracks('p')).toEqual([track('A'), track('B')]);
    expect(url(0)).toBe('https://api.spotify.com/v1/playlists/p/items?limit=100');
    expect(url(1)).toBe('https://api.spotify.com/v1/next');
  });

  test('search asks for at most 10 tracks and encodes the query', async () => {
    await api.search('a&b');
    expect(url()).toContain('q=a%26b');
    expect(url()).toContain('type=track');
    expect(url()).toContain('limit=10');
  });

  test('search maps the results to tracks', async () => {
    fetch.mockResolvedValue(reply({ tracks: { items: [item('A'), null] } }));
    expect(await api.search('a')).toEqual([track('A')]);
  });

  test('empty search makes no request', async () => {
    expect(await api.search('  ')).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
