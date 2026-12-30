import { describe, expect, test, vi } from 'vitest';
import { createYouTubeApi } from '../src/youtube/api.js';
import { AHEAD, BEHIND, END_LEAD, afterFailure, loadingPercent, nextStep, songAt } from '../src/youtube/feeder.js';
import { fragmentAt } from '../src/youtube/mp4.js';
import { createQueue } from '../src/youtube/queue.js';
import { songFile } from './youtube-fakes.js';

const reply = (body, { ok = true, status = 200, headers = {} } = {}) => ({
  ok, status, headers: { get: (name) => headers[name] ?? null }, json: async () => body, arrayBuffer: async () => body,
});

test('loadingPercent rises fast, then slowly, and never says it is done', () => {
  expect([0, 3000, 7000].map(loadingPercent)).toEqual([0, 47, 74]);
  expect(loadingPercent(26_000)).toBeLessThan(90);
  expect(loadingPercent(3_600_000)).toBeLessThan(90);
});

describe('api', () => {
  test('songs and playlists take their shape', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(reply([{ id: 'x1', title: 'T', artist: 'A', seconds: null, image: null }]))
      .mockResolvedValueOnce(reply([{ id: 'VLPL9', title: 'P', author: 'Me', image: 'https://i' }]))
      .mockResolvedValueOnce(reply({ title: 'P', tracks: [{ id: 'x2', title: 'U', artist: 'B', seconds: 61, image: 'https://j' }] }));
    const api = createYouTubeApi({ fetch });
    expect(await api.search('a b', 'song')).toEqual([{
      uri: 'youtube:x1', id: 'x1', title: 'T', artist: 'A', durationMs: 0, imageUrl: null, url: 'https://music.youtube.com/watch?v=x1',
    }]);
    expect(await api.search('p', 'playlist')).toEqual([{
      id: 'VLPL9', title: 'P', author: 'Me', imageUrl: 'https://i', url: 'https://music.youtube.com/playlist?list=PL9',
    }]);
    expect(await api.playlist('VLPL9')).toMatchObject({ title: 'P', tracks: [{ durationMs: 61_000 }] });
    expect(fetch.mock.calls[0][0]).toBe('http://127.0.0.1:47124/search?q=a+b&kind=song');
  });

  test('a piece comes with the total size', async () => {
    const data = new ArrayBuffer(10);
    const fetch = vi.fn().mockResolvedValue(reply(data, { headers: { 'X-Total': '30' } }));
    expect(await createYouTubeApi({ fetch }).piece('x', 20)).toEqual({ data, total: 30 });
    expect(fetch.mock.calls[0][0]).toBe('http://127.0.0.1:47124/audio?id=x&from=20');
    await expect(createYouTubeApi({ fetch }).piece('x', 25)).rejects.toThrow('broken piece');
  });

  test('down is set only when the helper cannot be reached', async () => {
    const gone = createYouTubeApi({ fetch: vi.fn().mockImplementation(async () => { throw new TypeError('Failed to fetch'); }) });
    await expect(gone.prepare('x')).rejects.toMatchObject({ down: true });
    const refused = createYouTubeApi({ fetch: vi.fn().mockResolvedValue(reply({ error: 'No audio.' }, { ok: false, status: 502 })) });
    const error = await refused.prepare('x').catch((e) => e);
    expect(error.message).toBe('No audio.');
    expect(error.down).toBeUndefined();
    const aborted = new AbortController();
    aborted.abort();
    expect((await gone.prepare('x', aborted.signal).catch((e) => e)).down).toBeUndefined();
  });

  test('log posts a line and never throws', async () => {
    const fetch = vi.fn().mockResolvedValue(reply({}));
    await createYouTubeApi({ fetch }).log('open', { n: 1 });
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"event":"open","n":1}' });
    await createYouTubeApi({ fetch: () => { throw new Error('no'); } }).log('open');
  });
});

