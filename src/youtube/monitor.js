// Measures the time playback loses, for the long tests. The player works without it.
import { songAt } from './feeder.js';

const r1 = (x) => +x.toFixed(1);

export function createMonitor({ audio, log, songs, document = globalThis.document }) {
  let base = null;
  let episode = null;
  let lostTotal = 0;
  let hiddenS = 0;
  let totalS = 0;
  let lastWake = Date.now();
  let lastBeat = Date.now();
  let hourDone = false;
  const hidden = () => Boolean(document?.hidden);

  // An episode is logged when playback keeps pace again.
  function flush() {
    const e = episode;
    episode = null;
    if (!e || e.lost <= 0.3) return;
    lostTotal += e.lost;
    const list = songs();
    const song = list[songAt(list, e.pos)];
    let near = null;
    for (const other of list.slice(1)) {
      const s = e.pos - other.start;
      if (!near || Math.abs(s) < Math.abs(near.s)) near = { n: other.n, s };
    }
    log('lost', {
      n: song?.n, title: song?.entry.track.title, position: r1(song ? e.pos - song.start : e.pos), lost: +e.lost.toFixed(2),
      near_n: near?.n ?? null, near_s: near ? r1(near.s) : null, hidden: e.hidden || hidden(), total: +lostTotal.toFixed(2),
    });
  }

  // Lost time: clock time that playback did not follow.
  function measure(running, force) {
    const now = Date.now();
    const pos = audio.currentTime;
    if (!running || audio.paused || audio.ended || audio.seeking) {
      base = null;
      return 0;
    }
    if (!base) {
      base = { now, pos };
      return 0;
    }
    if (!force && now - base.now < 200) return 0;
    const d = ((now - base.now) / 1000) * audio.playbackRate - (pos - base.pos);
    const played = Math.max(0, pos - base.pos);
    totalS += played;
    if (hidden()) hiddenS += played;
    if (d > 0.05 || (episode && d < -0.05)) {
      episode ??= { lost: 0, pos: base.pos, hidden: false };
      episode.lost = Math.max(0, episode.lost + d);
      episode.hidden ||= hidden();
    } else flush();
    base = { now, pos };
    return d;
  }

  const visibility = () => log('visibility', {});
  document?.addEventListener('visibilitychange', visibility);

  return {
    hidden,
    flush,
    reset() { base = null; },

    // running: false while a jump is under way.
    wake({ running, current, bufferedSeconds }) {
      const now = Date.now();
      const gap = now - lastWake;
      lastWake = now;
      const lost = measure(running, gap > 3000);
      if (gap > 3000 && current) {
        log('page_frozen', { seconds: +(gap / 1000).toFixed(3), lost: +Math.max(0, lost).toFixed(2), paused: audio.paused, n: current.n });
      }
      if (!hourDone && hiddenS >= 3600) {
        hourDone = true;
        log('hour_done', { hiddenS: Math.round(hiddenS), totalS: Math.round(totalS) });
      }
      if (current && now - lastBeat >= 60_000) {
        lastBeat = now;
        log('beat', {
          n: current.n, lost_total: +lostTotal.toFixed(2), buffered_s: r1(bufferedSeconds), minimized_min: r1(hiddenS / 60),
          hiddenS: Math.round(hiddenS), totalS: Math.round(totalS),
        });
      }
    },
  };
}
