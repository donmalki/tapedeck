import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { arrange, createDock } from '../src/ui/dock.js';

const KEY = 'tapedeck.layout';
const FRAME = { width: 16, height: 39 };

let storage, heights, win, dock, handles, app;

function fakeStorage() {
  const items = new Map();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, String(value)),
  };
}

function fakeWindow(changes) {
  const listeners = new Map();
  return {
    screenX: 200,
    screenY: 100,
    moveTo: vi.fn(),
    innerWidth: 1024,
    innerHeight: 768,
    outerWidth: 1024 + FRAME.width,
    outerHeight: 768 + FRAME.height,
    screen: { availWidth: 1920, availHeight: 1040 },
    moveBy: vi.fn(),
    resizeTo: vi.fn(),
    requestAnimationFrame: (fn) => fn(),
    addEventListener: (type, fn) => listeners.set(type, fn),
    resize() { listeners.get('resize')?.(); },
    pageshow(persisted) { listeners.get('pageshow')?.({ persisted }); },
    ...changes,
  };
}

const el = (id) => handles[id].el;
const at = (id) => ({ x: parseFloat(el(id).style.left), y: parseFloat(el(id).style.top) });
const saved = () => JSON.parse(storage.getItem(KEY));

function setup({ isApp = false, ids = ['main', 'library', 'queue'], ...changes } = {}) {
  app = isApp;
  document.body.innerHTML = '<div id="notices"></div>';
  win = fakeWindow(changes);
  dock = createDock({ storage, root: document.body, app, win });
  handles = Object.fromEntries(ids.map((id) => [id, dock.add({ id, title: id, width: 320 })]));
}

function drag(id, dx, dy) {
  const titleBar = el(id).querySelector('.window-title');
  const send = (type, x, y) => titleBar.dispatchEvent(new PointerEvent(type, {
    bubbles: true, button: 0, pointerId: 1,
    // A tab measures in its own coordinates, the installed app in the screen's.
    ...(app ? { screenX: x, screenY: y } : { clientX: x, clientY: y }),
  }));
  send('pointerdown', 500, 500);
  send('pointermove', 500 + dx, 500 + dy);
  send('pointerup', 500 + dx, 500 + dy);
}

beforeEach(() => {
  storage = fakeStorage();
  heights = { main: 100, library: 200, queue: 50 };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
    const height = this.hidden ? 0 : (heights[this.dataset.id || this.id || this.className] ?? 0);
    return { x: 0, y: 0, top: 0, left: 0, width: 320, height, right: 320, bottom: height };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.className = '';
});

describe('arrange', () => {
  const sizes = { main: { width: 320, height: 100 }, library: { width: 320, height: 200 }, queue: { width: 320, height: 50 } };
  const stack = { main: { x: 0, y: 0 }, order: ['library', 'queue'], floating: {} };

  test('docked windows stack under the player and follow its height', () => {
    expect(arrange({ ...stack, sizes })).toEqual({ main: { x: 0, y: 0 }, library: { x: 0, y: 100 }, queue: { x: 0, y: 300 } });
    expect(arrange({ ...stack, sizes: { ...sizes, main: { width: 320, height: 30 } } }).library).toEqual({ x: 0, y: 30 });
  });

  test('a hidden window leaves no gap', () => {
    const { library, ...visible } = sizes;
    expect(arrange({ ...stack, sizes: visible })).toEqual({ main: { x: 0, y: 0 }, queue: { x: 0, y: 100 } });
  });

  test('a floating window stays where it is', () => {
    const positions = arrange({ ...stack, order: ['queue'], floating: { library: { x: 500, y: 7 } }, sizes });
    expect(positions.library).toEqual({ x: 500, y: 7 });
    expect(positions.queue).toEqual({ x: 0, y: 100 });
  });
});

