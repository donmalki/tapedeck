import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { formatTime, mountMainWindow } from '../src/ui/main-window.js';

const track = {
  uri: 'spotify:track:a', title: 'A', artist: 'X, Y', durationMs: 200_000,
  imageUrl: 'https://i.scdn.co/a', url: 'https://open.spotify.com/track/a',
};
const idle = {
  active: false, paused: true, track: null, positionMs: 0,
  shuffle: false, repeat: 'off', volume: 1, error: null,
};
const playing = { ...idle, active: true, paused: false, track, positionMs: 61_000 };

let body, controller, emit, unmount;

function fakeController() {
  let subscriber = null;
  emit = (state) => subscriber?.(state);
  return {
    subscribe(fn) {
      subscriber = fn;
      fn(idle);
      return () => { subscriber = null; };
    },
    ...Object.fromEntries(['prev', 'play', 'pause', 'stop', 'next', 'toggleShuffle', 'cycleRepeat', 'seek', 'setVolume']
      .map((name) => [name, vi.fn()])),
  };
}

const part = (name) => body.querySelector(`[data-part=${name}]`);
const button = (cmd) => body.querySelector(`[data-cmd=${cmd}]`);

function input(el, value, type = 'input') {
  el.value = value;
  el.dispatchEvent(new Event(type, { bubbles: true }));
}

beforeEach(() => {
  body = document.createElement('div');
  document.body.replaceChildren(body);
  controller = fakeController();
  unmount = mountMainWindow(body, controller);
});

test('formatTime', () => {
  expect(formatTime(0)).toBe('00:00');
  expect(formatTime(134999)).toBe('02:14');
  expect(formatTime(3725000)).toBe('62:05');
});

describe('display', () => {
  test('idle shows no track, 00:00 and a disabled seek slider', () => {
    expect(part('title').textContent).toBe('Nothing playing');
    expect(part('time').textContent).toBe('00:00');
    expect(part('seek').disabled).toBe(true);
  });

  test('a song on its way shows its title and no time, and keeps a place for its cover', () => {
    const coming = { ...track, title: 'B' };
    const blank = () => body.querySelector('.timeline').classList.contains('blank');
    emit({ ...idle, loading: 63, coming });
    expect(part('title').textContent).toBe('X, Y - B');
    expect(body.textContent).not.toContain('63');
    expect(blank()).toBe(true);
    expect(body.querySelector('.timeline').hidden).toBe(false);
    expect(body.querySelector('.logo').hidden).toBe(true);
    expect(part('cover').hidden).toBe(false);
    expect(part('cover').classList.contains('nail')).toBe(true);
    expect(body.getAttribute('aria-busy')).toBe('true');
    // The one before it plays on, and keeps its cover.
    emit({ ...playing, loading: 5, coming });
    expect(part('title').textContent).toBe('X, Y - B');
    expect(part('cover').getAttribute('src')).toBe(track.imageUrl);
    expect(part('cover').classList.contains('nail')).toBe(false);
    emit({ ...playing, loading: null, coming: null });
    expect(part('title').textContent).toBe('X, Y - A');
    expect(blank()).toBe(false);
    expect(body.getAttribute('aria-busy')).toBe('false');
  });

  test('a YouTube song without a cover shows the cassette', () => {
    unmount();
    unmount = mountMainWindow(body, controller, { youtube: true });
    emit({ ...playing, track: { ...track, imageUrl: null } });
    expect(part('cover').getAttribute('src')).toBe('/icon.svg');
    emit(idle);
    expect(part('cover').hidden).toBe(true);
  });

  test('a playing track shows artist, title, time and position', () => {
    emit(playing);
    expect(part('title').textContent).toBe('X, Y - A');
    expect(part('time').textContent).toBe('01:01');
    expect(part('seek').disabled).toBe(false);
    expect(part('seek').max).toBe('200000');
    expect(part('seek').value).toBe('61000');
  });

  test('a track without an artist shows the title alone', () => {
    emit({ ...playing, track: { ...track, artist: '' } });
    expect(part('title').textContent).toBe('A');
  });

  test('title is text, not markup', () => {
    emit({ ...playing, track: { ...track, title: '<img src=x>' } });
    expect(body.querySelector('img[src=x]')).toBeNull();
    expect(part('title').textContent).toBe('X, Y - <img src=x>');
  });

  // The position updates twice a second; rewriting unchanged text is wasted work.
  test('unchanged text is not written again', async () => {
    emit(playing);
    const changes = vi.fn();
    const observer = new MutationObserver(changes);
    observer.observe(part('title'), { childList: true });
    emit({ ...playing, positionMs: 61_500 });
    await Promise.resolve();
    observer.disconnect();
    expect(changes).not.toHaveBeenCalled();
  });

  test('shuffle and repeat show their state', () => {
    expect(button('shuffle').getAttribute('aria-pressed')).toBe('false');
    expect(button('repeat').getAttribute('aria-pressed')).toBe('false');
    expect(button('repeat').getAttribute('aria-label')).toBe('Repeat: off');
    emit({ ...playing, shuffle: true, repeat: 'context' });
    expect(button('shuffle').getAttribute('aria-pressed')).toBe('true');
    expect(button('repeat').getAttribute('aria-pressed')).toBe('true');
    expect(button('repeat').getAttribute('aria-label')).toBe('Repeat: all');
    emit({ ...playing, repeat: 'track' });
    expect(button('repeat').dataset.icon).toBe('repeat-one');
    expect(button('repeat').getAttribute('aria-label')).toBe('Repeat: one track');
  });

  test('the volume slider follows the volume', () => {
    emit({ ...playing, volume: 0.25 });
    expect(part('volume').value).toBe('0.25');
  });

  test('unmounting stops the updates', () => {
    unmount();
    emit(playing);
    expect(part('title').textContent).toBe('Nothing playing');
  });
});

