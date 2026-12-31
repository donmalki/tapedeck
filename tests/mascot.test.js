import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ACTIVE, createPet, LASTS, REST } from '../src/mascot/pet.js';

let windowEl, root, pet, frames;

// jsdom lays nothing out: these are the boxes the scenes ask about.
function rect(el, x, y, width, height) {
  el.getBoundingClientRect = () => ({ left: x, top: y, right: x + width, bottom: y + height, width, height, x, y });
}

function build({ bars = true, ...options } = {}) {
  document.body.innerHTML = `
    <section class="window"><header class="window-title">Tapedeck</header><div class="window-body">
      ${bars ? `<div class="bars">${'<span></span>'.repeat(16)}</div>` : ''}
    </div></section>`;
  windowEl = document.querySelector('.window');
  root = document.createElement('div');
  frames = [];
  pet = createPet(windowEl, { root, frame: (fn) => frames.push(fn), cancel: () => {}, ...options });
  Object.defineProperty(windowEl, 'clientWidth', { value: 496 });
  rect(windowEl, 0, 0, 500, 200);
  rect(windowEl.querySelector('.window-title'), 0, 0, 496, 28);
  rect(windowEl.querySelector('.pet-lane'), 170, 5, 0, 18);
  if (bars) {
    rect(windowEl.querySelector('.bars'), 120, 100, 110, 28);
    [...windowEl.querySelectorAll('.bars span')].forEach((bar, i) => rect(bar, 120 + i * 7, 108, 5, 20));
  }
}

const $ = (selector) => windowEl.querySelector(selector);
const shown = () => [...windowEl.querySelectorAll('.pet g')].filter((g) => g.style.display !== 'none').map((g) => g.dataset.pose);
const visible = (selector) => $(selector).style.display !== 'none';
const run = (seconds) => { for (let i = 0; i < seconds * 20; i++) pet.update(0.05); };

beforeEach(() => build());
afterEach(() => pet.destroy());

test('it is drawn over the window, out of the way of the pointer and of screen readers', () => {
  expect($('.pet-stage').getAttribute('aria-hidden')).toBe('true');
  expect(windowEl.classList.contains('with-pet')).toBe(true);
});

describe('without music', () => {
  test('it sleeps and nothing runs', () => {
    expect(shown()).toEqual(['sleep']);
    expect(visible('.zzz')).toBe(true);
    expect(frames).toHaveLength(0);
  });

  test('stopping the music puts the props away', () => {
    pet.setPlaying(true);
    pet.start('sunset');
    run(3);
    pet.setPlaying(false);
    expect(shown()).toEqual(['sleep']);
    expect(visible('.sky')).toBe(false);
  });
});

test('music sets it going, once', () => {
  pet.setPlaying(true);
  pet.setPlaying(true);
  expect(frames).toHaveLength(1);
});

test('with reduced motion it stays still', () => {
  pet.destroy();
  build({ reducedMotion: true });
  pet.setPlaying(true);
  expect(frames).toHaveLength(0);
  expect(shown()).toEqual(['stand']);
});

describe('what it does', () => {
  beforeEach(() => pet.setPlaying(true));

  test('rest lasts longer than activity', () => {
    const timed = (names) => names.map((name) => LASTS[name]).filter(Boolean);
    expect(Math.min(...timed(REST))).toBeGreaterThan(Math.max(...timed(ACTIVE)));
  });

  test('rest and activity take turns, each group going round before repeating', () => {
    const seen = [pet.action];
    for (let i = 0; i < 8000 && seen.length < 29; i++) {
      pet.update(0.2);
      if (pet.action !== seen.at(-1)) seen.push(pet.action);
    }
    seen.slice(1).forEach((name, i) => expect(REST.includes(name), seen.join()).toBe(!REST.includes(seen[i])));
    const rests = seen.slice(1).filter((name) => REST.includes(name));
    expect(new Set(rests.slice(0, REST.length)).size).toBe(REST.length);
    const actives = seen.slice(1).filter((name) => ACTIVE.includes(name));
    expect(new Set(actives.slice(0, ACTIVE.length)).size).toBe(ACTIVE.length);
  });

  test.each([...REST, ...ACTIVE])('%s shows one pose at all times and comes to an end', (name) => {
    pet.start(name);
    for (let i = 0; i < 800 && pet.action === name; i++) {
      pet.update(0.05);
      expect(shown()).toHaveLength(1);
    }
    expect(pet.action).not.toBe(name);
  });

  test('a new action clears what the last one put out', () => {
    pet.start('bathe');
    run(1);
    expect(visible('.pool')).toBe(true);
    pet.start('idle');
    run(0.1);
    expect(visible('.pool')).toBe(false);
  });
});

describe('on the wave of the music', () => {
  const wave = (on) => $('.bars').classList.toggle('wave', on);

  test('it goes surfing as soon as the wave shows, and comes back', () => {
    pet.setPlaying(true);
    run(1);
    expect(visible('.board')).toBe(false);
    wave(true);
    run(0.1);
    expect(pet.action).toBe('surf');
    let boards = 0;
    for (let i = 0; i < 800 && pet.action === 'surf'; i++) {
      pet.update(0.05);
      expect(shown()).toHaveLength(1);
      expect($('.pet').style.transform).not.toContain('NaN');
      boards += visible('.board');
    }
    expect(boards).toBeGreaterThan(200);
    expect(pet.action).not.toBe('surf');
    expect(visible('.board')).toBe(false);
  });

  test('it surfs where it would have climbed down to the bars', () => {
    pet.setPlaying(true);
    pet.start('ride');
    expect(pet.action).toBe('ride');
    wave(true);
    pet.start('ride');
    expect(pet.action).toBe('surf');
  });

  test('when the bars come back it leaves the water', () => {
    pet.setPlaying(true);
    wave(true);
    pet.start('ride');
    run(8);
    expect(pet.action).toBe('surf');
    wave(false);
    run(3);
    expect(pet.action).not.toBe('surf');
  });
});

test('with no bars to climb down to, it does something else', () => {
  pet.destroy();
  build({ bars: false });
  pet.setPlaying(true);
  pet.start('ride');
  expect(pet.action).not.toBe('ride');
});

test('a new skin brings its own mascot', async () => {
  const drawing = () => $('.pet').innerHTML;
  const frog = drawing();
  root.dataset.mascot = 'llama';
  await Promise.resolve();
  expect(drawing()).not.toBe(frog);
  expect(shown()).toEqual(['sleep']);
});

test('destroy takes it off the window', () => {
  pet.destroy();
  expect($('.pet-stage')).toBeNull();
  expect($('.pet-lane')).toBeNull();
});
