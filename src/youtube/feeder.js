// The decisions of the one-stream player, as pure functions. No page access.
export const AHEAD = 480, BEHIND = 60, END_LEAD = 30;
export const TRIM_TO = 50;          // a removal leaves this much behind, so it happens every 10 s and not at every wake-up
export const PIECE = 1 << 20, MAX_FAILS = 5, RETRY_MS = 2000;
export const REPLACE_LEAD = 3;      // the prepared song is left alone with less than this before it
export const SONG_FAILS = 3, FAILED_RETRY_MS = 30_000, HELPER_RETRY_MS = 5000;

// songs: [{start, end, pieceSeconds}] in stream order. end is null until the song is completely appended.
export function songAt(songs, position) {
  let found = -1;
  for (let i = 0; i < songs.length; i++) if (songs[i].start <= position + 0.05) found = i;
  return found;
}

// What to do now: {do: 'remove'|'append'|'next'|'end'|'nothing'}
export function nextStep({ position, bufferedStart, bufferedEnd, songs, queueHasNext, ended }) {
  if (bufferedStart !== null && bufferedStart < position - BEHIND)
    return { do: 'remove', from: 0, to: position - TRIM_TO };
  const last = songs[songs.length - 1];
  if (!last) return { do: queueHasNext ? 'next' : 'nothing' };
  if (last.end === null) {
    const ahead = bufferedEnd === null ? 0 : bufferedEnd - position;
    return { do: ahead + last.pieceSeconds <= AHEAD ? 'append' : 'nothing' };
  }
  if (songAt(songs, position) !== songs.length - 1) return { do: 'nothing' };
  if (queueHasNext) return { do: 'next' };
  return { do: ended || last.end - position > END_LEAD ? 'nothing' : 'end' };
}

// How much of a song's wait to show as done. An estimate: YouTube does not tell how far it is.
// Most songs take 3 to 7 s, some far longer, so it slows down and stays under 90.
export const loadingPercent = (ms) => Math.floor(89.9 * (1 - Math.exp(-ms / 4000)));

// A later piece failed: try again while there is audio ahead, at most MAX_FAILS times.
export function afterFailure(fails, ahead) {
  return fails < MAX_FAILS && ahead > 0.5 ? 'retry' : 'cut';
}
