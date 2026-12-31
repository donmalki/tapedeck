import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { loadSkin } from '../src/skins/loader.js';
import { CAST, DEFAULT_MASCOT, PROPS } from '../src/mascot/cast.js';

const read = (path) => JSON.parse(readFileSync(`public/skins/${path}`, 'utf8'));
const skins = read('index.json');
const mascotOf = (skin) => read(`${skin}/skin.json`).mascot ?? DEFAULT_MASCOT;

function contrast(a, b) {
  const luminance = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// Every pose a scene asks for. Others fall back to these.
const POSES = ['stand', 'walk', 'walk2', 'dance', 'dance2', 'eat', 'sleep', 'meditate', 'sit', 'climb', 'climb2',
  'look_left', 'look_right', 'look_up', 'look_down'];

test('each skin has a mascot of its own', () => {
  const chosen = skins.map(mascotOf);
  expect(chosen.filter((name) => !(name in CAST))).toEqual([]);
  expect(new Set(chosen).size).toBe(skins.length);
});

describe.each(Object.keys(CAST))('%s', (name) => {
  const { poses, palette, food } = CAST[name];

  test('has every pose, 16 by 16, in colors of its palette', () => {
    // The llama dances with stand and bob.
    for (const pose of POSES.filter((each) => name !== 'llama' || !each.startsWith('dance'))) {
      expect(poses[pose], pose).toHaveLength(16);
      for (const row of poses[pose]) {
        expect(row, pose).toHaveLength(16);
        for (const key of row.replaceAll('.', '')) expect(palette[key], `${pose}: ${key}`).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  test('has something to eat', () => {
    expect(PROPS[food]).toBeDefined();
  });

  // Open against shut, on the same face.
  test('has eyes that can be seen', () => {
    const differences = poses.stand.flatMap((row, y) => [...row].map((key, x) => [key, poses.sleep[y][x]]))
      .filter(([open, shut]) => open !== shut && open !== '.' && shut !== '.')
      .map(([open, shut]) => contrast(palette[open], palette[shut]));
    expect(Math.max(0, ...differences)).toBeGreaterThanOrEqual(3);
  });

  // The llama is seen from the side.
  test.runIf(name !== 'llama')('shows no face from behind', () => {
    for (const pose of ['sit', 'climb', 'climb2']) {
      // White, beak, visor and skin are what faces are made of here.
      expect(poses[pose].slice(2, 9).join(''), pose).not.toMatch(name === 'fairy' || name === 'dreamer' ? /[fe]/ : /[wbvse]/);
    }
  });

  test('looks somewhere else when it looks around', () => {
    for (const pose of ['look_right', 'look_up', 'look_down']) expect(poses[pose], pose).not.toEqual(poses.stand);
  });
});

test('the Matrix cat never takes its glasses off, and their shine goes out when it sleeps', () => {
  const { poses } = CAST.neocat;
  for (const pose of ['stand', 'walk', 'dance', 'eat', 'sleep', 'look_left', 'look_right', 'look_up', 'look_down']) {
    expect(poses[pose].join('').match(/g/g)?.length, pose).toBeGreaterThanOrEqual(16);
  }
  expect(poses.stand.join('')).toContain('w');
  expect(poses.sleep.join('')).not.toContain('w');
});

// The outline is what tells the shape apart from the title bar behind it.
describe('every mascot can be seen on its skin', () => {
  test.each(skins)('%s', (skin) => {
    const { colors } = read(`${skin}/skin.json`);
    const { palette } = CAST[mascotOf(skin)];
    // Either the outline or the body stands out from the bar.
    expect(Math.max(contrast(palette.o, colors.display), contrast(palette.f, colors.display))).toBeGreaterThanOrEqual(3);
  });
});

test('a skin says which mascot it has, by a plain name', async () => {
  const skinOf = (mascot) => loadSkin('mine', async () => ({ ok: true, status: 200, json: async () => ({ mascot }) }));
  expect((await skinOf('llama')).mascot).toBe('llama');
  for (const bad of ['../x', 'a b', 7, null, ['llama']]) expect((await skinOf(bad)).mascot, String(bad)).toBeUndefined();
});