describe('in a tab', () => {
  beforeEach(() => setup());

  test('starts as one stack, in the order the windows were added', () => {
    expect([at('main'), at('library'), at('queue')]).toEqual([{ x: 16, y: 16 }, { x: 16, y: 116 }, { x: 16, y: 316 }]);
  });

  test('dragging the player moves the docked set', () => {
    drag('main', 40, 50);
    expect([at('main'), at('library')]).toEqual([{ x: 56, y: 66 }, { x: 56, y: 166 }]);
    expect(win.moveBy).not.toHaveBeenCalled();
    expect(win.resizeTo).not.toHaveBeenCalled();
  });

  test('dragging a docked window detaches it, and the rest closes up', () => {
    drag('library', 500, 0);
    expect(at('library')).toEqual({ x: 516, y: 116 });
    expect(at('queue')).toEqual({ x: 16, y: 116 });
    drag('main', 40, 0);
    expect(at('library').x).toBe(516);
  });

  test('dropped within 10px under the stack, it docks again', () => {
    drag('queue', 500, 0);
    drag('main', 40, 0);
    expect(at('queue').x).toBe(516);
    drag('queue', -460, 8);
    drag('main', 10, 0);
    expect(at('queue')).toEqual({ x: at('main').x, y: at('library').y + 200 });
    expect(saved().floating).toEqual({});
  });

  test('dropped between two windows of the stack, it docks there', () => {
    drag('queue', 500, 0);
    drag('queue', -500, -200);
    expect(at('queue')).toEqual({ x: 16, y: 116 });
    expect(at('library')).toEqual({ x: 16, y: 166 });
    expect(saved().order).toEqual(['queue', 'library']);
  });

  test('a small slip does not tear a window off', () => {
    drag('library', 6, 5);
    expect(at('library')).toEqual({ x: 16, y: 116 });
    expect(saved().floating).toEqual({});
  });

  test('a floating window snaps to the others', () => {
    drag('queue', 325, -300);
    expect(at('queue')).toEqual({ x: 336, y: 16 });
  });

  test('collapsing a window pulls up the ones below', () => {
    heights.library = 20;
    el('library').querySelector('.window-title').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(at('queue')).toEqual({ x: 16, y: 136 });
    expect(saved().windows.library).toEqual({ visible: true, collapsed: true });
  });

  test('hiding and showing closes and opens the gap', () => {
    handles.library.setVisible(false);
    expect(at('queue')).toEqual({ x: 16, y: 116 });
    handles.library.setVisible(true);
    expect([at('library'), at('queue')]).toEqual([{ x: 16, y: 116 }, { x: 16, y: 316 }]);
  });

  test('hiding a window by hand, as logout does, is not remembered', () => {
    handles.library.setVisible(true);
    el('library').hidden = true;
    dock.refresh();
    drag('main', 40, 0);
    setup();
    expect(el('library').hidden).toBe(false);
  });

  test('a smaller browser pulls windows in, a larger one puts them back', () => {
    drag('queue', 500, 0);
    win.innerWidth = 400;
    win.resize();
    expect(at('queue').x).toBe(80);
    expect(saved().floating.queue.x).toBe(516);
    win.innerWidth = 1024;
    win.resize();
    expect(at('queue').x).toBe(516);
  });

  test('a stack taller than the browser keeps every window on screen', () => {
    win.innerHeight = 200;
    win.resize();
    for (const id of ['main', 'library', 'queue']) expect(at(id).y).toBeLessThanOrEqual(200 - heights[id] > 0 ? 200 - heights[id] : 0);
  });
});

