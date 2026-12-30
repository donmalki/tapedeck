// Searching YouTube for songs and playlists. Anything that comes from YouTube is
// set with textContent.
import { note, trackList } from '../ui/track-list.js';

const HELPER_DOWN = 'The YouTube helper is not running.';
const PICTURE_HOSTS = ['googleusercontent.com', 'ytimg.com', 'ggpht.com'];

// The address of a picture if it is one of YouTube's, or null.
export function pictureUrl(address) {
  try {
    const { protocol, hostname } = new URL(address);
    const known = PICTURE_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
    return protocol === 'https:' && known ? address : null;
  } catch {
    return null;
  }
}

// Before a song reaches the controller, which shows its picture.
const checked = (songs) => songs.map((song) => ({ ...song, imageUrl: pictureUrl(song.imageUrl) }));
const failure = (error) => note(error.down ? HELPER_DOWN : error.message);

function button(cmd, text, onClick) {
  const element = document.createElement('button');
  element.type = 'button';
  element.dataset.cmd = cmd;
  element.textContent = text;
  element.addEventListener('click', onClick);
  return element;
}

// One box for songs and playlists. An opened playlist takes the place of the
// results until Back.
export function mountYouTubeLibrary(body, { api, controller }) {
  const input = document.createElement('input');
  input.type = 'search';
  input.placeholder = 'Song or playlist, then Enter';
  input.setAttribute('aria-label', 'Search');
  let kind = 'song';
  const filters = [['song', 'Songs'], ['playlist', 'Playlists']].map(([value, label]) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.dataset.kind = value;
    element.textContent = label;
    element.setAttribute('aria-pressed', value === kind);
    return element;
  });
  const searchRow = document.createElement('div');
  searchRow.className = 'search-row';
  searchRow.append(input, ...filters);
  const results = document.createElement('div');
  const opened = document.createElement('div');
  opened.hidden = true;
  body.append(searchRow, results, opened);

  const songActions = {
    onNext: (song) => controller.playNext(song),
    onQueue: (song) => controller.enqueue(song),
  };

  // Count searches and opened playlists, so that a slow answer for an earlier one
  // is dropped.
  let latestSearch = 0;
  let latestPlaylist = 0;

  function back() {
    latestPlaylist += 1;
    opened.replaceChildren();
    opened.hidden = true;
    results.hidden = false;
  }

  async function open(playlist) {
    const request = ++latestPlaylist;
    const actions = document.createElement('div');
    actions.className = 'chooser';
    actions.append(button('back', 'Back', back));
    const show = (element) => opened.replaceChildren(note(playlist.title), actions, element);
    show(note('Loading playlist…'));
    results.hidden = true;
    opened.hidden = false;
    let element;
    try {
      const tracks = checked((await api.playlist(playlist.id)).tracks);
      if (request !== latestPlaylist) return;
      if (tracks.length) {
        actions.append(button('play-all', 'Play all', () => controller.playTracks({ tracks, index: 0 })));
        element = trackList(tracks, {
          onPlay: (song) => controller.playTracks({ tracks, index: tracks.indexOf(song) }),
          ...songActions,
        });
      } else element = note('This playlist is empty.');
    } catch (error) {
      element = failure(error);
    }
    if (request === latestPlaylist) show(element);
  }

  function list(found, asked) {
    if (!found.length) return note(asked === 'playlist' ? 'No playlists found.' : 'No songs found.');
    if (asked === 'playlist') {
      const rows = found.map((playlist) => ({ ...playlist, uri: `youtube:playlist:${playlist.id}`, artist: playlist.author }));
      return trackList(rows, { onPlay: open });
    }
    return trackList(checked(found), {
      onPlay: (song) => controller.playTracks({ tracks: [song], index: 0 }),
      ...songActions,
    });
  }

  async function search(query) {
    const request = ++latestSearch;
    back();
    if (!query.trim()) {
      results.replaceChildren();
      return;
    }
    const asked = kind;
    results.replaceChildren(note('Searching…'));
    let element;
    try {
      element = list(await api.search(query, asked), asked);
    } catch (error) {
      element = failure(error);
    }
    if (request === latestSearch) results.replaceChildren(element);
  }

  input.addEventListener('keydown', (event) => {
    // While an input method is composing, Enter picks a candidate.
    if (event.key === 'Enter' && !event.isComposing) search(input.value);
  });
  input.addEventListener('input', () => {
    if (!input.value) search('');
  });
  for (const filter of filters) {
    filter.addEventListener('click', () => {
      if (kind === filter.dataset.kind) return;
      kind = filter.dataset.kind;
      for (const each of filters) each.setAttribute('aria-pressed', each === filter);
      if (input.value.trim()) search(input.value);
    });
  }
}
