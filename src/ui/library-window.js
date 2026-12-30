import { externalLink, pointLink, spotifyUrl } from '../spotify/links.js';
import { note, trackList } from './track-list.js';

const NOT_SHARED = "Spotify doesn't share this track list.";
// What Spotify answers for playlists it will play but not list, such as its own
// editorial ones.
const HIDDEN_STATUSES = [403, 404];

// One window for the listener's playlists and for searching songs. The search
// results take the place of the playlist until the box is cleared.
export function mountLibraryWindow(body, { api, controller }) {
  body.classList.add('library');
  const input = document.createElement('input');
  input.type = 'search';
  input.placeholder = 'Song, album or artist, then Enter';
  input.setAttribute('aria-label', 'Search');
  // What the search looks for.
  let kind = 'track';
  const filters = [['track', 'Songs'], ['album', 'Albums']].map(([value, label]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.kind = value;
    button.textContent = label;
    button.setAttribute('aria-pressed', value === kind);
    return button;
  });
  const searchRow = document.createElement('div');
  searchRow.className = 'search-row';
  searchRow.append(input, ...filters);
  const picker = document.createElement('select');
  picker.setAttribute('aria-label', 'Playlist');
  picker.append(new Option('Choose a playlist', ''));
  picker.options[0].disabled = true;
  picker.disabled = true;
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.dataset.cmd = 'reload';
  reload.textContent = 'Reload';
  const chooser = document.createElement('div');
  chooser.className = 'chooser';
  const listLink = externalLink();
  listLink.dataset.part = 'playlist-link';
  listLink.textContent = 'OPEN SPOTIFY';
  const showLink = (playlist) => pointLink(listLink, playlist && spotifyUrl(playlist.uri));
  showLink();
  chooser.append(picker, reload, listLink);
  const content = document.createElement('div');
  const results = document.createElement('div');
  results.hidden = true;
  body.append(searchRow, chooser, content, results);

  const show = (...elements) => content.replaceChildren(...elements);
  const showResults = (...elements) => results.replaceChildren(...elements);
  const enqueue = (track) => controller.enqueue(track.uri);

  // Counts searches, so that a slow answer for an earlier one is dropped.
  let latestSearch = 0;

  function leaveSearch() {
    latestSearch += 1;
    input.value = '';
    showResults();
    results.hidden = true;
    content.hidden = false;
  }

  async function search(query) {
    if (!query.trim()) {
      leaveSearch();
      return;
    }
    const request = ++latestSearch;
    const asked = kind;
    content.hidden = true;
    results.hidden = false;
    showResults(note('Searching…'));
    let element;
    try {
      const found = await api.search(query, asked);
      // An album plays as a whole, and Spotify's queue takes single songs only.
      const actions = asked === 'album'
        ? { onPlay: (album) => controller.playTracks({ contextUri: album.uri }) }
        : { onPlay: (track) => controller.playTracks({ uris: [track.uri] }), onQueue: enqueue };
      element = found.length ? trackList(found, actions) : note(asked === 'album' ? 'No albums found.' : 'No songs found.');
    } catch (error) {
      element = note(error.message);
    }
    if (request === latestSearch) showResults(element);
  }

  function playAll(playlist) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.cmd = 'play-all';
    button.textContent = 'Play all';
    button.addEventListener('click', () => controller.playTracks({ contextUri: playlist.uri }));
    return button;
  }

  // Counts selections and reloads, so that a slow answer for an earlier one is
  // dropped.
  let latest = 0;
  // The listed playlists, in the order of the picker's options.
  let playlists = [];

  async function open(playlist) {
    const request = ++latest;
    showLink(playlist);
    show(note('Loading tracks…'));
    let elements;
    try {
      const tracks = await api.playlistTracks(playlist.id);
      elements = [tracks.length ? trackList(tracks, {
        onPlay: (track) => controller.playTracks({ contextUri: playlist.uri, offsetUri: track.uri }),
        onQueue: enqueue,
      }) : note('This playlist is empty.')];
    } catch (error) {
      elements = HIDDEN_STATUSES.includes(error.status)
        ? [note(NOT_SHARED), playAll(playlist)]
        : [note(error.message)];
    }
    if (request === latest) show(...elements);
  }

  // Lists the playlists, then shows the tracks of the chosen one again. Also the
  // way to try again after either of them failed.
  async function load() {
    const chosen = playlists[picker.value]?.id;
    latest += 1;
    picker.disabled = true;
    reload.disabled = true;
    show(note('Loading playlists…'));
    try {
      playlists = await api.playlists();
    } catch (error) {
      // What was listed before can still be chosen.
      show(note(error.message));
      return;
    } finally {
      reload.disabled = false;
      picker.disabled = !playlists.length;
    }
    // All but the placeholder.
    picker.length = 1;
    picker.append(...playlists.map((playlist, index) => new Option(playlist.name, index)));
    const index = playlists.findIndex((playlist) => playlist.id === chosen);
    // Option 0 is the placeholder, so the playlists start at 1.
    picker.selectedIndex = index + 1;
    showLink(playlists[index]);
    if (index >= 0) await open(playlists[index]);
    else if (playlists.length) show();
    else show(note('You have no playlists.'));
  }

  input.addEventListener('keydown', (event) => {
    // While an input method is composing, Enter picks a candidate.
    if (event.key === 'Enter' && !event.isComposing) search(input.value);
  });
  for (const button of filters) {
    button.addEventListener('click', () => {
      if (kind === button.dataset.kind) return;
      kind = button.dataset.kind;
      for (const each of filters) each.setAttribute('aria-pressed', each === button);
      if (input.value.trim()) search(input.value);
    });
  }
  input.addEventListener('input', () => {
    if (!input.value) leaveSearch();
  });
  // Choosing a playlist or reloading is asking to see it.
  picker.addEventListener('change', () => {
    leaveSearch();
    open(playlists[picker.value]);
  });
  reload.addEventListener('click', () => {
    leaveSearch();
    load();
  });
  load();
}
