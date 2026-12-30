import { toTrack } from '../spotify/api.js';

const TICK_MS = 500;
// Indexed by the SDK's repeat_mode.
const REPEAT_MODES = ['off', 'context', 'track'];
const SDK_ERRORS = {
  initialization_error: 'This browser cannot run the Spotify player.',
  authentication_error: 'Spotify rejected the login (try logging out and in).',
  account_error: 'Spotify Premium is required to play here.',
  playback_error: 'Spotify could not play the track.',
  autoplay_failed: 'The browser blocked playback. Press play again.',
};
// The player cannot work after these, and the SDK reports them only once.
const FATAL_ERRORS = ['initialization_error', 'account_error'];
// These are over once music plays.
const PASSING_ERRORS = [SDK_ERRORS.playback_error, SDK_ERRORS.autoplay_failed];
const IDLE = { active: false, paused: true, track: null, positionMs: 0 };

// volume is what the player was created with.
export function createController({ player, api, deviceId, volume = 1 }) {
  let state = { ...IDLE, shuffle: false, repeat: 'off', volume, error: null };
  const subscribers = new Set();
  const queueListeners = new Set();
  let timer = null;
  let tickedAt = 0;
  // Once true, state.error keeps the fatal message and commands do nothing.
  let fatal = false;

  function update(changes) {
    state = { ...state, ...changes };
    // Any new position is measured from now.
    if ('positionMs' in changes) tickedAt = Date.now();
    syncTimer();
    for (const subscriber of subscribers) subscriber(state);
  }

  // The SDK only reports changes, so the position is advanced here in between.
  function syncTimer() {
    const running = state.track !== null && !state.paused && state.positionMs < state.track.durationMs;
    if (running && !timer) {
      timer = setInterval(tick, TICK_MS);
    } else if (!running && timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function tick() {
    update({ positionMs: Math.min(state.positionMs + Date.now() - tickedAt, state.track.durationMs) });
  }

  player.addListener('player_state_changed', (sdk) => {
    const current = sdk?.track_window?.current_track;
    // null means playback moved to another device.
    if (!current) return update(IDLE);
    const recovered = !sdk.paused && PASSING_ERRORS.includes(state.error);
    update({
      ...(recovered && { error: null }),
      active: true,
      paused: sdk.paused,
      track: toTrack(current),
      positionMs: sdk.position,
      shuffle: sdk.shuffle,
      repeat: REPEAT_MODES[sdk.repeat_mode],
    });
  });
  // Lets the controller exist before the device is ready, so that it hears
  // account_error, which replaces ready for accounts without Premium.
  player.addListener('ready', ({ device_id }) => {
    deviceId = device_id;
  });
  // Nothing more is heard from an offline player, so the position must not run on.
  player.addListener('not_ready', () => update({ paused: true }));
  for (const [event, error] of Object.entries(SDK_ERRORS)) {
    player.addListener(event, () => {
      if (fatal) return;
      fatal = FATAL_ERRORS.includes(event);
      update({ error });
    });
  }

  // Failures end up in state.error; nothing is thrown to the UI. Resolves to
  // whether the command went through.
  async function run(command) {
    if (fatal) return false;
    if (state.error) update({ error: null });
    try {
      await command();
      return true;
    } catch (error) {
      if (!fatal) update({ error: error?.message || 'The Spotify command failed.' });
      return false;
    }
  }

  // The id arrives with ready; Spotify must not be sent an empty one.
  function device() {
    if (!deviceId) throw new Error('The player is not ready yet.');
    return deviceId;
  }

  // Browsers only allow audio if this is called inside the click, before any await.
  const unlockAudio = () => player.activateElement?.();

  function play() {
    unlockAudio();
    // Only the SDK knows whether it still holds the playback: after a dropout it may not.
    return run(async () => (await player.getCurrentState() ? player.resume() : api.transfer(device())));
  }

  const pause = () => run(() => player.pause());

  return {
    subscribe(subscriber) {
      subscribers.add(subscriber);
      subscriber(state);
      return () => subscribers.delete(subscriber);
    },

    toggle: () => (state.active && !state.paused ? pause() : play()),
    play,
    pause,

    stop: () => run(async () => {
      await player.pause();
      await player.seek(0);
      update({ paused: true, positionMs: 0 });
    }),

    next: () => run(() => player.nextTrack()),
    prev: () => run(() => player.previousTrack()),

    seek: (ms) => run(async () => {
      await player.seek(ms);
      update({ positionMs: ms });
    }),

    setVolume: (level) => run(async () => {
      const volume = Math.min(Math.max(level, 0), 1);
      await player.setVolume(volume);
      update({ volume });
    }),

    toggleShuffle: () => run(async () => {
      const shuffle = !state.shuffle;
      await api.setShuffle(device(), shuffle);
      update({ shuffle });
    }),

    cycleRepeat: () => run(async () => {
      const repeat = REPEAT_MODES[(REPEAT_MODES.indexOf(state.repeat) + 1) % REPEAT_MODES.length];
      await api.setRepeat(device(), repeat);
      update({ repeat });
    }),

    playTracks(options) {
      unlockAudio();
      return run(() => api.play(device(), options));
    },

    enqueue: (uri) => run(async () => {
      await api.queue(device(), uri);
      for (const listener of queueListeners) listener();
    }),

    // Calls fn after each song Spotify takes into the queue.
    onQueued(fn) {
      queueListeners.add(fn);
      return () => queueListeners.delete(fn);
    },
  };
}
