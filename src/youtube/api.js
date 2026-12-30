// What the local helper answers, in the shapes the player and the windows use.
const BASE = 'http://127.0.0.1:47124';
const WATCH = 'https://music.youtube.com/watch?v=';
const LIST = 'https://music.youtube.com/playlist?list=';

const toSong = ({ id, title, artist, seconds, image }) => ({
  uri: `youtube:${id}`, id, title, artist,
  durationMs: seconds ? seconds * 1000 : 0,
  imageUrl: image ?? null,
  url: WATCH + id,
});

const toPlaylist = ({ id, title, author, image }) => ({
  id, title, author,
  imageUrl: image ?? null,
  url: LIST + id.replace(/^VL/, ''),
});

export function createYouTubeApi({ fetch }) {
  // An error with down set means the helper itself could not be reached.
  async function reach(work, signal) {
    try {
      return await work();
    } catch (error) {
      if (!signal?.aborted) error.down = true;
      throw error;
    }
  }

  async function request(path, params, signal) {
    const response = await reach(() => fetch(`${BASE}${path}?${new URLSearchParams(params)}`, { signal }), signal);
    if (!response.ok) {
      const answer = await response.json().catch(() => null);
      throw new Error(answer?.error || `The YouTube helper answered ${response.status}.`);
    }
    return response;
  }

  const json = async (path, params, signal) => (await request(path, params, signal)).json();

  return {
    async search(query, kind = 'song') {
      const found = await json('/search', { q: query, kind });
      return found.map(kind === 'playlist' ? toPlaylist : toSong);
    },

    async playlist(id) {
      const { title, tracks } = await json('/playlist', { id });
      return { title, tracks: tracks.map(toSong) };
    },

    prepare: (id, signal) => json('/prepare', { id }, signal),

    async piece(id, from, signal) {
      const response = await request('/audio', { id, from }, signal);
      const total = Number(response.headers.get('X-Total'));
      const data = await reach(() => response.arrayBuffer(), signal);
      if (!(data.byteLength > 0 && from + data.byteLength <= total)) throw new Error('The YouTube helper sent a broken piece.');
      return { data, total };
    },

    // A lost log line must never disturb the music.
    async log(event, data = {}) {
      try {
        await fetch(`${BASE}/log`, {
          method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ event, ...data }),
        });
      } catch {
        // Nothing to do.
      }
    },
  };
}
