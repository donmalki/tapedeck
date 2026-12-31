import { externalLink, pointLink } from '../spotify/links.js';
import { bars } from './bars.js';
import { icon } from './icons.js';
import { banner } from './logo.js';
import { visualize } from './visualizer.js';

// Static markup only: anything that comes from Spotify is set with textContent.
const MARKUP = `
  <div class="now">
    <img data-part="cover" alt="" width="96" height="96" referrerpolicy="no-referrer" hidden>
    <div class="display">
      <div class="readout">
        <div class="marquee"><span data-part="title"></span></div>
        <div class="timeline"><div data-part="time"></div></div>
      </div>
      <div class="brand">
        <span class="spotify-mark"><img src="/spotify/full-logo-white.svg" alt="Spotify" width="76"></span>
      </div>
    </div>
  </div>
  <input type="range" data-part="seek" aria-label="Seek" min="0" step="1000">
  <div class="bar">
  <div class="controls">
    <button type="button" data-cmd="prev" aria-label="Previous"></button>
    <button type="button" data-cmd="play" aria-label="Play"></button>
    <button type="button" data-cmd="pause" aria-label="Pause"></button>
    <button type="button" data-cmd="stop" aria-label="Stop"></button>
    <button type="button" data-cmd="next" aria-label="Next"></button>
    <button type="button" data-cmd="shuffle" aria-label="Shuffle"></button>
    <button type="button" data-cmd="repeat"></button>
  </div>
  <div class="lower">
    <button type="button" data-part="mute"></button>
    <input type="range" data-part="volume" aria-label="Volume" min="0" max="1" step="0.01">
    <span data-part="level"></span>
  </div>
  </div>
`;

// For a YouTube song that comes without one: the cassette.
const NO_COVER = '/icon.svg';
// Without a source, browsers draw a border of their own.
const EMPTY = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

const COMMANDS = {
  prev: 'prev',
  play: 'play',
  pause: 'pause',
  stop: 'stop',
  next: 'next',
  shuffle: 'toggleShuffle',
  repeat: 'cycleRepeat',
};

// The drawing and the name of the repeat button, per repeat mode.
const REPEAT = {
  off: ['repeat', 'Repeat: off'],
  context: ['repeat', 'Repeat: all'],
  track: ['repeat-one', 'Repeat: one track'],
};

export function formatTime(ms) {
  const seconds = Math.floor(ms / 1000);
  const pad = (number) => String(number).padStart(2, '0');
  return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
}

export function trackLabel(track) {
  return [track.artist, track.title].filter(Boolean).join(' - ');
}

// Rewriting the same text would make screen readers repeat a live region.
export function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

// Draws the icon only when it changes, and names the button for the pointer too.
function setButton(button, name, label) {
  if (button.dataset.icon !== name) {
    button.dataset.icon = name;
    button.innerHTML = icon(name);
  }
  button.setAttribute('aria-label', label);
  button.title = label;
}

// A button that shows and hides another window.
function panelButton({ id, label, win, onToggle }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.toggle = id;
  button.textContent = label;
  button.setAttribute('aria-pressed', win.isVisible());
  button.addEventListener('click', () => {
    const on = !win.isVisible();
    win.setVisible(on);
    button.setAttribute('aria-pressed', on);
    onToggle?.(on);
  });
  return button;
}

// One notch of the mouse wheel.
const WHEEL_STEP = 0.05;

// The volume wedge, its percentage and the mute button, as in VLC. 100% is all
// that Spotify's player takes. Returns what shows a level.
function mountVolume(body, controller) {
  const [mute, slider, level] = ['mute', 'volume', 'level'].map((name) => body.querySelector(`[data-part=${name}]`));
  // What unmuting goes back to.
  let audible = 1;

  function show(volume) {
    if (volume > 0) audible = volume;
    slider.value = volume;
    const percent = `${Math.round(volume * 100)}%`;
    setText(level, percent);
    slider.setAttribute('aria-valuetext', percent);
    slider.style.setProperty('--level', percent);
    setButton(mute, volume > 0 ? 'volume' : 'mute', volume > 0 ? 'Mute' : 'Unmute');
  }

  function set(volume) {
    show(volume);
    controller.setVolume(volume);
  }

  slider.addEventListener('input', () => set(Number(slider.value)));
  mute.addEventListener('click', () => set(Number(slider.value) > 0 ? 0 : audible));
  slider.addEventListener('wheel', (event) => {
    event.preventDefault();
    // From what the slider shows, which is ahead of the player's answer.
    const next = Number(slider.value) - Math.sign(event.deltaY) * WHEEL_STEP;
    set(Math.round(Math.min(Math.max(next, 0), 1) * 100) / 100);
  }, { passive: false });
  return show;
}