describe('controls', () => {
  test('play button calls controller.play', () => {
    button('play').click();
    expect(controller.play).toHaveBeenCalled();
  });

  test.each([
    ['prev', 'prev'], ['play', 'play'], ['pause', 'pause'], ['stop', 'stop'], ['next', 'next'],
    ['shuffle', 'toggleShuffle'], ['repeat', 'cycleRepeat'],
  ])('the %s button is labelled and calls only controller.%s', (cmd, method) => {
    expect(button(cmd).getAttribute('aria-label')).toBeTruthy();
    expect(button(cmd).type).toBe('button');
    button(cmd).click();
    const called = Object.keys(controller).filter((name) => controller[name].mock?.calls.length);
    expect(called).toEqual([method]);
  });

  test('both sliders are labelled', () => {
    expect(part('seek').getAttribute('aria-label')).toBe('Seek');
    expect(part('volume').getAttribute('aria-label')).toBe('Volume');
  });

  test('volume is sent while the slider moves', () => {
    input(part('volume'), '0.4');
    expect(controller.setVolume).toHaveBeenCalledWith(0.4);
  });

  test('seek is sent on release only', () => {
    emit(playing);
    input(part('seek'), '90000');
    expect(controller.seek).not.toHaveBeenCalled();
    input(part('seek'), '120000', 'change');
    expect(controller.seek.mock.calls).toEqual([[120000]]);
  });

  test('position updates do not move the slider while it is being dragged', () => {
    emit(playing);
    input(part('seek'), '90000');
    emit({ ...playing, positionMs: 61_500 });
    expect(part('seek').value).toBe('90000');
    input(part('seek'), '90000', 'change');
    emit({ ...playing, positionMs: 90_000 });
    emit({ ...playing, positionMs: 95_000 });
    expect(part('seek').value).toBe('95000');
  });

  // Browsers fire no change event when the thumb is let go where it started.
  test('a drag released without a change does not freeze the slider', () => {
    emit(playing);
    input(part('seek'), '90000');
    part('seek').dispatchEvent(new Event('pointerup', { bubbles: true }));
    emit({ ...playing, positionMs: 61_500 });
    expect(part('seek').value).toBe('61500');
  });

  test('losing the track ends a drag', () => {
    emit(playing);
    input(part('seek'), '90000');
    emit(idle);
    emit(playing);
    expect(part('seek').value).toBe('61000');
  });
});

