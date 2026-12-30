import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createController } from '../src/player/controller.js';

function fakePlayer() {
  const listeners = {};
  const command = () => vi.fn().mockResolvedValue();
  return {
    addListener: (event, fn) => (listeners[event] ??= []).push(fn),
    emit: (event, data) => listeners[event]?.forEach((fn) => fn(data)),
    activateElement: command(),
    getCurrentState: vi.fn().mockResolvedValue(null),
    resume: command(),
    pause: command(),
    nextTrack: command(),
    previousTrack: command(),
    seek: command(),
    setVolume: command(),
  };
}

const sdkState = (changes) => ({
  paused: false,
  position: 1000,
  shuffle: false,
  repeat_mode: 0,
  track_window: {
    current_track: { uri: 'spotify:track:a', name: 'A', artists: [{ name: 'X' }, { name: 'Y' }], duration_ms: 3000 },
  },
  ...changes,
});

let player, api, controller, last;

const emit = (changes) => player.emit('player_state_changed', sdkState(changes));

beforeEach(() => {
  vi.useFakeTimers();
  player = fakePlayer();
  api = Object.fromEntries(['play', 'transfer', 'queue', 'setShuffle', 'setRepeat']
    .map((name) => [name, vi.fn().mockResolvedValue()]));
  controller = createController({ player, api, deviceId: 'dev1' });
  controller.subscribe((state) => { last = state; });
});

afterEach(() => vi.useRealTimers());

