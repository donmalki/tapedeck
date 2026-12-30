import { existsSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { applySkin, createSkins, DEFAULT_SKIN, loadSkin } from '../src/skins/loader.js';

const amber = {
  name: 'Amber',
  colors: { bg: '#111111', panel: '#222222', text: '#eeeeee', accent: '#ffaa00', display: '#000000' },
  font: '"Trebuchet MS", sans-serif',
  images: {},
};

const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
const notJson = () => ({ ok: true, status: 200, json: async () => JSON.parse('<!doctype html>') });

// Serves the given files by URL; anything else is a 404.
const server = (files) => vi.fn(async (url) => (url in files ? reply(files[url]) : reply({}, 404)));
const skinServer = (skin, id = 'mine') => server({ [`/skins/${id}/skin.json`]: skin });

const PROPERTIES = ['--bg', '--panel', '--text', '--accent', '--display', '--font', '--titlebar-image', '--background-image', '--panel-image'];

describe('loadSkin', () => {
  test('a valid skin is read from its folder', async () => {
    const fetch = skinServer({ ...amber, images: { titlebar: 'bar.png', background: 'wall-2.v1.JPG' } });
    expect(await loadSkin('mine', fetch)).toEqual({
      ...amber,
      images: { titlebar: '/skins/mine/bar.png', background: '/skins/mine/wall-2.v1.JPG' },
    });
    expect(fetch.mock.calls).toEqual([['/skins/mine/skin.json']]);
  });

  test('missing skin falls back to defaults', async () => {
    expect(await loadSkin('nope', server({}))).toEqual(DEFAULT_SKIN);
  });

  test.each([
    ['malformed JSON', async () => notJson()],
    ['a failed request', async () => { throw new TypeError('offline'); }],
    ['JSON that is null', async () => reply(null)],
  ])('%s falls back to defaults', async (name, fetch) => {
    expect(await loadSkin('bad', fetch)).toEqual(DEFAULT_SKIN);
  });

  test('what is missing is taken from the defaults', async () => {
    const skin = await loadSkin('mine', skinServer({ colors: { accent: '#ff0000' } }));
    expect(skin).toEqual({ ...DEFAULT_SKIN, name: 'mine', colors: { ...DEFAULT_SKIN.colors, accent: '#ff0000' } });
  });

  test('changing a loaded skin does not change the defaults', async () => {
    const skin = await loadSkin('nope', server({}));
    skin.colors.accent = '#123456';
    skin.images.background = 'x';
    expect((await loadSkin('nope', server({}))).colors.accent).toBe(DEFAULT_SKIN.colors.accent);
    expect(DEFAULT_SKIN.images).toEqual({});
  });

  test('invalid color and outside image path are dropped', async () => {
    const skin = await loadSkin('mine', skinServer({ ...amber, colors: { ...amber.colors, accent: 'red;}' }, images: { background: '../x.png' } }));
    expect(skin.colors.accent).toBe(DEFAULT_SKIN.colors.accent);
    expect(skin.colors.bg).toBe(amber.colors.bg);
    expect(skin.images.background).toBeUndefined();
  });

  test.each([
    'red', '#fff', '#12345g', '#1234567', ' #123456', '#123456\n', 'url(https://example.com/a)', 'var(--x)', ['#123456'], 7, null,
  ])('the color %j is refused', async (value) => {
    const skin = await loadSkin('mine', skinServer({ colors: { bg: value } }));
    expect(skin.colors.bg).toBe(DEFAULT_SKIN.colors.bg);
  });

  test.each([
    'url(https://example.com/f)', 'Arial; background: url(//example.com/a)', 'x}@import "//example.com/a.css";', 'var(--accent)',
    'image-set("//example.com/a.png" 1x)', 'Arial\\, serif', '"unclosed', 'Arial,', '', 12, ['serif'],
  ])('the font %j is refused', async (font) => {
    expect((await loadSkin('mine', skinServer({ font }))).font).toBe(DEFAULT_SKIN.font);
  });

  test.each([
    'serif', 'Tahoma, Verdana, sans-serif', "'Courier New', monospace", '"Lucida Console",Consolas,monospace', '-apple-system, system-ui',
  ])('the font %j is accepted', async (font) => {
    expect((await loadSkin('mine', skinServer({ font }))).font).toBe(font);
  });

  test.each([
    'https://example.com/a.png', '//example.com/a.png', '/a.png', 'sub/a.png', '..\\a.png', '%2e%2e%2fa.png', 'data:image/png;base64,AA',
    'a.png") , url("//example.com/b.png', 'a b.png', '.png', '..', 'a.css', 'a.png?x', 'a.png\n', ['a.png'],
  ])('the image name %j is dropped', async (file) => {
    const skin = await loadSkin('mine', skinServer({ images: { titlebar: file, background: file } }));
    expect(skin.images).toEqual({});
  });

  test.each(['', '..', '../x', 'a/b', '//example.com', 'a?b', 'a#b', '%2e%2e', null])('the id %j is never requested', async (id) => {
    const fetch = vi.fn();
    expect(await loadSkin(id, fetch)).toEqual(DEFAULT_SKIN);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('applySkin', () => {
  let root;
  const values = () => Object.fromEntries(PROPERTIES.map((name) => [name, root.style.getPropertyValue(name)]));

  beforeEach(() => { root = document.createElement('div'); });

  test('colors, font and images become custom properties', () => {
    applySkin({ ...amber, images: { titlebar: '/skins/a/bar.png', background: '/skins/a/bg.png' } }, root);
    expect(values()).toEqual({
      '--bg': '#111111',
      '--panel': '#222222',
      '--text': '#eeeeee',
      '--accent': '#ffaa00',
      '--display': '#000000',
      '--font': '"Trebuchet MS", sans-serif',
      '--titlebar-image': 'url("/skins/a/bar.png")',
      '--background-image': 'url("/skins/a/bg.png")',
      '--panel-image': '',
    });
  });

  test('a window texture, flat frames and a light scheme are applied, and removed again', () => {
    applySkin({ ...amber, images: { panel: '/skins/a/p.svg' }, frame: 'flat', scheme: 'light' }, root);
    expect(values()['--panel-image']).toBe('url("/skins/a/p.svg")');
    expect(root.dataset.frame).toBe('flat');
    expect(root.dataset.scheme).toBe('light');
    applySkin(amber, root);
    expect(values()['--panel-image']).toBe('');
    expect(root.hasAttribute('data-frame')).toBe(false);
    expect(root.hasAttribute('data-scheme')).toBe(false);
  });

  test('images of the previous skin are removed', () => {
    applySkin({ ...amber, images: { titlebar: '/skins/a/bar.png', background: '/skins/a/bg.png' } }, root);
    applySkin(amber, root);
    expect(values()['--titlebar-image']).toBe('');
    expect(values()['--background-image']).toBe('');
  });

  test('values the new skin does not set are removed', () => {
    applySkin(amber, root);
    applySkin({ colors: { bg: '#333333' }, images: {} }, root);
    expect(values()).toEqual({ ...Object.fromEntries(PROPERTIES.map((name) => [name, ''])), '--bg': '#333333' });
  });
});

describe('createSkins', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  const files = {
    '/skins/index.json': ['classic', 'amber', 'midnight'],
    '/skins/classic/skin.json': DEFAULT_SKIN,
    '/skins/amber/skin.json': amber,
    '/skins/midnight/skin.json': { name: 'Midnight', colors: { accent: '#00ffff' } },
  };
  let storage, root;

  function fakeStorage() {
    const items = new Map();
    return {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => items.set(key, String(value)),
    };
  }

  const accent = () => root.style.getPropertyValue('--accent');

  async function open(fetch = server(files)) {
    const skins = createSkins({ storage, fetch, root });
    await settle();
    return skins;
  }

  beforeEach(() => {
    storage = fakeStorage();
    root = document.createElement('div');
  });

  test('lists the skins by name and starts on the default one', async () => {
    const skins = await open();
    expect(await skins.list).toEqual([
      { id: 'classic', name: 'Classic' }, { id: 'amber', name: 'Amber' }, { id: 'midnight', name: 'Midnight' },
    ]);
    expect(skins.current()).toBe('classic');
    expect(accent()).toBe(DEFAULT_SKIN.colors.accent);
  });

  test('a choice is applied and remembered', async () => {
    const skins = await open();
    await skins.choose('amber');
    expect(accent()).toBe('#ffaa00');
    expect(storage.getItem('tapedeck.skin')).toBe('amber');
    expect(skins.current()).toBe('amber');

    root = document.createElement('div');
    expect((await open()).current()).toBe('amber');
    expect(accent()).toBe('#ffaa00');
  });

  test('a stored id that no longer exists falls back to the default', async () => {
    storage.setItem('tapedeck.skin', 'gone');
    const fetch = server(files);
    const skins = await open(fetch);
    expect(skins.current()).toBe('classic');
    expect(accent()).toBe(DEFAULT_SKIN.colors.accent);
    expect(fetch.mock.calls.flat()).not.toContain('/skins/gone/skin.json');
  });

  test.each([
    ['is missing', () => reply({}, 404)],
    ['is not JSON', notJson],
    ['is not a list', () => reply({ skins: 'amber' })],
  ])('when the index %s only the default is offered', async (name, index) => {
    storage.setItem('tapedeck.skin', 'amber');
    const serve = server(files);
    const skins = await open(async (url) => (url === '/skins/index.json' ? index() : serve(url)));
    expect(await skins.list).toEqual([{ id: 'classic', name: 'Classic' }]);
    expect(accent()).toBe(DEFAULT_SKIN.colors.accent);
    // The choice is kept for when the index is back.
    expect(storage.getItem('tapedeck.skin')).toBe('amber');
  });

  test('unusable index entries are skipped, and the default is always offered', async () => {
    const skins = await open(server({ ...files, '/skins/index.json': ['amber', '../x', 4, 'amber'] }));
    expect((await skins.list).map(({ id }) => id)).toEqual(['classic', 'amber']);
  });

  test('a skin that fails to load is listed by id and shows the defaults', async () => {
    const serve = server({ ...files, '/skins/index.json': ['classic', 'amber', 'broken'] });
    const skins = await open(serve);
    expect((await skins.list).at(-1)).toEqual({ id: 'broken', name: 'broken' });
    await skins.choose('amber');
    await skins.choose('broken');
    expect(accent()).toBe(DEFAULT_SKIN.colors.accent);
  });

  test('a slow earlier skin does not overwrite a newer choice', async () => {
    const serve = server(files);
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let hold = false;
    const skins = await open(async (url) => {
      if (hold && url === '/skins/amber/skin.json') await held;
      return serve(url);
    });
    hold = true;
    const slow = skins.choose('amber');
    await skins.choose('midnight');
    release();
    await slow;
    expect(accent()).toBe('#00ffff');
    expect(storage.getItem('tapedeck.skin')).toBe('midnight');
  });

  test('storage that refuses reads still offers the skins, on the default one', async () => {
    storage.getItem = () => { throw new DOMException('denied', 'SecurityError'); };
    const skins = await open();
    expect((await skins.list).map(({ id }) => id)).toEqual(['classic', 'amber', 'midnight']);
    expect(accent()).toBe(DEFAULT_SKIN.colors.accent);
  });

  test('storage that refuses writes does not stop the switch', async () => {
    storage.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    const skins = await open();
    await skins.choose('amber');
    expect(accent()).toBe('#ffaa00');
    expect(skins.current()).toBe('amber');
  });
});

describe('shipped skins', () => {
  const read = (path) => JSON.parse(readFileSync(`public/skins/${path}`, 'utf8'));
  const ids = [
    'classic', 'amber', 'midnight', 'matrix', 'futurist', 'impressionist', 'brutalist',
    'hellenic', 'al-andalus', 'andean', 'ukiyo-e', 'gothic', 'art-nouveau', 'bauhaus', 'magical-realism', 'tropicalia', 'afrofuturism',
  ];

  // WCAG relative luminance and contrast ratio.
  const luminance = (color) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (light + 0.05) / (dark + 0.05);
  };

  test('the index lists them', () => {
    expect(read('index.json')).toEqual(ids);
  });

  test.each(ids)('%s is accepted as written, and its images are there', async (id) => {
    const file = read(`${id}/skin.json`);
    const images = Object.fromEntries(Object.entries(file.images).map(([slot, name]) => [slot, `/skins/${id}/${name}`]));
    expect(await loadSkin(id, skinServer(file, id))).toEqual({ ...file, images });
    for (const path of Object.values(images)) expect(existsSync(`public${path}`), path).toBe(true);
  });

  // Every foreground and background pair that styles.css puts together.
  test.each(ids)('%s is readable on every surface', (id) => {
    const { colors } = read(`${id}/skin.json`);
    for (const [fore, back] of [['accent', 'display'], ['accent', 'panel'], ['text', 'panel'], ['text', 'bg'], ['accent', 'bg']]) {
      expect(contrast(colors[fore], colors[back]), `${fore} on ${back}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('they all differ', () => {
    expect(new Set(ids.map((id) => read(`${id}/skin.json`).colors.accent)).size).toBe(ids.length);
  });

  test('classic, the defaults and the stylesheet agree', () => {
    expect(read('classic/skin.json')).toEqual(DEFAULT_SKIN);
    const css = readFileSync('src/styles.css', 'utf8');
    for (const [key, value] of Object.entries({ ...DEFAULT_SKIN.colors, font: DEFAULT_SKIN.font })) {
      expect(css).toContain(`--${key}: ${value};`);
    }
  });
});

describe('window texture, frame and scheme', () => {
  test('are read from the skin', async () => {
    const skin = await loadSkin('mine', skinServer({ images: { panel: 'p.svg' }, frame: 'flat', scheme: 'light' }));
    expect(skin.images).toEqual({ panel: '/skins/mine/p.svg' });
    expect(skin.frame).toBe('flat');
    expect(skin.scheme).toBe('light');
  });

  test.each(['dotted', 'url(//example.com/a)', 1, null, ['flat']])('%j is neither a frame nor a scheme', async (value) => {
    const skin = await loadSkin('mine', skinServer({ frame: value, scheme: value }));
    expect(skin.frame).toBeUndefined();
    expect(skin.scheme).toBeUndefined();
  });
});

describe('a band under the title', () => {
  test('is asked for by the skin, and removed by the next one', async () => {
    const skin = await loadSkin('mine', skinServer({ band: true, images: { titlebar: 'b.svg' } }));
    expect(skin.band).toBe(true);
    const root = document.createElement('div');
    applySkin(skin, root);
    expect(root.hasAttribute('data-band')).toBe(true);
    applySkin(amber, root);
    expect(root.hasAttribute('data-band')).toBe(false);
  });

  test.each(['true', 1, null, 'no'])('%j does not ask for one', async (band) => {
    expect((await loadSkin('mine', skinServer({ band }))).band).toBeUndefined();
  });

  // Drawings made for a band would otherwise run behind the letters.
  test.each([
    'hellenic', 'al-andalus', 'andean', 'ukiyo-e', 'gothic', 'art-nouveau', 'bauhaus', 'magical-realism', 'tropicalia', 'afrofuturism',
  ])('%s has one, as high as its drawing', (id) => {
    expect(JSON.parse(readFileSync(`public/skins/${id}/skin.json`, 'utf8')).band).toBe(true);
    expect(readFileSync(`public/skins/${id}/titlebar.svg`, 'utf8')).toContain('height="8"');
  });
});
