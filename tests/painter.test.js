import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createPet } from '../src/mascot/pet.js';

const song = (id) => ({ uri: `youtube:${id}`, title: id, imageUrl: `https://i/${id}` });
const [a, b] = [song('a'), song('b')];

let windowEl, pet, next, clock, ink;

function rect(el, x, y, width, height) {
  el.getBoundingClientRect = () => ({ left: x, top: y, right: x + width, bottom: y + height, width, height, x, y });
}

function build(options) {
  document.body.innerHTML = `
    <section class="window"><header class="window-title">Tapedeck</header><div class="window-body">
      <div class="now"><img><div class="display"><div class="readout"></div></div></div></div></section>`;
  windowEl = document.querySelector('.window');
  next = null;
  clock = 0;
  pet = createPet(windowEl, {
    root: document.createElement('div'), frame: (fn) => { next = fn; return 1; }, cancel: () => { next = null; },
    picture: () => ({ complete: true, naturalWidth: 96, naturalHeight: 96 }), ...options,
  });
  Object.defineProperty(windowEl, 'clientWidth', { value: 496 });
  rect(windowEl, 0, 0, 500, 200);
  rect(windowEl.querySelector('.window-title'), 0, 0, 496, 28);
  rect(windowEl.querySelector('.pet-lane'), 100, 5, 0, 18);
  rect(windowEl.querySelector('.now'), 6, 34, 484, 104);
  rect(windowEl.querySelector('img'), 6, 34, 96, 96);
  rect(windowEl.querySelector('.display'), 108, 34, 382, 104);
  rect(windowEl.querySelector('.readout'), 114, 40, 288, 90);
}

const $ = (selector) => windowEl.querySelector(selector);
const visible = (selector) => $(selector).style.display !== 'none';
// Moves its clock on, for as long as it asks for more.
const run = (seconds) => {
  for (let i = 0; i <= seconds * 20 && next; i++) {
    const frame = next;
    next = null;
    frame(clock += 50);
  }
};
const has = (name) => windowEl.classList.contains(name);
const poses = () => [...windowEl.querySelectorAll('.pet g')].filter((g) => g.style.display !== 'none').map((g) => g.dataset.pose);