describe('state', () => {
  test('a subscriber gets the idle state at once', () => {
    expect(last).toEqual({
      active: false, paused: true, track: null, positionMs: 0,
      shuffle: false, repeat: 'off', volume: 1, error: null,
    });
  });

  test('SDK state becomes player state', () => {
    emit({ paused: true, shuffle: true });
    expect(last).toMatchObject({
      active: true, paused: true, positionMs: 1000, shuffle: true,
      track: { uri: 'spotify:track:a', title: 'A', artist: 'X, Y', durationMs: 3000 },
    });
  });

  test.each([[0, 'off'], [1, 'context'], [2, 'track']])('repeat_mode %i is %s', (mode, repeat) => {
    emit({ repeat_mode: mode });
    expect(last.repeat).toBe(repeat);
  });

  test('null SDK state goes idle', () => {
    emit();
    player.emit('player_state_changed', null);
    expect(last).toMatchObject({ active: false, paused: true, track: null, positionMs: 0 });
    vi.advanceTimersByTime(2000);
    expect(last.positionMs).toBe(0);
  });

  test('position advances every 500 ms while playing, up to the duration', () => {
    emit();
    vi.advanceTimersByTime(499);
    expect(last.positionMs).toBe(1000);
    vi.advanceTimersByTime(1);
    expect(last.positionMs).toBe(1500);
    vi.advanceTimersByTime(10_000);
    expect(last.positionMs).toBe(3000);
    expect(vi.getTimerCount()).toBe(0);
  });

  // Background tabs run intervals late; the position follows the clock, not the tick count.
  test('a late tick catches up with the elapsed time', () => {
    emit({ position: 0 });
    vi.setSystemTime(Date.now() + 1500);
    vi.advanceTimersByTime(500);
    expect(last.positionMs).toBe(2000);
  });

  test('position stands still while paused', () => {
    emit();
    emit({ paused: true });
    vi.advanceTimersByTime(2000);
    expect(last.positionMs).toBe(1000);
  });

  test('unsubscribe stops the updates', () => {
    const fn = vi.fn();
    controller.subscribe(fn)();
    emit();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('SDK errors', () => {
  test('account_error reports that Premium is required', () => {
    player.emit('account_error', {});
    expect(last.error).toBe('Spotify Premium is required to play here.');
  });

  test.each(['initialization_error', 'authentication_error', 'playback_error', 'autoplay_failed'])('%s is reported', (event) => {
    player.emit(event, { message: 'x' });
    expect(last.error).toEqual(expect.any(String));
  });

  // The SDK reports these once, so nothing may erase them.
  test.each(['account_error', 'initialization_error'])('%s survives later commands and errors', async (event) => {
    player.emit(event, {});
    const message = last.error;
    await controller.setVolume(0.5);
    await controller.play();
    player.emit('playback_error', {});
    expect(message).toEqual(expect.any(String));
    expect(last.error).toBe(message);
    expect(api.transfer).not.toHaveBeenCalled();
  });

  test('a command already under way does not replace a fatal error', async () => {
    api.setShuffle.mockImplementation(async () => {
      player.emit('account_error', {});
      throw new Error('late failure');
    });
    await controller.toggleShuffle();
    expect(last.error).toBe('Spotify Premium is required to play here.');
  });
});

describe('a dropout', () => {
  test('stops the clock', () => {
    emit();
    player.emit('not_ready', { device_id: 'dev1' });
    expect(last).toMatchObject({ paused: true, positionMs: 1000 });
    vi.advanceTimersByTime(2000);
    expect(last.positionMs).toBe(1000);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('playing, offline, back as a new device: Play moves the playback there', async () => {
    emit();
    player.emit('not_ready', { device_id: 'dev1' });
    player.emit('ready', { device_id: 'dev2' });
    const done = controller.toggle();
    expect(player.activateElement).toHaveBeenCalled();
    await done;
    expect(api.transfer.mock.calls).toEqual([['dev2']]);
    expect(player.resume).not.toHaveBeenCalled();
  });
});

describe('passing errors', () => {
  test.each(['playback_error', 'autoplay_failed'])('%s is cleared once playback goes on', (event) => {
    player.emit(event, {});
    emit({ paused: true });
    expect(last.error).toEqual(expect.any(String));
    emit();
    expect(last.error).toBeNull();
  });

  test.each(['account_error', 'initialization_error', 'authentication_error'])('%s stays while music plays', (event) => {
    player.emit(event, {});
    const message = last.error;
    emit();
    expect(message).toEqual(expect.any(String));
    expect(last.error).toBe(message);
  });

  test('a failed command stays reported while music plays', async () => {
    api.queue.mockRejectedValue(new Error('nope'));
    await controller.enqueue('u');
    emit();
    expect(last.error).toBe('nope');
  });
});

test('starts at the volume it is given', () => {
  controller = createController({ player, api, volume: 0.3 });
  controller.subscribe((state) => { last = state; });
  expect(last.volume).toBe(0.3);
});

describe('before the device is ready', () => {
  beforeEach(() => {
    player = fakePlayer();
    controller = createController({ player, api });
    controller.subscribe((state) => { last = state; });
  });

  test.each([
    ['play', () => controller.play(), 'transfer'],
    ['toggle', () => controller.toggle(), 'transfer'],
    ['playTracks', () => controller.playTracks({ uris: ['u'] }), 'play'],
    ['enqueue', () => controller.enqueue('u'), 'queue'],
    ['toggleShuffle', () => controller.toggleShuffle(), 'setShuffle'],
    ['cycleRepeat', () => controller.cycleRepeat(), 'setRepeat'],
  ])('%s makes no API call and says why', async (name, command, call) => {
    await command();
    expect(api[call]).not.toHaveBeenCalled();
    expect(last.error).toBe('The player is not ready yet.');
  });

  test('commands work once ready brings the device id', async () => {
    await controller.play();
    player.emit('ready', { device_id: 'dev2' });
    await controller.play();
    expect(api.transfer.mock.calls).toEqual([['dev2']]);
    expect(last.error).toBeNull();
  });
});

describe('commands', () => {
  test('play while idle transfers playback here', async () => {
    await controller.play();
    expect(api.transfer).toHaveBeenCalledWith('dev1');
    expect(player.resume).not.toHaveBeenCalled();
  });

  test('play resumes the SDK player while it holds the playback', async () => {
    emit({ paused: true });
    player.getCurrentState.mockResolvedValue(sdkState({ paused: true }));
    await controller.play();
    expect(player.resume).toHaveBeenCalled();
    expect(api.transfer).not.toHaveBeenCalled();
  });

  // Browsers only allow audio if this happens inside the click, before any await.
  test.each([
    ['play', () => controller.play()],
    ['toggle', () => controller.toggle()],
    ['playTracks', () => controller.playTracks({ uris: ['u'] })],
  ])('%s unlocks audio synchronously', async (name, command) => {
    const done = command();
    expect(player.activateElement).toHaveBeenCalled();
    await done;
  });

  test('toggle pauses when playing and resumes when paused', async () => {
    emit();
    await controller.toggle();
    expect(player.pause).toHaveBeenCalled();
    emit({ paused: true });
    player.getCurrentState.mockResolvedValue(sdkState({ paused: true }));
    await controller.toggle();
    expect(player.resume).toHaveBeenCalled();
  });

  test('pause, next and prev go to the SDK player', async () => {
    await controller.pause();
    await controller.next();
    await controller.prev();
    expect(player.pause).toHaveBeenCalled();
    expect(player.nextTrack).toHaveBeenCalled();
    expect(player.previousTrack).toHaveBeenCalled();
  });

  test('stop pauses and rewinds to 0', async () => {
    emit();
    await controller.stop();
    expect(player.pause).toHaveBeenCalled();
    expect(player.seek).toHaveBeenCalledWith(0);
    expect(last).toMatchObject({ paused: true, positionMs: 0 });
  });

  test('seek moves the position at once', async () => {
    emit({ paused: true });
    await controller.seek(2000);
    expect(player.seek).toHaveBeenCalledWith(2000);
    expect(last.positionMs).toBe(2000);
  });

  test.each([[0.4, 0.4], [2, 1], [-1, 0]])('setVolume(%d) sets %d', async (asked, set) => {
    await controller.setVolume(asked);
    expect(player.setVolume).toHaveBeenCalledWith(set);
    expect(last.volume).toBe(set);
  });

  test('toggleShuffle flips shuffle', async () => {
    await controller.toggleShuffle();
    expect(api.setShuffle).toHaveBeenCalledWith('dev1', true);
    expect(last.shuffle).toBe(true);
  });

  test('cycleRepeat goes off, context, track, off', async () => {
    for (const mode of ['context', 'track', 'off']) {
      await controller.cycleRepeat();
      expect(api.setRepeat).toHaveBeenLastCalledWith('dev1', mode);
      expect(last.repeat).toBe(mode);
    }
  });

  test('playTracks and enqueue use this device', async () => {
    await controller.playTracks({ uris: ['u'] });
    await controller.enqueue('u2');
    expect(api.play).toHaveBeenCalledWith('dev1', { uris: ['u'] });
    expect(api.queue).toHaveBeenCalledWith('dev1', 'u2');
  });

  test('a device id from a later ready event replaces the initial one', async () => {
    player.emit('ready', { device_id: 'dev2' });
    await controller.play();
    expect(api.transfer).toHaveBeenCalledWith('dev2');
  });

  test('a failed command sets the error without throwing, and the next command clears it', async () => {
    api.setShuffle.mockRejectedValueOnce(new Error('Spotify request failed (403): nope'));
    await expect(controller.toggleShuffle()).resolves.toBe(false);
    expect(last).toMatchObject({ shuffle: false, error: 'Spotify request failed (403): nope' });
    await controller.toggleShuffle();
    expect(last).toMatchObject({ shuffle: true, error: null });
  });

  test('onQueued hears of songs Spotify took, until unsubscribed', async () => {
    const heard = vi.fn();
    const stop = controller.onQueued(heard);
    await controller.enqueue('u');
    expect(heard).toHaveBeenCalledTimes(1);
    api.queue.mockRejectedValueOnce(new Error('nope'));
    await controller.enqueue('u');
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    await controller.enqueue('u');
    expect(heard).toHaveBeenCalledTimes(1);
  });

  test('enqueue tells whether Spotify took the song', async () => {
    expect(await controller.enqueue('u')).toBe(true);
    api.queue.mockRejectedValueOnce(new Error('nope'));
    expect(await controller.enqueue('u')).toBe(false);
    player.emit('account_error', {});
    expect(await controller.enqueue('u')).toBe(false);
  });

  test('a failed SDK command sets the error too', async () => {
    player.nextTrack.mockRejectedValue(new Error('no list loaded'));
    await controller.next();
    expect(last.error).toBe('no list loaded');
  });
});
