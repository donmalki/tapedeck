// Plays YouTube songs, with the same functions and state as Spotify's controller.
import { FAILED_RETRY_MS, HELPER_RETRY_MS, REPLACE_LEAD, SONG_FAILS, loadingPercent, songAt } from './feeder.js';
import { createMonitor } from './monitor.js';
import { createQueue } from './queue.js';
import { createSound } from './sound.js';
import { createStream } from './stream.js';

const TICK_MS = 500;
const WATCH_MS = 20;
const LOADING_AFTER_MS = 500; // a prepared song is there before this
const HELPER_DOWN = 'The YouTube helper is not running.';
const NOT_ANSWERING = 'YouTube is not answering. Trying again soon.';
const BLOCKED = 'The browser blocked playback. Press play again.';
const skippedMessage = (track) => `Skipped "${track.title}": YouTube did not deliver it.`;
const seconds = (ms) => +(ms / 1000).toFixed(3);
const r1 = (x) => +x.toFixed(1);

export function createYouTubeController({ api, audio, MediaSource, volume = 1, mediaSession }) {
  const queue = createQueue();
  const subscribers = new Set();
  // The song that is heard, as it is in the stream.
  let current = null;
  // A change to a song asked for, while the current one goes on: {entry, how, t0, since, wantPlay, request, song, cut}.
  let jump = null;
  // The request for the song that is to follow the current one.
  let pending = null;
  // The queue has been played to its end.
  let finished = false;
  let failures = [];
  let stall = 0; // no song is asked for before this time
  let downSince = null;
  let downRetryAt = 0;
  let probing = false;
  let released = false;
  let notice = null; // a skipped song, or YouTube not answering
  let blocked = null;
  let state = null;

  const stream = createStream({
    audio, MediaSource, api, log, wake, answered, unreachable });
  const monitor = createMonitor({ audio, log, songs: () => stream.songs });

  function log(event, data) {
    api.log(event, { hidden: monitor.hidden(), ...data });
  }

  const currentIndex = () => stream.songs.indexOf(current);
  const nextSong = () => (currentIndex() < 0 ? null : stream.songs[currentIndex() + 1] ?? null);
  // Where the listener is, also while a seek waits for the buffer.
  const position = () => current.seekTo ?? audio.currentTime;

  // --- state ---

  function trackOf(song) {
    const durationMs = song.duration ? Math.round(song.duration * 1000) : song.entry.track.durationMs;
    if (song.track?.durationMs !== durationMs) song.track = { ...song.entry.track, durationMs };
    return song.track;
  }

  // How long the song asked for has been on its way, or null while there is nothing to show.
  function loadingMs() {
    if (!jump || downSince !== null || Date.now() < stall) return null;
    const ms = Date.now() - jump.since;
    return ms < LOADING_AFTER_MS ? null : ms;
  }

  function publish() {
    const waited = loadingMs();
    const track = current ? trackOf(current) : null;
    let positionMs = 0;
    if (current && currentIndex() >= 0) {
      positionMs = Math.max(0, Math.round((position() - current.start) * 1000));
      if (track.durationMs) positionMs = Math.min(positionMs, track.durationMs);
    }
    const next = {
      active: current !== null,
      paused: current === null || finished || audio.paused,
      track, positionMs, shuffle: false, repeat: 'off', volume,
      error: downSince !== null ? HELPER_DOWN : blocked ?? notice,
      loading: waited === null ? null : loadingPercent(waited),
      coming: waited === null ? null : jump.entry.track,
    };
    if (state && Object.keys(next).every((key) => next[key] === state[key])) return;
    state = next;
    for (const subscriber of subscribers) subscriber(state);
  }

  // --- the helper ---

  function unreachable() {
    downSince ??= Date.now();
    downRetryAt = Date.now() + HELPER_RETRY_MS;
  }

  function answered() {
    if (downSince === null) return;
    log('helper_down', { seconds: seconds(Date.now() - downSince) });
    downSince = null;
    downRetryAt = 0;
  }

  // While the helper is out of reach and nothing needs loading, it is still asked for.
  function probe() {
    if (downSince === null || probing || pending || jump || !current || Date.now() < downRetryAt) return;
    probing = true;
    api.prepare(current.entry.track.id).then(answered, (error) => (error.down ? unreachable() : answered()))
      .finally(() => { probing = false; publish(); });
  }

  // Gets the length and first piece of a song.
  function request(entry) {
    const control = new AbortController();
    const asked = { entry, result: null, abort: () => control.abort() };
    const { id, title } = entry.track;
    const t0 = Date.now();
    (async () => {
      try {
        const { seconds: length } = await api.prepare(id, control.signal);
        answered();
        publish();
        const piece = await api.piece(id, 0, control.signal);
        if (control.signal.aborted) return;
        asked.result = { seconds: length, ...piece };
        answered();
        failures = [];
        if (notice === NOT_ANSWERING) notice = null;
        log('prepared', { title, seconds: seconds(Date.now() - t0) });
      } catch (error) {
        if (control.signal.aborted) return;
        failed(asked, error);
      }
      wake();
    })();
    return asked;
  }

  function failed(asked, error) {
    const { entry } = asked;
    if (pending === asked) pending = null;
    if (jump?.request === asked) jump.request = null;
    if (error.down) return unreachable();
    answered();
    entry.failed = true;
    notice = skippedMessage(entry.track);
    log('skipped', { id: entry.track.id, title: entry.track.title, error: error.message });
    failures.push(entry);
    if (failures.length >= SONG_FAILS) {
      for (const one of failures) one.failed = false;
      log('failed_stop', { songs: failures.length });
      if (jump) jump.entry = failures[0];
      failures = [];
      stall = Date.now() + FAILED_RETRY_MS;
      notice = NOT_ANSWERING;
    } else if (jump?.entry === entry) {
      // The song after it (before it, going back) is the one to get.
      const onward = jump.how === 'prev' ? queue.before(entry) : queue.after(entry);
      if (onward) jump.entry = onward;
      else {
        log('no_next_song', { how: jump.how });
        jump = null;
      }
    }
  }

  const mayAsk = () => Date.now() >= stall && (downSince === null || Date.now() >= downRetryAt);

  // --- changing songs ---

  function cancelRequests() {
    pending?.abort();
    jump?.request?.abort();
    pending = jump = null;
  }

  function jumpTo(entry, how) {
    let reuse = null;
    if (pending?.entry === entry) reuse = pending;
    else pending?.abort();
    pending = null;
    jump?.request?.abort();
    stall = 0;
    downRetryAt = 0;
    failures = [];
    entry.failed = false;
    const next = nextSong();
    jump = { entry, how, t0: Date.now(), since: Date.now(), wantPlay: true, request: reuse, song: next?.entry === entry ? next : null, cut: false };
    jump.prepared = Boolean(jump.song && jump.song.got > 0);
    if (how === 'skip') log('skip', { n: current?.n, position: current ? r1(audio.currentTime - current.start) : 0, prepared: jump.prepared });
  }

  // Brings the song asked for into the stream, then moves to it.
  function advanceJump() {
    // A seek in the current song takes away what was behind it.
    if (jump.song && !stream.songs.includes(jump.song)) Object.assign(jump, { song: null, cut: false });
    if (!jump.song) {
      if (!jump.request) {
        if (mayAsk()) Object.assign(jump, { request: request(jump.entry), since: Date.now() });
        return;
      }
      if (!jump.request.result || !stream.ready) return;
      if (stream.songs.length && !jump.cut) {
        // Only now that the new song is here: what follows the current moment goes.
        const i = Math.max(0, songAt(stream.songs, audio.currentTime));
        const from = Math.min(audio.currentTime + 0.5, stream.bufferedEnd ?? audio.currentTime);
        jump.cut = true;
        jump.from = from;
        stream.cut(i + 1, from);
        stream.step(true);
      }
      if (!stream.idle) return;
      stream.trimLast();
      jump.song = stream.add(jump.entry, jump.request.result, jump.from);
      return;
    }
    if (jump.song.got > 0) arrive();
  }

  function arrive() {
    const { song, how, t0, wantPlay, prepared } = jump;
    const left = audio.currentTime;
    const before = current;
    monitor.flush();
    monitor.reset();
    jump = null;
    finished = false;
    audio.currentTime = song.start;
    if (wantPlay) startAudio();
    if (before && !before.over) songEnd(before, Math.min(left, before.end ?? left));
    becomeCurrent(song);
    const heard = () => {
      const wait = seconds(Date.now() - t0);
      if (how === 'skip') log('skip_done', { n: song.n, seconds: wait, prepared });
      if (how === 'rebuild') log('rebuilt', { n: song.n, seconds: wait });
      songStart(song, how, wait);
    };
    if (!wantPlay) return heard();
    const watch = setInterval(() => {
      if (current !== song) return clearInterval(watch);
      if (!audio.paused && (audio.seeking || audio.currentTime <= song.start + 0.02)) return;
      clearInterval(watch);
      heard();
    }, WATCH_MS);
  }

  function songEnd(song, at) {
    song.over = true;
    log('song_end', { n: song.n, title: song.entry.track.title, position: r1(at - song.start), expected: song.duration });
  }

  function songStart(song, how, wait) {
    log('song_start', {
      n: song.n, id: song.entry.track.id, title: song.entry.track.title, how, wait,
      position: r1(audio.currentTime - song.start), expected: song.duration,
    });
  }

  function becomeCurrent(song) {
    current = song;
    if (notice && notice !== NOT_ANSWERING) notice = null;
    showSong();
  }

  // The stream ran into the next song by itself.
  function followStream() {
    if (!current || finished || currentIndex() < 0) return;
    const song = stream.songs[songAt(stream.songs, audio.currentTime)];
    if (!song || song.n <= current.n || song === jump?.song || current.seekTo !== null) return;
    const before = current;
    // Another song was expected: this one moves up, so none is lost or played twice.
    queue.moveAfter(song.entry, before.entry);
    if (!before.over) songEnd(before, song.start);
    becomeCurrent(song);
    songStart(song, 'auto');
  }

  // Keeps the song after the current one the right one.
  function prepareNext() {
    if (!current || finished || currentIndex() < 0) return;
    const wanted = queue.after(current.entry);
    if (pending && pending.entry !== wanted) {
      pending.abort();
      pending = null;
    }
    const next = nextSong();
    if (next) {
      // With little time left, the prepared one plays and the new one follows it.
      if (next.entry === wanted || next.start - audio.currentTime < REPLACE_LEAD || !stream.idle) return;
      if (wanted && !pending?.result) {
        if (!pending && mayAsk()) pending = request(wanted);
        return;
      }
      log('replaced', { n: next.n, title: next.entry.track.title, by: wanted?.track.title ?? null });
      stream.cut(currentIndex() + 1, next.start);
    } else if (wanted && current.end !== null) {
      if (!pending) {
        if (mayAsk()) pending = request(wanted);
      } else if (pending.result && stream.idle) {
        const song = stream.add(wanted, pending.result, audio.currentTime);
        pending = null;
        log('next_ready', { n: song.n, left: r1(song.start - audio.currentTime) });
      }
    }
  }

  // The one place where everything moves on: events and the clock lead here.
  function wake() {
    monitor.wake({ running: current?.seekTo === null, current, bufferedSeconds: stream.bufferedSeconds });
    followStream();
    if (jump) advanceJump();
    else prepareNext();
    probe();
    const hasNext = Boolean(jump || pending || (current && queue.after(current.entry)));
    if (stream.step(hasNext) === 'broken') rebuild();
    publish();
  }

  function rebuild() {
    const from = current;
    log('audio_error', { n: from?.n, position: r1(audio.currentTime), error: audio.error?.message });
    const target = jump?.entry ?? (from ? queue.after(from.entry) : queue.first());
    cancelRequests();
    if (from && !from.over) songEnd(from, audio.currentTime);
    monitor.reset();
    stream.open();
    if (target) jumpTo(target, 'rebuild');
    else {
      finished = from !== null;
      log('no_next_song', { how: 'rebuild' });
    }
    publish();
  }

  function onEnded() {
    if (!current || jump || finished) return;
    // Added at the last moment, after the stream was closed.
    const late = queue.after(current.entry);
    if (late) {
      jumpTo(late, 'skip');
      return wake();
    }
    monitor.flush();
    monitor.reset();
    finished = true;
    if (!current.over) songEnd(current, audio.currentTime);
    log('queue_end', {});
    publish();
  }

  // --- commands ---

  function startAudio() {
    Promise.resolve(audio.play()).then(() => {
      if (!blocked) return;
      blocked = null;
      publish();
    }, (error) => {
      // A pause or a new song interrupting it is no failure.
      if (error?.name === 'AbortError') return;
      log('play_failed', { error: error?.message });
      blocked = BLOCKED;
      publish();
    });
  }

  function seekTo(ms) {
    if (!current || currentIndex() < 0) return false;
    let target = ms / 1000;
    if (current.duration) target = Math.min(target, current.duration - 1);
    target = Math.max(target, 0);
    const from = position() - current.start;
    monitor.flush();
    monitor.reset();
    finished = false;
    current.over = false;
    // The song goes back to its full length, so a change under way has to cut it again.
    if (jump) jump.cut = false;
    const loaded = stream.has(current, current.start + target);
    if (loaded) audio.currentTime = current.start + target;
    else stream.reload(current, target);
    log('seek', { n: current.n, from: r1(from), to: r1(target), loaded });
    return true;
  }

  function play() {
    released = false;
    if (current) showSong();
    stall = 0;
    downRetryAt = 0;
    if (jump) {
      jump.wantPlay = true;
      if (current && !finished) startAudio();
    } else if (finished) {
      const added = queue.after(current.entry);
      if (added) jumpTo(added, 'skip');
      else if (currentIndex() < 0) jumpTo(current.entry, 'change');
      else {
        seekTo(0);
        startAudio();
      }
    } else if (current) startAudio();
    else if (queue.first()) jumpTo(queue.first(), 'first');
    else return false;
    return true;
  }

  function pause() {
    if (!current && !jump) return false;
    if (jump) jump.wantPlay = false;
    if (current) audio.pause();
    return true;
  }

  function next() {
    // A song that is being waited for is tried again at once.
    if (jump && (stall > Date.now() || downSince !== null)) {
      stall = 0;
      downRetryAt = 0;
      return true;
    }
    const base = jump?.entry ?? current?.entry;
    const target = base && queue.after(base);
    if (!target) return false;
    jumpTo(target, 'skip');
    return true;
  }

  function prev() {
    const base = jump?.entry ?? current?.entry;
    if (!base) return false;
    const before = queue.before(base);
    if (!jump && (!before || position() - current.start > 3)) return seekTo(0);
    if (!before) return false;
    jumpTo(before, 'prev');
    return true;
  }

  // Commands never throw; they resolve to whether they worked.
  const command = (fn) => async (...args) => {
    try {
      const worked = fn(...args);
      wake();
      return worked;
    } catch (error) {
      log('command_failed', { error: String(error) });
      return false;
    }
  };

  const commands = {
    play: command(play),
    pause: command(pause),
    toggle: command(() => (state.active && !state.paused ? pause() : play())),
    stop: command(() => {
      if (!pause()) return false;
      if (current) seekTo(0);
      return true;
    }),
    next: command(next),
    prev: command(prev),
    seek: command((ms) => Number.isFinite(ms) && seekTo(ms)),
    setVolume: command((level) => {
      volume = Math.min(Math.max(level, 0), 1);
      audio.volume = volume;
      return true;
    }),
    playTracks: command(({ tracks, index = 0 } = {}) => {
      if (!tracks?.[index]) return false;
      released = false;
      cancelRequests();
      const entries = queue.replace(tracks);
      log('queue', { songs: entries.length, id: tracks[index].id });
      jumpTo(entries[index], current ? 'change' : 'first');
      return true;
    }),
    enqueue: command((track) => {
      queue.add(track);
      return true;
    }),
    playNext: command((track) => {
      queue.insertAfter(jump?.entry ?? current?.entry, track);
      log('play_next', { id: track.id, title: track.title });
      return true;
    }),
  };

  // --- media keys ---

  const KEYS = { play: commands.play, pause: commands.pause, previoustrack: commands.prev, nexttrack: commands.next };

  function showSong() {
    if (!mediaSession || released) return;
    const { title, artist, imageUrl } = current.entry.track;
    const data = { title, artist, artwork: imageUrl ? [{ src: imageUrl }] : [] };
    mediaSession.metadata = typeof MediaMetadata === 'function' ? new MediaMetadata(data) : data;
    for (const [key, handler] of Object.entries(KEYS)) mediaSession.setActionHandler(key, () => { handler(); });
  }

  function release() {
    released = true;
    if (!mediaSession) return;
    mediaSession.metadata = null;
    for (const key of Object.keys(KEYS)) mediaSession.setActionHandler(key, null);
  }

  // --- start ---

  queue.onChange(() => log('queue_changed', { songs: queue.entries.length }));
  audio.volume = volume;
  audio.addEventListener('timeupdate', wake);
  audio.addEventListener('seeking', () => monitor.reset());
  audio.addEventListener('ratechange', () => monitor.reset());
  audio.addEventListener('play', () => {
    if (released && current) {
      released = false;
      showSong();
    }
    publish();
  });
  audio.addEventListener('pause', () => {
    publish();
    if (audio.ended || audio.error || !current || currentIndex() < 0) return;
    monitor.flush();
    monitor.reset();
    log('paused', { n: current.n, position: r1(audio.currentTime - current.start) });
  });
  audio.addEventListener('ended', onEnded);
  audio.addEventListener('error', () => { if (audio.error) rebuild(); });
  setInterval(wake, TICK_MS);
  stream.open();
  log('open', {});
  publish();

  return {
    subscribe(subscriber) {
      subscribers.add(subscriber);
      subscriber(state);
      return () => subscribers.delete(subscriber);
    },
    ...commands,
    sound: createSound(audio),
    // What plays, or null, and everything that follows it.
    upcoming() {
      const { entries } = queue;
      const at = entries.indexOf(current?.entry);
      const from = at >= 0 ? at + 1 : Math.max(0, entries.indexOf(jump?.entry));
      return {
        current: current?.entry.track ?? null,
        next: entries.slice(from).filter((entry) => !entry.failed).map((entry) => entry.track),
      };
    },
    onQueued: (fn) => queue.onChange(fn),
    release,
  };
}