// Fills a window body and keeps it in step with the controller. Returns the
// function that stops the updates. panels are the windows it can show and hide.
// wave says whether to show the wave of the sound instead of its bars, and
// onWave hears of a change. With youtube there is no shuffle or repeat, and the link names YouTube as the source.
export function mountMainWindow(body, controller, { panels = [], youtube = false, wave, onWave } = {}) {
  body.classList.add('main-window');
  body.innerHTML = MARKUP;
  if (youtube) {
    for (const cmd of ['shuffle', 'repeat']) body.querySelector(`[data-cmd=${cmd}]`).remove();
    body.querySelector('.spotify-mark').remove();
  }
  const part = (name) => body.querySelector(`[data-part=${name}]`);
  const [title, time, seek] = ['title', 'time', 'seek'].map(part);
  const buttons = Object.fromEntries([...body.querySelectorAll('[data-cmd]')].map((button) => [button.dataset.cmd, button]));

  for (const [cmd, method] of Object.entries(COMMANDS)) {
    if (!buttons[cmd]) continue;
    // Called directly from the click, which the browser requires to start audio.
    buttons[cmd].addEventListener('click', () => controller[method]());
    if (cmd !== 'repeat') setButton(buttons[cmd], cmd, buttons[cmd].getAttribute('aria-label'));
  }
  const showVolume = mountVolume(body, controller);
  body.querySelector('.lower').append(...panels.map(panelButton));
  const cover = part('cover');
  const open = externalLink();
  open.dataset.part = 'open';
  if (youtube) {
    open.classList.add('retro', 'view-in');
    open.innerHTML = '<small>View in</small> <span>YouTube</span>';
  } else {
    open.textContent = 'OPEN SPOTIFY';
  }
  body.querySelector('.brand').append(open);
  const logo = banner();
  body.querySelector('.readout').prepend(logo);
  const timeline = body.querySelector('.timeline');
  const spectrum = bars();
  const view = controller.sound && visualize(spectrum, controller.sound, { wave, onChange: onWave });
  timeline.append(view ? view.button : spectrum);

  // While the thumb is held, position updates must leave it alone.
  let seeking = false;
  const release = () => { seeking = false; };
  seek.addEventListener('input', () => { seeking = true; });
  seek.addEventListener('change', () => {
    release();
    controller.seek(Number(seek.value));
  });
  // There is no change event if the thumb ends up where it started.
  seek.addEventListener('pointerup', release);
  seek.addEventListener('pointercancel', release);

  return controller.subscribe((state) => {
    const { track, coming } = state;
    // A YouTube song on its way: its title, while the one before it plays on. How far
    // it is, the mascot shows by painting its cover where the time goes.
    const shown = coming ?? track;
    setText(title, shown ? trackLabel(shown) : 'Nothing playing');
    setText(time, formatTime(state.positionMs));
    logo.hidden = Boolean(shown);
    timeline.hidden = !shown;
    timeline.classList.toggle('blank', Boolean(coming));
    body.setAttribute('aria-busy', Boolean(coming));
    spectrum.classList.toggle('playing', Boolean(track) && !state.paused);
    view?.setPlaying(Boolean(track) && !state.paused);
    pointLink(open, shown?.url);
    // Before the first cover, the place where it will hang.
    const place = !track && Boolean(coming);
    const image = place ? EMPTY : track && (track.imageUrl ?? (youtube ? NO_COVER : null));
    cover.classList.toggle('nail', place);
    cover.hidden = !image;
    // Only when it changes, or every position tick would reload it.
    if (!image) cover.removeAttribute('src');
    else if (cover.getAttribute('src') !== image) cover.src = image;

    seek.disabled = !track;
    if (!track) release();
    if (!seeking) {
      seek.max = track?.durationMs ?? 0;
      seek.value = state.positionMs;
    }
    showVolume(state.volume);

    if (youtube) return;
    buttons.shuffle.setAttribute('aria-pressed', state.shuffle);
    setButton(buttons.repeat, ...REPEAT[state.repeat]);
    buttons.repeat.setAttribute('aria-pressed', state.repeat !== 'off');
  });
}
