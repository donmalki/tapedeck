import { describe, expect, test, vi } from 'vitest';
import { buildServiceWorker } from '../src/shell/service-worker.js';
import { fitWindow, isApp } from '../src/shell/fit.js';

const ORIGIN = 'http://127.0.0.1:47123';

// Runs the worker source against fakes of the few things it touches.
function startWorker({ files = ['/index.html', '/assets/app.js'], existing = [] } = {}) {
  const handlers = {};
  const stores = new Map(existing.map((name) => [name, new Map()]));
  const caches = {
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        put: async (path, response) => void store.set(path, response),
        match: async (path) => store.get(path),
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };
  const fetch = vi.fn(async (path) => ({ ok: true, path }));
  const self = {
    location: { origin: ORIGIN },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn() },
    addEventListener: (type, handler) => { handlers[type] = handler; },
  };
  new Function('self', 'caches', 'fetch', buildServiceWorker({ files, version: 'v2' }))(self, caches, fetch);

  const lifecycle = async (type) => {
    let done;
    handlers[type]({ waitUntil: (promise) => { done = promise; } });
    await done;
  };
  const dispatch = (url, { mode = 'no-cors', method = 'GET' } = {}) => {
    const respondWith = vi.fn();
    handlers.fetch({ request: { url: new URL(url, ORIGIN).href, mode, method }, respondWith });
    return respondWith;
  };
  return { stores, fetch, self, lifecycle, dispatch };
}

describe('service worker', () => {
  test('installing keeps every file, fetched past the HTTP cache', async () => {
    const sw = startWorker();
    await sw.lifecycle('install');
    expect([...sw.stores.get('tapedeck-v2').keys()]).toEqual(['/index.html', '/assets/app.js']);
    expect(sw.fetch).toHaveBeenCalledWith('/index.html', { cache: 'reload' });
  });

  test('a file that cannot be fetched fails the install', async () => {
    const sw = startWorker();
    sw.fetch.mockResolvedValue({ ok: false });
    await expect(sw.lifecycle('install')).rejects.toThrow();
  });

  test('serves the kept page for any navigation, including the callback', async () => {
    const sw = startWorker();
    await sw.lifecycle('install');
    const respondWith = sw.dispatch('/callback?code=x', { mode: 'navigate' });
    expect(await respondWith.mock.calls[0][0]).toEqual({ ok: true, path: '/index.html' });
  });

  test('serves a kept file without the network', async () => {
    const sw = startWorker();
    await sw.lifecycle('install');
    sw.fetch.mockClear();
    const respondWith = sw.dispatch('/assets/app.js');
    expect(await respondWith.mock.calls[0][0]).toEqual({ ok: true, path: '/assets/app.js' });
    expect(sw.fetch).not.toHaveBeenCalled();
  });

  test('leaves Spotify, other files and writes alone', () => {
    const sw = startWorker();
    expect(sw.dispatch('https://api.spotify.com/v1/me')).not.toHaveBeenCalled();
    expect(sw.dispatch('https://sdk.scdn.co/spotify-player.js')).not.toHaveBeenCalled();
    expect(sw.dispatch('/not-kept.png')).not.toHaveBeenCalled();
    expect(sw.dispatch('/assets/app.js', { method: 'POST' })).not.toHaveBeenCalled();
  });

  test('activating removes older Tapedeck caches and nothing else', async () => {
    const sw = startWorker({ existing: ['tapedeck-v1', 'another-app'] });
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
    expect([...sw.stores.keys()].sort()).toEqual(['another-app', 'tapedeck-v2']);
  });
});

describe('window fitting', () => {
  const fakeWindow = () => ({
    innerWidth: 500, outerWidth: 516, innerHeight: 400, outerHeight: 439,
    screen: { availWidth: 1920, availHeight: 1040 },
    resizeTo: vi.fn(),
    matchMedia: (query) => ({ matches: query === '(display-mode: standalone)' }),
  });

  test('knows an installed app window from a tab', () => {
    expect(isApp(fakeWindow())).toBe(true);
    expect(isApp({ matchMedia: () => ({ matches: false }) })).toBe(false);
    expect(isApp({})).toBe(false);
  });

  test('adds the window frame to the size asked for', () => {
    const win = fakeWindow();
    expect(fitWindow({ width: 320, height: 300 }, win)).toBe(true);
    expect(win.resizeTo).toHaveBeenCalledWith(336, 339);
  });

  test('never asks for more than the screen', () => {
    const win = fakeWindow();
    fitWindow({ width: 320, height: 5000 }, win);
    expect(win.resizeTo).toHaveBeenCalledWith(336, 1040);
  });

  test('says when the browser refuses', () => {
    const win = fakeWindow();
    win.resizeTo.mockImplementation(() => { throw new Error('not allowed'); });
    expect(fitWindow({ width: 320, height: 300 }, win)).toBe(false);
  });
});
