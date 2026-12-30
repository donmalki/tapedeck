// Lists of songs. Anything that comes from Spotify is set with textContent.
import { externalLink } from '../spotify/links.js';
import { trackLabel } from './main-window.js';

const QUEUED_MS = 1500;

// A line that stands in for a list: loading, nothing found, or what went wrong.
export function note(text) {
  const line = document.createElement('p');
  line.className = 'note';
  line.textContent = text;
  return line;
}

// A button that adds the song, to the end or next, and says for a moment that it did.
function queueButton(track, onQueue, name = 'Queue') {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.cmd = name.toLowerCase();
  const say = (word) => {
    button.textContent = word;
    button.setAttribute('aria-label', `${word} ${trackLabel(track)}`);
  };
  say(name);
  let revert;
  button.addEventListener('click', async () => {
    if (!await onQueue(track)) return;
    say('Queued');
    clearTimeout(revert);
    revert = setTimeout(say, QUEUED_MS, name);
  });
  return button;
}

function rowLink(track) {
  const link = externalLink();
  link.href = track.url;
  link.textContent = '↗';
  const site = track.uri.startsWith('youtube:') ? 'YouTube' : 'Spotify';
  link.title = `Open in ${site}`;
  link.setAttribute('aria-label', `Open ${trackLabel(track)} in ${site}`);
  return link;
}

// Rows play on double-click or Enter if onPlay is given, and get a queue button
// if onQueue is, and a Next button if onNext is. Both resolve to whether the song
// was added. With none the list is for looking.
export function trackList(tracks, { onPlay, onNext, onQueue } = {}) {
  const list = document.createElement('ul');
  list.className = 'tracks';
  for (const track of tracks) {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = trackLabel(track);
    // The full text, for when the row cuts it off.
    label.title = label.textContent;
    row.append(label);
    list.append(row);

    // The web player cannot play files from someone's own disk.
    if (track.uri.startsWith('spotify:local:')) {
      row.className = 'unplayable';
      const why = document.createElement('small');
      why.textContent = 'not playable';
      row.append(why);
      continue;
    }

    if (track.url) row.append(rowLink(track));
    if (onNext) row.append(queueButton(track, onNext, 'Next'));
    if (onQueue) row.append(queueButton(track, onQueue));
    if (!onPlay) continue;
    row.tabIndex = 0;

    // Called directly from the event, which the browser requires to start audio.
    row.addEventListener('dblclick', (event) => {
      // Two quick clicks on the queue button or the link are not a double-click on the row.
      if (!event.target.closest('button, a')) onPlay(track);
    });
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target === row && !event.repeat) onPlay(track);
    });
  }
  return list;
}
