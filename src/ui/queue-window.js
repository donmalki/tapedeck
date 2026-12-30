import { note, trackList } from './track-list.js';

// The Web API is a moment behind the player, so it is asked a moment after a
// change. This also makes one request of several skips in a row.
const REFRESH_MS = 1000;

// What plays and what follows, to look at. Spotify offers no way to remove or
// reorder. While inactive (hidden) nothing is asked.
// poll is for a queue that answers at once: it is also asked every so often, and
// the list is drawn again only when it differs.
export function mountQueueWindow(body, { api, controller, active = true, delay = REFRESH_MS, poll }) {
  body.classList.add('library');
  const content = document.createElement('div');
  body.append(content);

  const show = (element) => content.replaceChildren(element);

  let timer;
  // Counts requests, so that a slow answer for an earlier one is dropped.
  let latest = 0;
  // With poll: what is listed.
  let listed;

  async function load() {
    clearTimeout(timer);
    const request = ++latest;
    let element;
    try {
      const { current, next } = await api.upcoming();
      const tracks = current ? [current, ...next] : next;
      if (poll) {
        const now = [Boolean(current), ...tracks.map((track) => track.uri)].join(' ');
        if (now === listed) return;
        listed = now;
      }
      element = tracks.length ? trackList(tracks) : note('Nothing in the queue.');
      if (current) element.firstElementChild.setAttribute('aria-current', 'true');
    } catch (error) {
      element = note(error.message);
    }
    if (request === latest) show(element);
  }

  // The list stays as it is until the new one arrives.
  function refresh() {
    if (!active) return;
    clearTimeout(timer);
    timer = setTimeout(load, delay);
  }

  function loadAfresh() {
    listed = undefined;
    show(note('Loading queue…'));
    load();
  }

  // What changes the queue: another track, or another order. Position ticks do not.
  let seen;
  const unsubscribe = controller.subscribe((state) => {
    const now = `${state.track?.uri ?? ''} ${state.shuffle} ${state.repeat}`;
    if (seen !== undefined && now !== seen) refresh();
    seen = now;
  });
  const unqueued = controller.onQueued(refresh);
  if (active) loadAfresh();
  const polling = poll && setInterval(() => { if (active) load(); }, poll);

  return {
    setActive(on) {
      active = on;
      // Whatever was on the way is out of date either way.
      latest += 1;
      clearTimeout(timer);
      if (on) loadAfresh();
    },
    destroy() {
      active = false;
      latest += 1;
      clearTimeout(timer);
      clearInterval(polling);
      unsubscribe();
      unqueued();
    },
  };
}
