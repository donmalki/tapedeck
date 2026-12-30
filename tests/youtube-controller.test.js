import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createYouTubeController } from '../src/youtube/controller.js';
import { FakeAudio, FakeMediaSource, fakeHelper, run, setUp, track } from './youtube-fakes.js';

const LENGTHS = { a: 200, b: 200, c: 200, d: 200, e: 200, short: 20, long: 800, hour: 3600 };
const DOWN = 'The YouTube helper is not running.';
const NOT_ANSWERING = 'YouTube is not answering. Trying again soon.';

let api, audio, controller, state, mediaSession, handlers;

beforeEach(async () => {
  setUp();
  api = fakeHelper(LENGTHS);
  audio = new FakeAudio();
  handlers = {};
  mediaSession = { metadata: null, setActionHandler: (key, fn) => { handlers[key] = fn; } };
  controller = createYouTubeController({ api, audio, MediaSource: FakeMediaSource, volume: 0.5, mediaSession });
  controller.subscribe((s) => { state = s; });
  await run(0.1);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

const sb = () => FakeMediaSource.all.at(-1).sb;
const tracks = (...ids) => ids.map((id) => track(id, LENGTHS[id]));
const start = async (...ids) => {
  await controller.playTracks({ tracks: tracks(...ids) });
  await run(2);
};
const playing = () => state.track?.id;
const heardFrom = () => audio.currentTime;
// Where in its own file the music now heard comes from must be where the state says.
const loaded = () => audio.range() !== undefined;
// Jumps to shortly before the end of the current song.
const nearEnd = async (left) => {
  await controller.seek(state.track.durationMs - left * 1000);
  await run(1);
};
const starts = () => api.of('song_start').map((e) => e.id);

describe('state and simple commands', () => {
  test('a subscriber gets the idle state at once', () => {
    expect(state).toEqual({
      active: false, paused: true, track: null, positionMs: 0, shuffle: false, repeat: 'off', volume: 0.5, error: null,
      loading: null, coming: null,
    });
    expect(audio.volume).toBe(0.5);
  });

  test('playTracks plays the chosen song, and the position moves', async () => {
    await controller.playTracks({ tracks: tracks('a', 'b', 'c'), index: 1 });
    await run(3);
    expect(state).toMatchObject({ active: true, paused: false, error: null, track: { id: 'b', durationMs: 200_000 } });
    const seen = new Set();
    controller.subscribe((s) => seen.add(s.positionMs));
    await run(2);
    expect(seen.size).toBeGreaterThanOrEqual(5);
    expect(api.of('song_start')).toMatchObject([{ id: 'b', how: 'first' }]);
  });

  test('pause, toggle, stop and volume', async () => {
    await start('a', 'b');
    expect(await controller.pause()).toBe(true);
    expect(state.paused).toBe(true);
    await controller.toggle();
    expect(state.paused).toBe(false);
    await run(10);
    await controller.stop();
    await run(1);
    expect(state).toMatchObject({ paused: true, positionMs: 0 });
    await controller.setVolume(3);
    expect(state.volume).toBe(1);
    expect(audio.volume).toBe(1);
  });

  test('commands with nothing to play resolve to false and do not throw', async () => {
    for (const name of ['play', 'pause', 'next', 'prev', 'stop']) expect(await controller[name]()).toBe(false);
    expect(await controller.seek(1000)).toBe(false);
    expect(await controller.playTracks({ tracks: [] })).toBe(false);
  });

  test('the length is corrected once known', async () => {
    await controller.playTracks({ tracks: [track('a')] });
    await run(10);
    expect(state.track.durationMs).toBe(200_000);
  });

  test('a blocked play is reported and cleared', async () => {
    audio.blocked = true;
    await start('a');
    expect(state.error).toBe('The browser blocked playback. Press play again.');
    audio.blocked = false;
    await controller.pause();
    await controller.play();
    await run(0.1);
    expect(state.error).toBeNull();
  });
});

describe('the queue', () => {
  test('songs follow each other in the one stream', async () => {
    await start('a', 'b', 'c');
    await run(15);
    expect(api.of('next_ready')).toHaveLength(1);
    await nearEnd(3);
    await run(5);
    expect(playing()).toBe('b');
    expect(starts()).toEqual(['a', 'b']);
    expect(api.of('song_start')[1].how).toBe('auto');
    expect(FakeMediaSource.all).toHaveLength(1);
  });

  test('enqueue and playNext on an empty queue do not play; Play starts it', async () => {
    const heard = vi.fn();
    controller.onQueued(heard);
    await controller.enqueue(track('a'));
    await controller.playNext(track('b'));
    await run(2);
    expect(state.active).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(controller.upcoming().next[0].id).toBe('b');
    await controller.play();
    await run(2);
    expect(playing()).toBe('b');
    expect(controller.upcoming()).toMatchObject({ current: { id: 'b' }, next: [{ id: 'a' }] });
  });

  test('next goes on; with nothing after it does nothing', async () => {
    await start('a', 'b');
    await run(10);
    expect(await controller.next()).toBe(true);
    await run(1);
    expect(playing()).toBe('b');
    expect(api.of('skip_done')).toMatchObject([{ prepared: true }]);
    const calls = api.calls.length;
    expect(await controller.next()).toBe(false);
    expect(api.calls).toHaveLength(calls);
  });

  test('a song not prepared: the current one plays on until it arrives', async () => {
    api.delays.c = 5000;
    await start('a', 'b', 'c');
    await run(5);
    await controller.playTracks({ tracks: tracks('c') });
    await run(3);
    expect(playing()).toBe('a');
    const at = heardFrom();
    await run(1);
    expect(heardFrom()).toBeGreaterThan(at + 0.8);
    await run(3);
    expect(playing()).toBe('c');
    expect(state.positionMs).toBeLessThan(2000);
    expect(api.of('song_start').at(-1).how).toBe('change');
  });

  test('a second playTracks before the first arrives wins', async () => {
    api.delays.b = 3000;
    await start('a');
    await controller.playTracks({ tracks: tracks('b') });
    await run(1);
    await controller.playTracks({ tracks: tracks('c') });
    await run(5);
    expect(playing()).toBe('c');
    expect(starts()).toEqual(['a', 'c']);
  });

  test('upcoming lists everything that follows, also while another queue is on its way', async () => {
    api.delays.c = 3000;
    await start('a', 'b', 'd');
    expect(controller.upcoming()).toMatchObject({ current: { id: 'a' }, next: [{ id: 'b' }, { id: 'd' }] });
    await controller.playTracks({ tracks: tracks('b', 'c', 'e'), index: 1 });
    expect(controller.upcoming()).toMatchObject({ current: { id: 'a' }, next: [{ id: 'c' }, { id: 'e' }] });
    await run(5);
    expect(controller.upcoming()).toMatchObject({ current: { id: 'c' }, next: [{ id: 'e' }] });
  });

  test('a chosen song that fails does not leave later ones waiting', async () => {
    await start('a');
    api.broken.add('b');
    await controller.playTracks({ tracks: tracks('b') });
    await run(2);
    expect(playing()).toBe('a');
    await controller.enqueue(track('c', LENGTHS.c));
    await run(5);
    await nearEnd(3);
    await run(5);
    expect(playing()).toBe('c');
  });

  test('a queue change while a song is on its way', async () => {
    api.delays.b = 3000;
    await start('a', 'b');
    await controller.playNext(track('c'));
    await run(6);
    expect(sb().removed ?? []).toEqual([]);
    expect(controller.upcoming().next[0].id).toBe('c');
    await nearEnd(2);
    await run(4);
    expect(starts()).toEqual(['a', 'c']);
  });

  test('pausing while a song is on its way: it arrives paused', async () => {
    api.delays.b = 3000;
    await start('a', 'c');
    await controller.playTracks({ tracks: tracks('b') });
    await controller.pause();
    await run(5);
    expect(state).toMatchObject({ paused: true, positionMs: 0, track: { id: 'b' } });
  });

  test('prev: to the start after 3 s, to the song before within them', async () => {
    await start('a', 'b');
    await run(8);
    await controller.next();
    await run(10);
    await controller.prev();
    await run(1);
    expect(playing()).toBe('b');
    expect(state.positionMs).toBeLessThan(2000);
    await controller.prev();
    await run(2);
    expect(playing()).toBe('a');
    expect(state.positionMs).toBeLessThan(3000);
    await run(10);
    await controller.prev();
    await run(1);
    await controller.prev();
    await run(1);
    expect(playing()).toBe('a');
  });

  test('a song that left the buffer is fetched again', async () => {
    await start('a', 'b');
    await run(5);
    await controller.next();
    await run(70);
    expect(sb().ranges[0][0]).toBeGreaterThan(5);
    await controller.seek(0);
    await run(1);
    const fetched = api.calls.filter((c) => c === 'prepare a').length;
    await controller.prev();
    await run(3);
    expect(api.calls.filter((c) => c === 'prepare a')).toHaveLength(fetched + 1);
    expect(playing()).toBe('a');
    expect(state.positionMs).toBeLessThan(3500);
    expect(loaded()).toBe(true);
    // And the song after it follows again.
    await run(5);
    await nearEnd(2);
    await run(4);
    expect(playing()).toBe('b');
  });

  test('after the last song: paused and shown; Play starts it again', async () => {
    await start('short');
    await run(25);
    expect(state).toMatchObject({ active: true, paused: true, track: { id: 'short' }, positionMs: 20_000 });
    expect(api.of('queue_end')).toHaveLength(1);
    await controller.play();
    await run(3);
    expect(state).toMatchObject({ paused: false, track: { id: 'short' } });
    expect(state.positionMs).toBeGreaterThan(1000);
    expect(state.positionMs).toBeLessThan(5000);
  });

  test('after the last song, Play goes on with what was added since', async () => {
    await start('short');
    await run(25);
    await controller.enqueue(track('b'));
    await run(3);
    expect(state).toMatchObject({ paused: true, track: { id: 'short' } });
    await controller.play();
    await run(3);
    expect(state).toMatchObject({ paused: false, track: { id: 'b' } });
  });

  test('the same song can be in the queue twice', async () => {
    await start('short', 'short', 'b');
    await run(45);
    expect(starts()).toEqual(['short', 'short', 'b']);
  });

  test('the stream is ended within 30 s of the last song, and can grow again', async () => {
    await start('short');
    await run(3);
    expect(api.of('stream_end')).toHaveLength(1);
    await controller.enqueue(track('b'));
    await run(25);
    expect(playing()).toBe('b');
    expect(state.paused).toBe(false);
  });
});

describe('the percentage while a song is on its way', () => {
  test('the first song: it rises, and goes when the song arrives', async () => {
    api.delays.a = 6000;
    await controller.playTracks({ tracks: tracks('a') });
    await run(0.3);
    expect(state).toMatchObject({ loading: null, coming: null });
    await run(1);
    const early = state.loading;
    expect(early).toBeGreaterThan(0);
    expect(state).toMatchObject({ track: null, coming: { id: 'a' } });
    await run(3);
    expect(state.loading).toBeGreaterThan(early);
    await run(3);
    expect(state).toMatchObject({ track: { id: 'a' }, loading: null, coming: null });
  });

  test('a change: the song before stays the current one', async () => {
    api.delays.c = 5000;
    await start('a');
    await controller.playTracks({ tracks: tracks('c') });
    await run(3);
    expect(state).toMatchObject({ paused: false, track: { id: 'a' }, coming: { id: 'c' } });
    expect(state.loading).toBeGreaterThan(0);
  });

  test('a prepared song never shows it, nor does preparing one', async () => {
    const seen = new Set();
    api.delays.b = 3000;
    await start('a', 'b');
    controller.subscribe((s) => seen.add(s.loading));
    await run(10);
    await controller.next();
    await run(2);
    expect(playing()).toBe('b');
    expect([...seen]).toEqual([null]);
  });

  test('a skipped song: the count starts again for the next one', async () => {
    api.broken.add('a');
    api.delays.a = 6000;
    api.delays.b = 6000;
    await controller.playTracks({ tracks: tracks('a', 'b') });
    await run(5.9);
    const before = state.loading;
    await run(1.3);
    expect(state.coming.id).toBe('b');
    expect(state.loading).toBeGreaterThan(0);
    expect(state.loading).toBeLessThan(before);
  });

  test('only the message while the helper is away or YouTube is on hold', async () => {
    api.down = true;
    await start('a');
    expect(state).toMatchObject({ error: DOWN, loading: null, coming: null });
    api.down = false;
    await run(8);
    for (const id of ['b', 'c', 'd']) api.broken.add(id);
    await controller.playTracks({ tracks: tracks('b', 'c', 'd') });
    await run(5);
    expect(state).toMatchObject({ error: NOT_ANSWERING, loading: null, coming: null });
  });
});

describe('replacing the prepared song', () => {
  test('playNext: the new one is fetched first, the old one follows it', async () => {
    api.delays.c = 2000;
    await start('a', 'b');
    await run(10);
    await controller.playNext(track('c'));
    await run(1);
    expect(sb().ranges.at(-1)[1]).toBeGreaterThan(399); // b is still there
    await run(4);
    expect(api.of('replaced')).toMatchObject([{ title: 'B', by: 'C' }]);
    expect(sb().removed.at(-1)[0]).toBeCloseTo(200, 1);
    await nearEnd(3);
    await run(10);
    expect(playing()).toBe('c');
    await nearEnd(3);
    await run(8);
    expect(starts()).toEqual(['a', 'c', 'b']);
    expect(api.of('paused')).toEqual([]);
  });

  test('with under 3 s left the old one plays, and the new one follows it', async () => {
    await start('a', 'b', 'd');
    await run(5);
    await nearEnd(2.5);
    await controller.playNext(track('c'));
    await run(5);
    expect(playing()).toBe('b');
    expect(api.of('replaced')).toEqual([]);
    expect(controller.upcoming().next[0].id).toBe('c');
    await run(5);
    await nearEnd(3);
    await run(10);
    await nearEnd(3);
    await run(10);
    expect(starts()).toEqual(['a', 'b', 'c', 'd']);
  });

  test('not ready in time: the old one plays, and the new one follows it', async () => {
    api.delays.c = 20_000;
    await start('a', 'b');
    await run(5);
    await nearEnd(6);
    await controller.playNext(track('c'));
    await run(30);
    expect(playing()).toBe('b');
    expect(controller.upcoming().next[0].id).toBe('c');
    expect(api.calls.filter((x) => x === 'prepare c')).toHaveLength(1);
  });

  test('nothing should follow any more: the prepared one is removed', async () => {
    await start('a', 'b');
    await run(10);
    // A new queue whose only other song never comes.
    api.broken.add('c');
    await controller.playTracks({ tracks: tracks('c') });
    await run(5);
    expect(sb().ranges.at(-1)[1]).toBeCloseTo(200, 0);
    await nearEnd(3);
    await run(8);
    expect(state).toMatchObject({ paused: true, track: { id: 'a' } });
  });

  test('a jump during a replacement', async () => {
    api.delays.c = 3000;
    await start('a', 'b', 'd');
    await run(10);
    await controller.playNext(track('c'));
    await run(0.5);
    await controller.next();
    await run(6);
    expect(playing()).toBe('c');
    expect(controller.upcoming().next[0].id).toBe('b');
    await run(10);
    await nearEnd(3);
    await run(8);
    expect(starts()).toEqual(['a', 'c', 'b']);
  });
});

describe('seeking', () => {
  test('inside the loaded part it is immediate', async () => {
    await start('a');
    await run(3);
    const calls = api.calls.length;
    await controller.seek(60_000);
    expect(state.positionMs).toBe(60_000);
    expect(api.calls).toHaveLength(calls);
    expect(api.of('seek')).toMatchObject([{ to: 60, loaded: true }]);
  });

  test.each(['long', 'hour'])('%s: far outside, from the fragment that holds the second, and back', async (id) => {
    await start(id);
    const file = api.file(id);
    await controller.seek(720_000);
    expect(state.positionMs).toBe(720_000);
    await run(2);
    expect(api.calls).toContain(`piece ${id} ${file.frags[72].byte}`);
    expect(state.positionMs).toBeGreaterThan(720_500);
    expect(loaded()).toBe(true);
    await controller.seek(65_000);
    await run(2);
    expect(api.calls).toContain(`piece ${id} ${file.frags[6].byte}`);
    expect(state.positionMs).toBeGreaterThan(65_500);
    expect(state.positionMs).toBeLessThan(68_000);
    expect(loaded()).toBe(true);
  });

  test('two quick seeks: the second wins', async () => {
    await start('long', 'b');
    await controller.seek(700_000);
    await controller.seek(500_000);
    await run(3);
    expect(state.positionMs).toBeGreaterThan(500_500);
    expect(state.positionMs).toBeLessThan(505_000);
    expect(loaded()).toBe(true);
    expect(sb().ranges.at(-1)[0]).toBeCloseTo(500, 0);
  });

  test('while paused', async () => {
    await start('long');
    await controller.pause();
    await controller.seek(600_000);
    await run(3);
    expect(state).toMatchObject({ paused: true, positionMs: 600_000 });
    expect(loaded()).toBe(true);
  });

  test('past the end goes to 1 s before it', async () => {
    await start('a', 'b');
    await controller.pause();
    await controller.seek(999_000);
    await run(2);
    expect(state.positionMs).toBe(199_000);
  });

  test('a prepared song is dropped and prepared again', async () => {
    await start('long', 'b');
    await run(2);
    await controller.seek(700_000);
    await run(10);
    expect(sb().ranges.at(-1)[1]).toBeCloseTo(1000, 0); // song + the next one
    await controller.seek(20_000);
    await run(3);
    expect(sb().ranges.at(-1)[1]).toBeLessThan(600); // b is gone again
    expect(state.positionMs).toBeGreaterThan(20_500);
  });

  test('without an index it loads from the start', async () => {
    const original = api.file('long');
    api.piece.mockImplementationOnce(async () => {
      const data = original.bytes(0, 1 << 20);
      new DataView(data).setUint16(30, 0);
      return { data, total: original.total };
    });
    await start('long');
    await controller.seek(700_000);
    audio.speed = 5;
    await run(5);
    expect(api.calls).toContain('piece long 0');
    expect(state.positionMs).toBeGreaterThan(700_000);
  });

  test('a song of an hour plays through within the buffer limits', async () => {
    await start('hour', 'b');
    audio.speed = 40;
    let most = 0;
    for (let i = 0; i < 100 && playing() === 'hour'; i++) {
      await run(1);
      most = Math.max(most, sb().ranges.reduce((sum, [x, y]) => sum + y - x, 0));
    }
    expect(playing()).toBe('b');
    expect(most).toBeLessThan(620);
    expect(api.of('song_buffered')[0]).toMatchObject({ bytes: api.file('hour').total });
  });
});

describe('when YouTube or the helper fails', () => {
  test('a song that cannot be fetched is skipped, with a message until the next starts', async () => {
    api.broken.add('b');
    await start('a', 'b', 'c');
    expect(state.error).toBe('Skipped "B": YouTube did not deliver it.');
    await run(5);
    await nearEnd(2);
    await run(4);
    expect(playing()).toBe('c');
    expect(state.error).toBeNull();
  });

  test('after 3 failures it stops asking, and tries again from the first every 30 s', async () => {
    for (const id of ['b', 'c', 'd']) api.broken.add(id);
    await start('a', 'b', 'c', 'd', 'e');
    await run(2);
    expect(state.error).toBe(NOT_ANSWERING);
    expect(api.of('failed_stop')).toHaveLength(1);
    expect(api.calls).not.toContain('prepare e');
    const calls = api.calls.length;
    await run(20);
    expect(api.calls).toHaveLength(calls);
    api.broken.clear();
    await run(12);
    expect(state.error).toBeNull();
    expect(playing()).toBe('a');
    expect(controller.upcoming().next[0].id).toBe('b');
    expect(api.of('next_ready')).toHaveLength(1);
  });

  test('Play tries at once, and music that ran out resumes by itself', async () => {
    for (const id of ['b', 'c', 'd']) api.broken.add(id);
    await start('short', 'b', 'c', 'd');
    await run(25);
    expect(state).toMatchObject({ paused: false, track: { id: 'short' }, error: NOT_ANSWERING });
    api.broken.clear();
    await controller.play();
    await run(3);
    expect(state).toMatchObject({ paused: false, track: { id: 'b' }, error: null });
  });

  test('Next tries at once when the wanted song is on hold', async () => {
    for (const id of ['a', 'b', 'c']) api.broken.add(id);
    await start('a', 'b', 'c');
    expect(state.error).toBe(NOT_ANSWERING);
    api.broken.clear();
    await controller.next();
    await run(2);
    expect(playing()).toBe('a');
  });

  test('a helper that goes away and comes back', async () => {
    await start('a');
    await run(5);
    api.down = true;
    await controller.enqueue(track('b'));
    await run(1);
    expect(state.error).toBe(DOWN);
    const calls = api.calls.length;
    await run(11);
    expect(api.calls.length - calls).toBe(2); // every 5 s
    expect(state.paused).toBe(false);
    expect(api.of('skipped')).toEqual([]);
    api.down = false;
    await run(6);
    expect(state.error).toBeNull();
    expect(api.of('next_ready')).toHaveLength(1);
    expect(api.of('helper_down')).toHaveLength(1);
  });

  test('helper away during a long song: it is not cut, and loading goes on', async () => {
    await start('long');
    api.down = true;
    audio.speed = 5;
    await run(40);
    expect(state.error).toBe(DOWN);
    api.down = false;
    await run(20);
    expect(state.error).toBeNull();
    expect(api.of('song_cut')).toEqual([]);
    expect(api.of('piece_failed')).toEqual([]);
  });

  test('a later piece that keeps failing cuts the song after 5 tries', async () => {
    api.brokenAfter.set('a', 1);
    await start('a', 'b');
    await run(20);
    expect(api.of('piece_failed')).toHaveLength(5);
    expect(api.of('song_cut')).toHaveLength(1);
    await run(70);
    expect(playing()).toBe('b');
  });

  test('after an audio error the stream is built again, from the next song', async () => {
    await start('a', 'b', 'c');
    await run(5);
    audio.fail();
    await run(3);
    expect(FakeMediaSource.all).toHaveLength(2);
    expect(state).toMatchObject({ paused: false, track: { id: 'b' } });
    expect(api.of('rebuilt')).toHaveLength(1);
  });

  test('a full buffer: room is made and the piece kept', async () => {
    await start('long');
    audio.speed = 5;
    await run(10);
    sb().quota = 2;
    await run(100);
    expect(api.of('quota')).toHaveLength(1);
    expect(api.of('append_failed')).toEqual([]);
    expect(loaded()).toBe(true);
  });
});

describe('media keys and the log', () => {
  test('keys and title only while there is a song; release gives them up', async () => {
    expect(handlers).toEqual({});
    await start('a', 'b');
    expect(mediaSession.metadata).toMatchObject({ title: 'A', artist: 'x' });
    handlers.pause();
    await run(0.1);
    expect(state.paused).toBe(true);
    controller.release();
    expect(mediaSession.metadata).toBeNull();
    expect(handlers.play).toBeNull();
    await controller.play();
    expect(mediaSession.metadata).toMatchObject({ title: 'A' });
    handlers.nexttrack();
    await run(2);
    expect(mediaSession.metadata).toMatchObject({ title: 'B' });
  });

  test('beats once a minute, and nothing else repeats while all is well', async () => {
    await start('long');
    const before = api.events.length;
    await run(180);
    const lines = api.events.slice(before).map((e) => e.event);
    expect(lines.filter((e) => e === 'beat')).toHaveLength(3);
    expect(lines.length).toBeLessThan(8);
  });
});
