import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { bars } from '../src/ui/bars.js';
import { visualize, waveAt } from '../src/ui/visualizer.js';
import { createSound } from '../src/youtube/sound.js';

let el, frames, sound, view, show;

// Runs the frame that was asked for, at this time.
const frame = (now) => frames.splice(0).forEach((run) => run(now));

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (run) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
  el = bars();
  sound = { bands: vi.fn((count) => Array(count).fill(0.5)), wave: vi.fn(() => null), rest: vi.fn() };
  view = visualize(el, sound);
  show = view.setPlaying;
});

afterEach(() => vi.unstubAllGlobals());

describe('the visualizer', () => {
  test('makes the bars as tall as the sound, only while it plays', () => {
    expect(frames).toHaveLength(0);
    show(true);
    frame(100);
    expect(el.classList.contains('live')).toBe(true);
    expect(el.firstElementChild.style.transform).toBe('scaleY(0.500)');
    show(false);
    expect(frames).toHaveLength(0);
    expect(sound.rest).toHaveBeenCalled();
  });

  test('leaves the ornament going when the sound cannot be read', () => {
    sound.bands.mockReturnValue(null);
    show(true);
    frame(100);
    expect(el.classList.contains('live')).toBe(false);
  });

  test('stays still for reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    view = visualize(el, sound);
    expect(view.button.disabled).toBe(true);
    view.setPlaying(true);
    frame(100);
    expect(sound.bands).not.toHaveBeenCalled();
    expect(el.classList.contains('live')).toBe(false);
  });

  test('starts with the view that was chosen, and tells of a change', () => {
    const onChange = vi.fn();
    const { button } = visualize(el, sound, { wave: true, onChange });
    expect(button.getAttribute('aria-label')).toBe('Show the bars');
    button.click();
    expect(onChange).toHaveBeenCalledWith(false);
    expect(button.getAttribute('aria-label')).toBe('Show the wave');
  });

  test('with no wave drawn, its height is the middle', () => {
    Object.defineProperty(el, 'clientHeight', { value: 28 });
    expect(waveAt(el, 40)).toBe(14);
  });

  test('its button asks for the wave instead', () => {
    show(true);
    view.button.click();
    frame(100);
    expect(sound.wave).toHaveBeenCalled();
    expect(sound.bands).not.toHaveBeenCalled();
  });
});

test('without a way to copy the audio there is nothing to read', () => {
  const reader = createSound(document.createElement('audio'));
  expect(reader.bands(16)).toBeNull();
  expect(reader.wave()).toBeNull();
  expect(() => reader.rest()).not.toThrow();
});
