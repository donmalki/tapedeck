import { spotifyUrl } from './links.js';

const BASE_URL = 'https://api.spotify.com/v1';
// The cover is shown at 96px; this keeps it sharp on a dense screen.
const COVER_PX = 192;

export class ApiError extends Error {
  // status is 0 when there was no response from Spotify.
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// The smallest image that is large enough, else the largest there is.
function coverUrl(images) {
  const width = (image) => image.width ?? 0;
  const sorted = [...images].sort((a, b) => width(a) - width(b));
  return (sorted.find((image) => width(image) >= COVER_PX) ?? sorted.at(-1))?.url ?? null;
}

// Web API items and SDK tracks share this shape.
export function toTrack(item) {
  return {
    uri: item.uri,
    title: item.name,
    artist: (item.artists ?? []).map((artist) => artist.name).join(', '),
    durationMs: item.duration_ms,
    // An episode carries its own images, a song its album's.
    imageUrl: coverUrl(item.album?.images ?? item.images ?? []),
    url: spotifyUrl(item.uri),
  };
}

export function createApi({ getToken, fetch, onAuthLost }) {
  async function request(method, url, body, rejected) {
    const token = await getToken(rejected);
    // No token can also mean Spotify is unreachable, so this does not end the login.
    if (!token) throw new ApiError(0, 'Could not get a token from Spotify.');
    let response;
    try {
      response = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ApiError(0, 'Could not reach Spotify.');
    }
    if (response.ok) return response;
    if (response.status === 401) {
      // Spotify can turn a token down before its time is up, so try a fresh one once.
      if (!rejected) return request(method, url, body, token);
      onAuthLost();
    }
    const detail = (await response.json().catch(() => null))?.error?.message;
    throw new ApiError(response.status, `Spotify request failed (${response.status})${detail ? `: ${detail}` : '.'}`);
  }

  // Commands answer with no body (204), so only reads parse one.
  const get = async (url) => (await request('GET', url)).json();
  const command = async (method, path, params, body) => {
    const query = params ? `?${new URLSearchParams(params)}` : '';
    await request(method, `${BASE_URL}${path}${query}`, body);
  };

  async function getAll(path) {
    const items = [];
    let url = `${BASE_URL}${path}`;
    while (url) {
      const page = await get(url);
      items.push(...page.items);
      url = page.next;
    }
    return items;
  }

  return {
    // The account's name, or null if it has none to show.
    async me() {
      return (await get(`${BASE_URL}/me`)).display_name || null;
    },

    play(deviceId, { uris, contextUri, offsetUri } = {}) {
      // JSON.stringify drops the keys that are undefined.
      return command('PUT', '/me/player/play', { device_id: deviceId }, {
        uris,
        context_uri: contextUri,
        offset: offsetUri && { uri: offsetUri },
      });
    },

    transfer(deviceId) {
      return command('PUT', '/me/player', null, { device_ids: [deviceId], play: true });
    },

    queue(deviceId, uri) {
      return command('POST', '/me/player/queue', { uri, device_id: deviceId });
    },

    // What plays now, or null, and what follows. Episodes can be among them.
    async upcoming() {
      const body = await get(`${BASE_URL}/me/player/queue`);
      const current = body.currently_playing ? toTrack(body.currently_playing) : null;
      // With little to show, Spotify pads its answer by going round what it has:
      // one song played alone comes back twenty times. Each is listed once.
      const seen = new Set(current ? [current.uri] : []);
      const next = (body.queue ?? []).filter(Boolean).map(toTrack)
        .filter(({ uri }) => !seen.has(uri) && seen.add(uri));
      return { current, next };
    },

    // Without a device Spotify changes whichever one is playing, such as a phone.
    setShuffle(deviceId, on) {
      return command('PUT', '/me/player/shuffle', { state: on, device_id: deviceId });
    },

    setRepeat(deviceId, mode) {
      return command('PUT', '/me/player/repeat', { state: mode, device_id: deviceId });
    },

    async playlists() {
      const items = await getAll('/me/playlists?limit=50');
      return items.filter(Boolean).map(({ id, uri, name }) => ({ id, uri, name }));
    },

    async playlistTracks(id) {
      const entries = await getAll(`/playlists/${encodeURIComponent(id)}/items?limit=100`);
      return entries.map((entry) => entry.item ?? entry.track).filter(Boolean).map(toTrack);
    },

    // kind is 'track' or 'album'. An album has the same shape, without a length.
    async search(query, kind = 'track') {
      const q = query.trim();
      if (!q) return [];
      const body = await get(`${BASE_URL}/search?${new URLSearchParams({ q, type: kind, limit: 10 })}`);
      return body[`${kind}s`].items.filter(Boolean).map(toTrack);
    },
  };
}