describe('remembering', () => {
  test('positions, order, visibility and collapse survive a reload', () => {
    setup();
    drag('library', 500, 0);
    drag('main', 40, 30);
    handles.queue.setVisible(false);
    setup();
    expect(at('main')).toEqual({ x: 56, y: 46 });
    expect(at('library')).toEqual({ x: 516, y: 116 });
    expect(el('queue').hidden).toBe(true);
  });

  test('a window hidden by default stays so until shown', () => {
    setup({ ids: ['main'] });
    handles.queue = dock.add({ id: 'queue', title: 'queue', width: 320, visible: false });
    expect(el('queue').hidden).toBe(true);
  });

  test.each([
    ['cut off', '{"order":["search"],'],
    ['of another shape', '{"x":1,"y":2}'],
    ['without numbers', '{"main":{"x":"a","y":0},"order":[],"floating":{},"windows":{}}'],
    ['with a bad floating entry', '{"main":{"x":0,"y":0},"order":[],"floating":{"library":null},"windows":{}}'],
    ['null', 'null'],
  ])('a layout %s gives the default stack', (name, text) => {
    storage.setItem(KEY, text);
    setup();
    expect([at('main'), at('library')]).toEqual([{ x: 16, y: 16 }, { x: 16, y: 116 }]);
  });

  test('windows it does not know in a saved layout do no harm', () => {
    storage.setItem(KEY, '{"main":{"x":16,"y":16},"order":["search","library","library"],"floating":{},"windows":{"search":{}}}');
    setup();
    expect([at('library'), at('queue')]).toEqual([{ x: 16, y: 116 }, { x: 16, y: 316 }]);
  });

  test('storage that refuses writes does not stop dragging', () => {
    storage.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    setup();
    drag('main', 40, 0);
    expect(at('main').x).toBe(56);
  });
});