describe('icons', () => {
  const buttons = () => [...body.querySelectorAll('[data-cmd]')];

  test('every button shows an icon instead of words, and keeps its name', () => {
    for (const each of buttons()) {
      expect(each.querySelector('svg[aria-hidden=true]')).not.toBeNull();
      expect(each.textContent.trim()).toBe('');
      expect(each.title).toBe(each.getAttribute('aria-label'));
    }
  });

  test('they are in one row, in the order of the sketch', () => {
    expect(buttons().map((each) => each.dataset.cmd)).toEqual(['prev', 'play', 'pause', 'stop', 'next', 'shuffle', 'repeat']);
    expect(new Set(buttons().map((each) => each.parentElement)).size).toBe(1);
  });

  test('repeat one has a drawing of its own', () => {
    const drawn = () => button('repeat').innerHTML;
    const plain = drawn();
    emit({ ...playing, repeat: 'track' });
    expect(drawn()).not.toBe(plain);
    emit({ ...playing, repeat: 'context' });
    expect(drawn()).toBe(plain);
    expect(button('repeat').title).toBe('Repeat: all');
  });
});

describe('attribution', () => {
  const cover = () => part('cover');
  const link = () => part('open');
  const mark = () => body.querySelector('img[alt=Spotify]');

  test('the playing track shows its cover, the Spotify logo and a link', () => {
    emit(playing);
    expect(cover().hidden).toBe(false);
    expect(cover().getAttribute('src')).toBe('https://i.scdn.co/a');
    expect(mark().getAttribute('src')).toBe('/spotify/full-logo-white.svg');
    // Spotify's smallest allowed size for the full logo.
    expect(Number(mark().getAttribute('width'))).toBeGreaterThanOrEqual(70);
    expect(link().hidden).toBe(false);
    expect(link().href).toBe('https://open.spotify.com/track/a');
    expect(link().textContent).toBe('OPEN SPOTIFY');
  });

  test('the link opens in a new tab without a referrer, and the cover sends none', () => {
    expect(link().target).toBe('_blank');
    expect(link().rel).toContain('noreferrer');
    expect(cover().getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  test('with nothing playing there is no cover and no link, only the logo', () => {
    emit(playing);
    emit(idle);
    expect(cover().hidden).toBe(true);
    expect(cover().hasAttribute('src')).toBe(false);
    expect(link().hidden).toBe(true);
    expect(mark()).not.toBeNull();
  });

  test('a track without a cover or a page shows neither a broken image nor a dead link', () => {
    emit({ ...playing, track: { ...track, imageUrl: null, url: null } });
    expect(cover().hidden).toBe(true);
    expect(cover().hasAttribute('src')).toBe(false);
    expect(link().hidden).toBe(true);
  });

  test('position ticks do not reload the cover', async () => {
    emit(playing);
    const changes = vi.fn();
    const observer = new MutationObserver(changes);
    observer.observe(cover(), { attributes: true, attributeFilter: ['src'] });
    emit({ ...playing, positionMs: 61_500 });
    await Promise.resolve();
    observer.disconnect();
    expect(changes).not.toHaveBeenCalled();
  });
});

describe('readout', () => {
  const logo = () => body.querySelector('.logo');
  const timeline = () => body.querySelector('.timeline');
  const bars = () => body.querySelector('.bars');

  test('the Spotify logo and link sit inside it', () => {
    expect(body.querySelector('.display img[alt=Spotify]')).not.toBeNull();
    expect(body.querySelector('.display [data-part=open]')).not.toBeNull();
  });

  test('with nothing playing it shows the logo in characters, and no time', () => {
    expect(logo().hidden).toBe(false);
    expect(logo().getAttribute('aria-label')).toBe('Tapedeck');
    expect(logo().getAttribute('role')).toBe('img');
    expect(logo().textContent.split('\n')).toHaveLength(2);
    expect(timeline().hidden).toBe(true);
    emit(playing);
    expect(logo().hidden).toBe(true);
    expect(timeline().hidden).toBe(false);
  });

  test('the bars are ornament, hidden from screen readers', () => {
    expect(bars().getAttribute('aria-hidden')).toBe('true');
    expect(bars().children.length).toBeGreaterThanOrEqual(8);
  });

  test('the bars move only while music plays', () => {
    expect(bars().classList.contains('playing')).toBe(false);
    emit(playing);
    expect(bars().classList.contains('playing')).toBe(true);
    emit({ ...playing, paused: true });
    expect(bars().classList.contains('playing')).toBe(false);
    emit(playing);
    emit(idle);
    expect(bars().classList.contains('playing')).toBe(false);
  });

  // They never read the audio: a plain CSS animation, held unless playing.
  test('the bars hold still unless playing, and for reduced motion', () => {
    const css = readFileSync('src/styles.css', 'utf8').replace(/\r/g, '');
    expect(css).toMatch(/^\.bars span \{[^}]*animation-play-state: paused;/m);
    expect(css).toMatch(/^\.bars\.playing span \{[^}]*animation-play-state: running;/m);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*\.bars span \{\s*animation: none;/);
  });
});

// Like VLC's: a wedge with its percentage, a mute button and the mouse wheel.
describe('volume control', () => {
  const percent = () => part('level').textContent;
  const mute = () => part('mute');
  const sent = () => controller.setVolume.mock.calls.map(([level]) => level);

  function wheel(deltaY) {
    const event = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
    part('volume').dispatchEvent(event);
    return event;
  }

  test('says its percentage, and stops at the 100 that Spotify allows', () => {
    expect(percent()).toBe('100%');
    expect(part('volume').max).toBe('1');
    emit({ ...playing, volume: 0.25 });
    expect(percent()).toBe('25%');
    expect(part('volume').getAttribute('aria-valuetext')).toBe('25%');
  });

  test('the percentage follows the slider at once', () => {
    input(part('volume'), '0.4');
    expect(percent()).toBe('40%');
  });

  test('the speaker button mutes, and brings back the level it had', () => {
    emit({ ...playing, volume: 0.6 });
    expect(mute().getAttribute('aria-label')).toBe('Mute');
    expect(mute().querySelector('svg')).not.toBeNull();
    mute().click();
    emit({ ...playing, volume: 0 });
    expect(mute().getAttribute('aria-label')).toBe('Unmute');
    mute().click();
    expect(sent()).toEqual([0, 0.6]);
  });

  test('unmuting something that started silent goes to full', () => {
    emit({ ...playing, volume: 0 });
    mute().click();
    expect(sent()).toEqual([1]);
  });

  test('the wheel moves it 5% a notch, without scrolling the page', () => {
    emit({ ...playing, volume: 0.5 });
    expect(wheel(-100).defaultPrevented).toBe(true);
    // The player has not answered yet: the next notch still counts.
    wheel(-100);
    wheel(100);
    expect(sent()).toEqual([0.55, 0.6, 0.55]);
    expect(percent()).toBe('55%');
  });

  test('the wheel stays between 0 and 100', () => {
    wheel(-100);
    emit({ ...playing, volume: 0 });
    wheel(100);
    expect(sent()).toEqual([1, 0]);
  });
});

test('the transport buttons, the volume and the window buttons share one row', () => {
  unmount();
  const win = { isVisible: () => true, setVisible: vi.fn() };
  unmount = mountMainWindow(body, controller, { panels: [{ id: 'library', label: 'Library', win }] });
  const row = body.querySelector('.bar');
  expect(row).not.toBeNull();
  for (const selector of ['[data-cmd=play]', '[data-cmd=repeat]', '[data-part=mute]', '[data-part=volume]', '[data-part=level]', '[data-toggle]']) {
    expect(row.querySelector(selector), selector).not.toBeNull();
  }
});