describe('queue', () => {
  const ids = (queue) => queue.entries.map((e) => e.track);

  test('entries are their own objects, and failed ones are passed over', () => {
    const queue = createQueue();
    const [a, b, c] = queue.replace(['x', 'x', 'y']);
    expect(a).not.toBe(b);
    b.failed = true;
    expect(queue.after(a)).toBe(c);
    expect(queue.before(c)).toBe(a);
    expect(queue.after(c)).toBeNull();
    expect(queue.after({})).toBe(a);
    expect(queue.before({})).toBeNull();
  });

  test('insert, move and listeners', () => {
    const queue = createQueue();
    const heard = vi.fn();
    queue.onChange(heard);
    queue.add('a');
    queue.insertAfter(undefined, 'first');
    const [, a] = queue.entries;
    queue.add('b');
    queue.insertAfter(a, 'x');
    expect(ids(queue)).toEqual(['first', 'a', 'x', 'b']);
    queue.moveAfter(queue.entries[3], a);
    expect(ids(queue)).toEqual(['first', 'a', 'b', 'x']);
    queue.moveAfter(queue.entries[2], a); // already there
    expect(heard).toHaveBeenCalledTimes(5);
  });
});

describe('the index of a song', () => {
  const file = songFile(95);
  const header = file.bytes(0, 152);

  test('gives where the fragment holding a second starts', () => {
    expect(fragmentAt(header, 0)).toEqual({ byte: file.frags[0].byte, time: 0 });
    expect(fragmentAt(header, 39.9)).toEqual({ byte: file.frags[3].byte, time: 30 });
    expect(fragmentAt(header, 40)).toEqual({ byte: file.frags[4].byte, time: 40 });
    expect(fragmentAt(header, 500)).toEqual({ byte: file.frags[9].byte, time: 90 });
  });

  test('is null without a usable one', () => {
    expect(fragmentAt(new ArrayBuffer(64), 1)).toBeNull();
    expect(fragmentAt(header.slice(0, 60), 1)).toBeNull();
    const nested = header.slice(0);
    new DataView(nested).setUint32(32, 0x80000010);
    expect(fragmentAt(nested, 1)).toBeNull();
  });
});

describe('the tested decisions', () => {
  const song = (start, end, pieceSeconds = 65) => ({ start, end, pieceSeconds });
  const at = (o) => ({ position: 0, bufferedStart: 0, bufferedEnd: 0, songs: [], queueHasNext: true, ended: false, ...o });

  test('limits', () => expect([AHEAD, BEHIND, END_LEAD]).toEqual([480, 60, 30]));

  test('append, remove, next, end', () => {
    const songs = [song(0, null)];
    expect(nextStep(at({ position: 100, bufferedStart: 50, bufferedEnd: 515, songs })).do).toBe('append');
    expect(nextStep(at({ position: 100, bufferedStart: 50, bufferedEnd: 516, songs })).do).toBe('nothing');
    expect(nextStep(at({ position: 61, bufferedEnd: 500, songs }))).toEqual({ do: 'remove', from: 0, to: 11 });
    expect(nextStep(at({ position: 1, bufferedEnd: 200, songs: [song(0, 200)] })).do).toBe('next');
    const last = { position: 170, bufferedStart: 120, bufferedEnd: 200, songs: [song(0, 200)], queueHasNext: false };
    expect(nextStep(at(last)).do).toBe('end');
    expect(nextStep(at({ ...last, position: 169.9 })).do).toBe('nothing');
    expect(nextStep(at({ ...last, ended: true })).do).toBe('nothing');
  });

  test('which song, and when to give up on a piece', () => {
    const songs = [song(0, 200), song(200, null)];
    expect([0, 199, 200, 900].map((p) => songAt(songs, p))).toEqual([0, 0, 1, 1]);
    expect([afterFailure(4, 100), afterFailure(5, 100), afterFailure(1, 0)]).toEqual(['retry', 'cut', 'cut']);
  });
});
