import { beforeEach, describe, expect, test, vi } from 'vitest';
import { clamp, createWindow, snap } from '../src/ui/windows.js';

const vp = { width: 800, height: 600 };

let drag, onResize;

const open = (changes) => createWindow({ id: 'main', title: 'T', width: 300, root: document.body, drag, onResize, ...changes });
const titleBar = (el) => el.querySelector('.window-title');

function pointer(el, type, x, y, changes) {
  titleBar(el).dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y, ...changes }));
}

const doubleClick = (el) => titleBar(el).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

beforeEach(() => {
  document.body.replaceChildren();
  drag = { start: vi.fn(), move: vi.fn(), end: vi.fn() };
  onResize = vi.fn();
});

describe('snap', () => {
  test('snaps to a neighbour edge within 10px', () => {
    expect(snap({ x: 306, y: 4, width: 100, height: 50 }, [{ x: 0, y: 0, width: 300, height: 100 }], vp)).toEqual({ x: 300, y: 0 });
  });

  test('does not snap beyond the threshold', () => {
    expect(snap({ x: 320, y: 200, width: 100, height: 50 }, [], vp)).toEqual({ x: 320, y: 200 });
  });

  test('snaps to the far edges of the viewport', () => {
    expect(snap({ x: 694, y: 545, width: 100, height: 50 }, [], vp)).toEqual({ x: 700, y: 550 });
  });

  test('snaps under a neighbour and lines up its right edge', () => {
    const neighbour = { x: 100, y: 100, width: 300, height: 100 };
    expect(snap({ x: 296, y: 207, width: 100, height: 50 }, [neighbour], vp)).toEqual({ x: 300, y: 200 });
  });

  test('ignores a neighbour that is nowhere near', () => {
    const neighbour = { x: 100, y: 0, width: 300, height: 100 };
    expect(snap({ x: 105, y: 400, width: 100, height: 50 }, [neighbour], vp)).toEqual({ x: 105, y: 400 });
  });
});

describe('clamp', () => {
  test('pulls an off-screen window back into view', () => {
    expect(clamp({ x: 2000, y: -50, width: 300, height: 100 }, vp)).toEqual({ x: 500, y: 0 });
  });

  test('keeps the top left corner visible when the window is larger than the viewport', () => {
    expect(clamp({ x: 50, y: 50, width: 900, height: 700 }, vp)).toEqual({ x: 0, y: 0 });
  });
});

describe('window', () => {
  test('is a titled section of the given width, shown', () => {
    const { el, body, isVisible } = open();
    expect(el.getAttribute('aria-label')).toBe('T');
    expect(titleBar(el).textContent).toBe('T');
    expect(el.style.width).toBe('300px');
    expect(body.parentElement).toBe(el);
    expect(isVisible()).toBe(true);
    expect(el.parentElement).toBe(document.body);
  });

  test('starts hidden or collapsed if asked to', () => {
    const { el } = open({ visible: false, collapsed: true });
    expect(el.hidden).toBe(true);
    expect(el.classList.contains('collapsed')).toBe(true);
  });

  test('a drag reports how far the pointer is from where it was pressed', () => {
    const { el } = open();
    pointer(el, 'pointerdown', 100, 100);
    expect(drag.start).toHaveBeenCalledTimes(1);
    pointer(el, 'pointermove', 140, 90);
    pointer(el, 'pointermove', 150, 120);
    pointer(el, 'pointerup', 150, 120);
    expect(drag.move.mock.calls).toEqual([[40, -10], [50, 20]]);
    expect(drag.end.mock.calls).toEqual([[true]]);
    pointer(el, 'pointermove', 300, 300);
    expect(drag.move).toHaveBeenCalledTimes(2);
  });

  test('can measure in screen coordinates, which stay true while the browser moves', () => {
    const { el } = open({ pointer: 'screen' });
    pointer(el, 'pointerdown', 0, 0, { screenX: 10, screenY: 10 });
    pointer(el, 'pointermove', 0, 0, { screenX: 30, screenY: 15 });
    expect(drag.move).toHaveBeenCalledWith(20, 5);
  });

  test('a press that barely moves is not a drag', () => {
    const { el } = open();
    pointer(el, 'pointerdown', 100, 100);
    pointer(el, 'pointermove', 102, 101);
    pointer(el, 'pointerup', 102, 101);
    expect(drag.move).not.toHaveBeenCalled();
    expect(drag.end.mock.calls).toEqual([[false]]);
  });

  test('only the main button drags', () => {
    const { el } = open();
    pointer(el, 'pointerdown', 100, 100, { button: 2 });
    pointer(el, 'pointermove', 200, 200);
    expect(drag.start).not.toHaveBeenCalled();
    expect(drag.move).not.toHaveBeenCalled();
  });

  test('a double-click on the title bar collapses and expands, and says so', () => {
    const { el } = open();
    doubleClick(el);
    expect(el.classList.contains('collapsed')).toBe(true);
    doubleClick(el);
    expect(el.classList.contains('collapsed')).toBe(false);
    expect(onResize).toHaveBeenCalledTimes(2);
  });

  test('showing and hiding say so', () => {
    const win = open();
    win.setVisible(false);
    expect(win.el.hidden).toBe(true);
    expect(win.isVisible()).toBe(false);
    win.setVisible(true);
    expect(onResize).toHaveBeenCalledTimes(2);
  });

  test('works without anyone listening', () => {
    const { el } = createWindow({ id: 'x', title: 'X', width: 300, root: document.body });
    pointer(el, 'pointerdown', 0, 0);
    pointer(el, 'pointermove', 50, 50);
    pointer(el, 'pointerup', 50, 50);
    doubleClick(el);
    expect(el.classList.contains('collapsed')).toBe(true);
  });
});
