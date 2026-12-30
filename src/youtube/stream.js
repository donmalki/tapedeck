// The one audio stream: the songs in it, and every change to its buffer, one at a time.
import { HELPER_RETRY_MS, PIECE, RETRY_MS, afterFailure, nextStep } from './feeder.js';
import { fragmentAt } from './mp4.js';

const TYPE = 'audio/mp4; codecs="mp4a.40.2"';

export function createStream({ audio, MediaSource, api, log, wake, answered, unreachable }) {
  let source = null;
  let buffer = null;
  let op = null;
  let removal = null; // everything from this time on has to go
  let songs = [];
  let count = 0;
  let endLogged = false;
  let quotaLogged = false;

  const bufferedStart = () => (buffer?.buffered.length ? buffer.buffered.start(0) : null);
  const bufferedEnd = () => (buffer?.buffered.length ? buffer.buffered.end(buffer.buffered.length - 1) : null);
  const pieceSeconds = (song) => (song.duration ? song.duration * Math.min(PIECE, song.total - song.got) / song.total : 65);
  const ready = () => buffer !== null && !buffer.updating && !audio.error;

  // Forgets whatever was on its way for a song.
  function halt(song) {
    song.generation++;
    song.fetching?.abort();
    song.fetching = null;
    song.piece = null;
    song.seekTo = null;
  }

  function open() {
    close();
    const created = source = new MediaSource();
    audio.src = URL.createObjectURL(created);
    created.addEventListener('sourceopen', () => {
      if (source !== created || buffer) return;
      buffer = created.addSourceBuffer(TYPE);
      buffer.addEventListener('error', () => {
        if (op) op.failed = true;
        log('buffer_error', { n: op?.song?.n });
      });
      buffer.addEventListener('updateend', () => { if (source === created) appended(); });
      wake();
    }, { once: true });
  }

  function close() {
    songs.forEach(halt);
    songs = [];
    source = buffer = op = removal = null;
    endLogged = false;
  }

  function appended() {
    const done = op;
    op = null;
    const song = done?.song;
    if (song && !done.failed && songs.includes(song) && song.generation === done.generation) {
      if (done.header) song.needsHeader = false;
      else {
        song.got += done.bytes;
        song.piece = null;
        song.fails = 0;
        quotaLogged = false;
        if (song.got >= song.total) {
          song.end = bufferedEnd();
          song.duration = song.end - song.start;
          log('song_buffered', { n: song.n, bytes: song.got, total: song.total, end: +song.end.toFixed(1) });
        }
      }
    }
    wake();
  }

  function append(song) {
    const header = song.needsHeader;
    const data = header ? song.header : song.piece;
    try {
      if (song.fresh) {
        // Resets the parser: what came before may have been cut in the middle.
        if (source.readyState === 'open') buffer.abort();
        buffer.timestampOffset = song.start;
        song.fresh = false;
      }
      buffer.appendBuffer(data);
      op = { song, generation: song.generation, header, bytes: data.byteLength };
      endLogged = false;
    } catch (error) {
      if (error.name !== 'QuotaExceededError') {
        log('append_failed', { n: song.n, error: String(error) });
        return 'broken';
      }
      if (!quotaLogged) {
        quotaLogged = true;
        log('quota', { n: song.n, got: song.got, buffered_s: +((bufferedEnd() ?? 0) - (bufferedStart() ?? 0)).toFixed(1) });
      }
      // Make room and keep the piece: it is tried again at the next wake-up.
      if (bufferedStart() !== null && bufferedStart() < audio.currentTime - 2) {
        buffer.remove(0, audio.currentTime - 2);
        op = {};
      }
    }
    return null;
  }

  function fetchMore(song) {
    const control = song.fetching = new AbortController();
    api.piece(song.entry.track.id, song.got, control.signal).then((piece) => {
      if (control.signal.aborted) return;
      song.fetching = null;
      song.piece = piece.data;
      answered();
      wake();
    }, (error) => {
      if (control.signal.aborted) return;
      song.fetching = null;
      if (error.down) {
        // Not the song's fault: it is never cut for this.
        song.retryAt = Date.now() + HELPER_RETRY_MS;
        unreachable();
      } else {
        answered();
        song.fails++;
        log('piece_failed', { n: song.n, at_byte: song.got, attempt: song.fails, error: error.message });
        if (afterFailure(song.fails, (bufferedEnd() ?? 0) - audio.currentTime) === 'cut') {
          song.end = bufferedEnd() ?? song.start;
          log('song_cut', { n: song.n, title: song.entry.track.title, got: song.got, total: song.total });
        } else song.retryAt = Date.now() + RETRY_MS;
      }
      wake();
    });
  }

  // Moves the position for a seek outside the loaded part.
  function moveTo(song) {
    const needed = song.start + Math.max(song.duration, song.seekTo - song.start + 1);
    if (source.readyState === 'open' && !(source.duration >= needed)) source.duration = needed;
    audio.currentTime = song.seekTo;
    song.seekTo = null;
  }

  return {
    open,
    get songs() { return songs; },
    get ready() { return ready(); },
    // Nothing is changing and nothing is waiting to be removed.
    get idle() { return ready() && !op && removal === null; },

    // A song whose first piece has arrived, placed where the audio before it ends.
    add(entry, { seconds, data, total }, fallback = 0) {
      const first = fragmentAt(data, 0);
      const at = bufferedEnd() ?? fallback;
      const song = {
        n: ++count, entry, start: at, end: null, got: 0, total, duration: seconds || entry.track.durationMs / 1000 || 0,
        header: first ? data.slice(0, first.byte) : null, needsHeader: false, fresh: true,
        piece: data, fetching: null, fails: 0, retryAt: 0, generation: 0, seekTo: null,
      };
      songs.push(song);
      return song;
    },

    // Drops the songs after the first `keep`, and all audio from `from` on.
    cut(keep, from) {
      songs.slice(keep).forEach(halt);
      songs.length = keep;
      const last = songs.at(-1);
      if (last) {
        halt(last);
        last.end = last.end === null ? from : Math.min(last.end, from);
      }
      removal = Math.min(removal ?? Infinity, from);
    },

    // Once a cut is done: the song before ends where its audio does.
    trimLast() {
      const last = songs.at(-1);
      if (last && bufferedEnd() !== null) last.end = Math.min(last.end, bufferedEnd());
    },

    // Whether a position of this song can be played at once.
    has(song, time) {
      if (!buffer || removal !== null || song.seekTo !== null || (song.end !== null && time >= song.end)) return false;
      const ranges = buffer.buffered;
      for (let i = 0; i < ranges.length; i++) {
        if (time >= ranges.start(i) - 0.3 && time < ranges.end(i) - 0.1) return true;
      }
      return false;
    },

    // Empties the buffer from this song's start and loads it from the fragment holding that second.
    reload(song, seconds) {
      songs.slice(songs.indexOf(song) + 1).forEach(halt);
      songs.length = songs.indexOf(song) + 1;
      halt(song);
      const fragment = song.header && fragmentAt(song.header, seconds);
      Object.assign(song, {
        end: null, got: fragment ? fragment.byte : 0, needsHeader: Boolean(fragment), fresh: true,
        fails: 0, retryAt: 0, seekTo: song.start + seconds,
      });
      removal = Math.min(removal ?? Infinity, song.start);
    },

    // One change at a time. hasNext: something is still to follow the last song.
    // Returns 'broken' when the stream has to be built again.
    step(hasNext) {
      if (!ready() || op) return null;
      if (removal !== null) {
        const from = removal;
        removal = null;
        if (bufferedEnd() !== null && bufferedEnd() > from) {
          buffer.remove(from, Infinity);
          op = {};
          return null;
        }
      }
      const last = songs.at(-1);
      if (last && last.seekTo !== null) moveTo(last);
      const next = nextStep({
        position: audio.currentTime, bufferedStart: bufferedStart(), bufferedEnd: bufferedEnd(), songs: songs.map((song) => (
          { start: song.start, end: song.end, pieceSeconds: song.end === null ? pieceSeconds(song) : 0 })),
        queueHasNext: hasNext, ended: source.readyState === 'ended',
      });
      if (next.do === 'remove') {
        buffer.remove(next.from, next.to);
        op = {};
      } else if (next.do === 'append') {
        if (last.needsHeader || last.piece) return append(last);
        if (!last.fetching && Date.now() >= last.retryAt) fetchMore(last);
      } else if (next.do === 'end') {
        buffer.abort(); // the parser is reset here: it can't be once the stream has ended
        source.endOfStream();
        if (!endLogged) {
          endLogged = true;
          log('stream_end', { end: +(bufferedEnd() ?? 0).toFixed(1) });
        }
      }
      return null;
    },

    get bufferedSeconds() { return (bufferedEnd() ?? 0) - (bufferedStart() ?? 0); },
    get bufferedEnd() { return bufferedEnd(); },
  };
}
