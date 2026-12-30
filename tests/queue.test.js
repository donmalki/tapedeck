import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '../src/spotify/api.js';
import { mountQueueWindow } from '../src/ui/queue-window.js';

const track = (id) => ({
  uri: `spotify:track:${id}`, title: id, artist: 'X', durationMs: 1000, url: `https://open.spotify.com/track/${id}`,
});
const queueOf = (current, ...next) => ({ current: current && track(current), next: next.map(track) });
const playing = (id, changes) => ({ track: track(id), shuffle: false, repeat: 'off', positionMs: 0, ...changes });

let body, api, controller, win, emit, queued;

const rows = () => [...body.querySelectorAll('li')];
const labels = () => rows().map((row) => row.querySelector('span').textContent.replace('X - ', ''));
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const calls = () => api.upcoming.mock.calls.length;

beforeEach(async () => {
  vi.useFakeTimers();
  body = document.createElement('div');
  document.body.replaceChildren(body);
  api = { upcoming: vi.fn().mockResolvedValue(queueOf('A', 'B', 'C')) };
  let subscriber, listener;
  emit = (state) => subscriber?.(state);
  queued = () => listener?.();
  controller = {
    subscribe(fn) {
      subscriber = fn;
      fn({ track: null, shuffle: false, repeat: 'off' });
      return () => { subscriber = null; };
    },
    onQueued(fn) {
      listener = fn;
      return () => { listener = null; };
    },
  };
  win = mountQueueWindow(body, { api, controller });
  await wait();
});

afterEach(() => vi.useRealTimers());

describe('list', () => {
  test('lists what plays and what follows, marking the first', () => {
    expect(labels()).toEqual(['A', 'B', 'C']);
    expect(rows().map((row) => row.getAttribute('aria-current'))).toEqual(['true', null, null]);
  });

  test('is for looking: nothing to press, remove or reorder', () => {
    expect(body.querySelector('button')).toBeNull();
    expect(rows().some((row) => row.hasAttribute('tabindex'))).toBe(false);
  });

  test('every row links to Spotify', () => {
    expect(rows().map((row) => row.querySelector('a').href)).toEqual(['A', 'B', 'C'].map((id) => `https://open.spotify.com/track/${id}`));
  });

  test('an empty queue says so', async () => {
    api.upcoming.mockResolvedValue(queueOf(null));
    win.setActive(true);
    await wait();
    expect(body.textContent).toBe('Nothing in the queue.');
  });

  test('a failure shows its message', async () => {
    api.upcoming.mockRejectedValue(new ApiError(0, 'Could not reach Spotify.'));
    win.setActive(true);
    await wait();
    expect(body.textContent).toBe('Could not reach Spotify.');
  });

  test('titles are text, not markup', async () => {
    api.upcoming.mockResolvedValue({ current: track('<img src=x>'), next: [] });
    win.setActive(true);
    await wait();
    expect(body.querySelector('img')).toBeNull();
  });
});

describe('reloading', () => {
  // The Web API is a moment behind the player, so it is asked a moment later.
  test('when the track changes, not on position ticks', async () => {
    emit(playing('A'));
    await wait(1000);
    const before = calls();
    emit(playing('A', { positionMs: 500 }));
    emit(playing('A', { positionMs: 1000 }));
    await wait(1000);
    expect(calls()).toBe(before);
    emit(playing('B'));
    expect(calls()).toBe(before);
    await wait(1000);
    expect(calls()).toBe(before + 1);
  });

  test('once for several skips in a row', async () => {
    emit(playing('A'));
    emit(playing('B'));
    emit(playing('C'));
    await wait(1000);
    expect(calls()).toBe(2);
  });

  test.each([{ shuffle: true }, { repeat: 'track' }])('when the order changes: %j', async (change) => {
    emit(playing('A'));
    await wait(1000);
    emit(playing('A', change));
    await wait(1000);
    expect(calls()).toBe(3);
  });

  test('after a song is queued', async () => {
    queued();
    await wait(1000);
    expect(calls()).toBe(2);
  });

  test('keeps the old list until the new one arrives', async () => {
    api.upcoming.mockReturnValue(new Promise(() => {}));
    queued();
    await wait(1000);
    expect(labels()).toEqual(['A', 'B', 'C']);
  });

  test('a late answer does not overwrite a newer one', async () => {
    const answers = [];
    api.upcoming.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    queued();
    await wait(1000);
    queued();
    await wait(1000);
    answers[1](queueOf('new'));
    await wait();
    answers[0](queueOf('old'));
    await wait();
    expect(labels()).toEqual(['new']);
  });
});

describe('inactive', () => {
  test('makes no requests, and is fresh when active again', async () => {
    emit(playing('B'));
    win.setActive(false);
    queued();
    emit(playing('C'));
    await wait(5000);
    expect(calls()).toBe(1);
    api.upcoming.mockResolvedValue(queueOf('C'));
    win.setActive(true);
    expect(body.textContent).toBe('Loading queue…');
    await wait();
    expect(calls()).toBe(2);
    expect(labels()).toEqual(['C']);
  });

  test('after destroy nothing is asked or written', async () => {
    let answer;
    api.upcoming.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    win.setActive(true);
    win.destroy();
    answer(queueOf('late'));
    queued();
    emit(playing('B'));
    await wait(5000);
    expect(calls()).toBe(2);
    expect(labels()).toEqual([]);
  });
});

describe('starting inactive', () => {
  test('asks nothing until it is shown', async () => {
    api.upcoming.mockClear();
    const hidden = mountQueueWindow(document.createElement('div'), { api, controller, active: false });
    await wait(5000);
    expect(api.upcoming).not.toHaveBeenCalled();
    hidden.setActive(true);
    await wait();
    expect(calls()).toBe(1);
  });
});