beforeEach(() => {
  ink = { drawImage: vi.fn() };
  const context = new Proxy(ink, { get: (o, key) => o[key] ?? (() => {}), set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  build();
});
afterEach(() => {
  pet.destroy();
  vi.restoreAllMocks();
});

test('it goes down and paints as much as the song has loaded, also with no music', () => {
  pet.setLoading(a, 12, null);
  expect(next).not.toBeNull();
  run(3);
  expect(visible('.art')).toBe(true);
  expect(visible('.beret')).toBe(true);
  expect(pet.painted).toBeCloseTo(0.12, 1);
  pet.setLoading(a, 60, null);
  run(3);
  expect(pet.painted).toBeCloseTo(0.6, 1);
  // The estimate starts again when the song is asked for again: paint stays.
  pet.setLoading(a, 5, null);
  run(1);
  expect(pet.painted).toBeCloseTo(0.6, 1);
  expect(poses()).toHaveLength(1);
});

test('the song arrives: it finishes, hangs the cover and goes home', () => {
  pet.setLoading(a, 50, b);
  run(3);
  pet.setLoading(null, null, a);
  pet.setPlaying(true);
  // The new cover waits behind the old one until it is hung.
  expect(has('hanging')).toBe(true);
  run(1);
  expect(pet.painted).toBe(1);
  run(4.5);
  expect(has('hanging')).toBe(false);
  expect(has('easel-up')).toBe(false);
  for (const thing of ['.art', '.beret', '.brush', '.easel']) expect(visible(thing), thing).toBe(false);
});

test('a song that arrives paused: it hangs the cover, then sleeps', () => {
  pet.setLoading(a, 50, null);
  run(2);
  pet.setLoading(null, null, a);
  run(6);
  expect(next).toBeNull();
  expect(poses()).toEqual(['sleep']);
  expect(has('hanging')).toBe(false);
});

test('another song on its way: a clean canvas, and the other is thrown away', () => {
  pet.setLoading(a, 80, null);
  run(4);
  pet.setLoading(b, 0, null);
  run(0.1);
  expect(pet.painted).toBeLessThan(0.05);
  expect(visible('.junk')).toBe(true);
  run(2);
  expect(visible('.junk')).toBe(false);
  expect(visible('.art')).toBe(true);
});

test('nothing more is on its way: it drops the canvas and goes home, with nothing hung', () => {
  pet.setLoading(a, 50, b);
  run(3);
  pet.setLoading(null, null, b);
  run(0.1);
  expect(has('hanging')).toBe(false);
  expect(visible('.art')).toBe(false);
  run(2);
  expect(poses()).toEqual(['sleep']);
});

test('the next song already plays, or another player is on show: it stops at once', () => {
  pet.setLoading(a, 50, null);
  run(3);
  pet.setLoading(null, null, a);
  run(0.5);
  pet.setLoading(null, null, b);
  expect(has('hanging')).toBe(false);
  pet.setLoading(a, 50, null);
  run(3);
  rect($('.now'), 0, 0, 0, 0);
  run(0.1);
  expect(visible('.art')).toBe(false);
});

test('out of sight when the song arrives: the cover is simply there', () => {
  pet.setLoading(a, 50, null);
  run(1);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  pet.setLoading(null, null, a);
  expect(has('hanging')).toBe(false);
  expect(visible('.art')).toBe(false);
});

test('a new song while the last one is being hung', () => {
  pet.setLoading(a, 50, null);
  run(3);
  pet.setLoading(null, null, a);
  run(2);
  pet.setLoading(b, 5, a);
  expect(has('hanging')).toBe(false);
  run(3);
  expect(pet.painted).toBeCloseTo(0.05, 1);
  pet.setLoading(null, null, b);
  run(6);
  expect(visible('.art')).toBe(false);
});

describe('with the window rolled up', () => {
  beforeEach(() => {
    windowEl.classList.add('collapsed');
    rect($('.now'), 0, 0, 0, 0);
  });

  test('it paints a tiny one in the title bar, which goes when it is done', () => {
    pet.setLoading(a, 50, null);
    run(3);
    expect(visible('.art')).toBe(true);
    expect(visible('.easel')).toBe(false);
    expect($('.art').style.transform).toMatch(/scale\(0\.2/);
    pet.setLoading(null, null, a);
    run(3);
    expect(visible('.art')).toBe(false);
    expect(has('hanging')).toBe(false);
  });
});

test('rolled up while it carries the painting: the cover is simply there', () => {
  pet.setLoading(a, 50, null);
  run(3);
  pet.setLoading(null, null, a);
  run(1.2);
  windowEl.classList.add('collapsed');
  rect($('.now'), 0, 0, 0, 0);
  run(0.1);
  expect(has('hanging')).toBe(false);
  expect(visible('.art')).toBe(false);
});

test('with reduced motion the pet stands still while the painting fills in', () => {
  pet.destroy();
  build({ reducedMotion: true });
  pet.setLoading(a, 40, null);
  expect(next).toBeNull();
  expect(visible('.art')).toBe(true);
  expect(pet.painted).toBeCloseTo(0.4, 2);
  const at = $('.pet').style.transform;
  pet.setLoading(a, 70, null);
  expect(pet.painted).toBeCloseTo(0.7, 2);
  expect($('.pet').style.transform).toBe(at);
  expect(poses()).toEqual(['stand']);
  pet.setLoading(null, null, a);
  expect(visible('.art')).toBe(false);
  expect(has('hanging')).toBe(false);
});

test('a cover that never comes does not stop it', () => {
  pet.destroy();
  build({ picture: () => ({ complete: true, naturalWidth: 0, naturalHeight: 0 }) });
  pet.setLoading(a, 50, null);
  run(3);
  pet.setLoading(null, null, a);
  run(6);
  expect(ink.drawImage).not.toHaveBeenCalled();
  expect(visible('.art')).toBe(false);
});