describe('in the installed app', () => {
  const size = (width, height) => [width + FRAME.width, height + FRAME.height];
  const notices = () => document.getElementById('notices');

  beforeEach(() => {
    heights.notices = 20;
    setup({ isApp: true });
  });

  test('the stack starts in the corner and the window is fitted to it and the messages', () => {
    expect([at('main'), at('library'), at('queue')]).toEqual([{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 0, y: 300 }]);
    expect([notices().style.left, notices().style.top]).toEqual(['0px', '350px']);
    expect(win.resizeTo).toHaveBeenLastCalledWith(...size(320, 370));
    expect(win.moveBy).not.toHaveBeenCalled();
    expect(document.documentElement.classList.contains('app')).toBe(true);
  });

  test('the window is fitted to an open menu', () => {
    handles.library.setVisible(false);
    handles.queue.setVisible(false);
    const menu = document.createElement('div');
    menu.className = 'menu';
    heights.menu = 300;
    el('main').append(menu);
    dock.refresh();
    expect(win.resizeTo).toHaveBeenLastCalledWith(...size(320, 300));
    menu.hidden = true;
    dock.refresh();
    expect(win.resizeTo).toHaveBeenLastCalledWith(...size(320, 120));
  });

  test('the same size is not asked for twice, so a resize by hand stays', () => {
    const calls = win.resizeTo.mock.calls.length;
    dock.refresh();
    dock.refresh();
    expect(win.resizeTo).toHaveBeenCalledTimes(calls);
  });

  test('dragging the player moves the browser window, not the windows in it', () => {
    drag('main', 30, 10);
    expect(win.moveTo).toHaveBeenLastCalledWith(230, 110);
    expect([at('main'), at('library')]).toEqual([{ x: 0, y: 0 }, { x: 0, y: 100 }]);
  });

  test('a window detached to the right widens the browser window', () => {
    drag('queue', 500, 0);
    expect(at('queue')).toEqual({ x: 500, y: 300 });
    expect(win.resizeTo).toHaveBeenLastCalledWith(...size(820, 370));
    expect(win.moveBy).not.toHaveBeenCalled();
  });

  test('a window detached to the left shifts the set and moves the browser window to match', () => {
    drag('queue', -100, 0);
    expect(win.moveBy).toHaveBeenLastCalledWith(-100, 0);
    expect(at('queue').x).toBe(0);
    expect(at('main').x).toBe(100);
    drag('queue', 100, 0);
    expect(win.moveBy).toHaveBeenLastCalledWith(100, 0);
    expect([at('main').x, at('queue').x]).toEqual([0, 0]);
    expect(saved().floating).toEqual({});
  });

  test('when the browser will not resize or move, every window stays reachable', () => {
    drag('queue', -400, -900);
    for (const id of ['main', 'library', 'queue']) {
      expect(at(id).x).toBeGreaterThanOrEqual(0);
      expect(at(id).y).toBeGreaterThanOrEqual(0);
    }
    // Absolute, not fixed: what does not fit can be scrolled to.
    expect(readFileSync('src/styles.css', 'utf8')).toMatch(/^\.app \.window,\r?\n\.app #notices \{[^}]*position: absolute;/m);
  });

  // The browser has a minimum width well above 320px.
  test('a single column is marked so that it can fill the window', () => {
    const stacked = () => document.documentElement.classList.contains('stacked');
    expect(stacked()).toBe(true);
    drag('queue', 500, 0);
    expect(stacked()).toBe(false);
    handles.queue.setVisible(false);
    expect(stacked()).toBe(true);
  });
});

describe('found in the final review', () => {
  const notices = () => document.getElementById('notices');
  const send = (id, type, x, y) => el(id).querySelector('.window-title')
    .dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, screenX: x, screenY: y }));

  beforeEach(() => {
    heights.notices = 20;
    setup({ isApp: true });
  });

  // At 125% or 150% display scaling the pointer reports fractions of a pixel.
  test('slow dragging at a fractional scale loses no distance', () => {
    send('main', 'pointerdown', 500, 500);
    for (let step = 1; step <= 60; step += 1) send('main', 'pointermove', 500 + step * 0.8, 500);
    send('main', 'pointerup', 548, 500);
    expect(win.moveTo).toHaveBeenLastCalledWith(248, 100);
  });

  test('a window dragged by fractions of a pixel lands on whole ones', () => {
    drag('queue', -100.4, 0.4);
    expect(win.moveBy).toHaveBeenLastCalledWith(-100, 0);
    expect([at('queue'), at('main').x]).toEqual([{ x: 0, y: 300 }, 100]);
  });

  test('the window is fitted again after a drag, in case the move changed its size', () => {
    const calls = win.resizeTo.mock.calls.length;
    drag('main', 30, 10);
    expect(win.resizeTo).toHaveBeenCalledTimes(calls + 1);
  });

  // The page follows the leftmost window, so its edge must not attract.
  test('a window dragged a little past the left edge does not stick to it', () => {
    drag('queue', -8, 100);
    expect(win.moveBy).toHaveBeenLastCalledWith(-8, 0);
    expect(at('main').x).toBe(8);
  });

  test('making room holds the window at that size until the page is shown again', () => {
    dock.makeRoom({ width: 500, height: 750 });
    expect(win.resizeTo).toHaveBeenLastCalledWith(500 + FRAME.width, 750 + FRAME.height);
    const calls = win.resizeTo.mock.calls.length;
    handles.library.setVisible(false);
    win.pageshow(false);
    expect(win.resizeTo).toHaveBeenCalledTimes(calls);
    // Back from the login page without having left this one.
    win.pageshow(true);
    expect(win.resizeTo).toHaveBeenLastCalledWith(320 + FRAME.width, 170 + FRAME.height);
  });

  test('messages stay in view when the windows do not fit on screen', () => {
    expect(notices().classList.contains('pinned')).toBe(false);
    win.innerHeight = 300;
    win.resize();
    expect(notices().classList.contains('pinned')).toBe(true);
    expect(notices().style.top).toBe('');
    win.innerHeight = 768;
    win.resize();
    expect(notices().classList.contains('pinned')).toBe(false);
    expect(notices().style.top).toBe('350px');
    expect(readFileSync('src/styles.css', 'utf8')).toMatch(/^\.app #notices\.pinned \{[^}]*position: fixed;[^}]*bottom: 0;/m);
  });

  test('a tab has no window to make room in', () => {
    setup();
    dock.makeRoom({ width: 500, height: 750 });
    expect(win.resizeTo).not.toHaveBeenCalled();
  });
});
