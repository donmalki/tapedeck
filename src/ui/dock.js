// Where the windows are. The player leads a stack that the other windows dock
// under; a window dragged off it floats until dropped back. The installed app
// also moves and fits its own browser window around them.
import { fitWindow } from '../shell/fit.js';
import { clamp, createWindow, snap } from './windows.js';

const KEY = 'tapedeck.layout';
// How close to a joint of the stack a window has to be dropped to dock there.
const DOCK_PX = 10;

// sizes holds the visible windows only, so a hidden one leaves no gap.
export function arrange({ main, order, floating, sizes }) {
  const positions = sizes.main ? { main: { ...main } } : {};
  let y = main.y + (sizes.main?.height ?? 0);
  for (const id of order) {
    if (!sizes[id]) continue;
    positions[id] = { x: main.x, y };
    y += sizes[id].height;
  }
  for (const [id, at] of Object.entries(floating)) {
    if (sizes[id]) positions[id] = { ...at };
  }
  return positions;
}

const isPoint = (at) => Number.isFinite(at?.x) && Number.isFinite(at.y);
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

// The saved layout, or null for none, a corrupt one or one of another shape.
function load(storage) {
  try {
    const saved = JSON.parse(storage.getItem(KEY));
    if (isPoint(saved?.main) && Array.isArray(saved.order) && isObject(saved.windows)
      && isObject(saved.floating) && Object.values(saved.floating).every(isPoint)) {
      const order = [...new Set(saved.order)].filter((id) => id !== 'main' && !Object.hasOwn(saved.floating, id));
      return { main: saved.main, order, floating: saved.floating, windows: saved.windows };
    }
  } catch {
    // Same as no layout.
  }
  return null;
}

// app: the page is the installed app, whose browser window can be moved and sized.
export function createDock({ storage, root, app, win = window }) {
  const page = root.ownerDocument.documentElement;
  page.classList.toggle('app', app);
  const corner = app ? 0 : 16;
  // main and floating are where the user put things; what is shown may be
  // pulled in from there while a tab is too small.
  const state = load(storage) ?? { main: { x: corner, y: corner }, order: [], floating: {}, windows: {} };
  const handles = new Map();
  let drag = null;

  function save() {
    try {
      storage.setItem(KEY, JSON.stringify(state));
    } catch {
      // Storage is full or refuses writes: the layout is just not remembered.
    }
  }

  // Sizes can change without the dock doing anything: lists load, the menu opens.
  const observer = win.ResizeObserver && new win.ResizeObserver(() => layout());
  const observed = new WeakSet();
  function observe(el) {
    if (!observer || observed.has(el)) return;
    observed.add(el);
    observer.observe(el);
  }

  const visible = () => [...handles].filter(([, { el }]) => !el.hidden);

  // The width is the one asked for, not the one shown: the app may stretch it.
  const measure = () => Object.fromEntries(visible().map(([id, { el }]) => (
    [id, { width: parseFloat(el.style.width), height: el.getBoundingClientRect().height }]
  )));

  // A tab's edges. The app has none: its window follows the contents.
  const viewport = () => (app ? null : { width: win.innerWidth, height: win.innerHeight });

  function positions(sizes) {
    const inside = (id, at) => (app ? at : clamp({ ...at, ...sizes[id] }, viewport()));
    const main = sizes.main ? inside('main', state.main) : state.main;
    const all = arrange({ main, order: state.order, floating: state.floating, sizes });
    return Object.fromEntries(Object.entries(all).map(([id, at]) => [id, inside(id, at)]));
  }

  // Brings everything back onto the page, above and left of which nothing can be
  // scrolled to. With follow the browser window goes the other way, so that
  // nothing moves on screen.
  function shift(dx, dy, follow) {
    for (const at of [state.main, ...Object.values(state.floating), ...(drag ? [drag.from] : [])]) {
      at.x -= dx;
      at.y -= dy;
    }
    if (follow) win.moveBy(dx, dy);
    save();
  }

  // One request per frame, and none for a size already asked for, so that a
  // window the user has resized by hand is left alone.
  let target;
  let asked = '';
  let scheduled = false;
  // While true, the window keeps the size it was given by makeRoom().
  let held = false;
  function request(size) {
    target = size;
    if (held || scheduled) return;
    scheduled = true;
    (win.requestAnimationFrame ?? win.setTimeout).call(win, () => {
      scheduled = false;
      if (held) return;
      const key = `${target.width}x${target.height}`;
      if (key === asked) return;
      asked = key;
      fitWindow(target, win);
    });
  }

  // Puts the messages under the windows and fits the browser window to it all.
  function fit(placed, sizes) {
    let right = 0;
    let bottom = 0;
    for (const [id, at] of Object.entries(placed)) {
      right = Math.max(right, at.x + sizes[id].width);
      bottom = Math.max(bottom, at.y + sizes[id].height);
    }
    const notices = root.ownerDocument.getElementById('notices');
    if (notices) {
      observe(notices);
      const { height } = notices.getBoundingClientRect();
      // Under the windows, unless that is out of sight: then at the foot of what is.
      const pinned = bottom + height > win.innerHeight;
      notices.classList.toggle('pinned', pinned);
      notices.style.left = `${placed.main.x}px`;
      notices.style.top = pinned ? '' : `${bottom}px`;
      bottom += height;
    }
    const { el } = handles.get('main');
    const menu = el.querySelector('.menu');
    if (menu) observe(menu);
    if (menu && !menu.hidden) {
      const box = menu.getBoundingClientRect();
      const frame = el.getBoundingClientRect();
      right = Math.max(right, placed.main.x + box.right - frame.left);
      bottom = Math.max(bottom, placed.main.y + box.bottom - frame.top);
    }
    request({ width: Math.ceil(right), height: Math.ceil(bottom) });
  }

  function layout({ follow = true } = {}) {
    // Before measuring: a single column fills the width of the app window.
    page.classList.toggle('stacked', app && !visible().some(([id]) => Object.hasOwn(state.floating, id)));
    const sizes = measure();
    let placed = positions(sizes);
    if (app && Object.keys(placed).length) {
      const dx = Math.min(...Object.values(placed).map((at) => at.x));
      const dy = Math.min(...Object.values(placed).map((at) => at.y));
      if (dx || dy) {
        shift(dx, dy, follow);
        placed = positions(sizes);
      }
    }
    for (const [id, at] of Object.entries(placed)) {
      const { style } = handles.get(id).el;
      style.left = `${at.x}px`;
      style.top = `${at.y}px`;
    }
    if (app && placed.main) fit(placed, sizes);
  }

  function start(id) {
    const { style } = handles.get(id).el;
    drag = { from: { x: parseFloat(style.left), y: parseFloat(style.top) }, home: { x: win.screenX, y: win.screenY } };
  }

  // dx and dy are counted from where the pointer was pressed.
  function move(id, dx, dy) {
    if (!drag) return;
    // In the app the player carries the whole browser window. Placed from where
    // the drag began, so that no rounding adds up and the pointer is not lost
    // after the screen edge has stopped the window.
    if (app && id === 'main') {
      win.moveTo(Math.round(drag.home.x + dx), Math.round(drag.home.y + dy));
      return;
    }
    if (id !== 'main' && !Object.hasOwn(state.floating, id)) {
      state.order = state.order.filter((other) => other !== id);
      state.floating[id] = { ...drag.from };
    }
    const sizes = measure();
    const placed = positions(sizes);
    // The docked windows come with the player, so it does not snap to them.
    const others = Object.keys(placed)
      .filter((other) => other !== id && (id !== 'main' || Object.hasOwn(state.floating, other)))
      .map((other) => ({ ...placed[other], ...sizes[other] }));
    // Display scaling gives fractions; moveBy() would drop them later.
    const rect = { x: Math.round(drag.from.x + dx), y: Math.round(drag.from.y + dy), ...sizes[id] };
    const snapped = snap(rect, others, viewport());
    const at = app ? snapped : clamp({ ...rect, ...snapped }, viewport());
    if (id === 'main') state.main = at;
    else state.floating[id] = at;
    layout();
  }

  // A window dropped with its top at a joint of the stack, or its end, joins it.
  function redock(id) {
    const sizes = measure();
    const at = state.floating[id];
    const { main } = positions(sizes);
    let y = main.y + sizes.main.height;
    for (let index = 0; index <= state.order.length; index += 1) {
      if (Math.abs(at.x - main.x) <= DOCK_PX && Math.abs(at.y - y) <= DOCK_PX) {
        state.order.splice(index, 0, id);
        delete state.floating[id];
        return;
      }
      y += sizes[state.order[index]]?.height ?? 0;
    }
  }

  function end(id, moved) {
    if (moved && Object.hasOwn(state.floating, id)) redock(id);
    drag = null;
    if (!moved) return;
    // Moving can change the window's size on a scaled display, so ask again.
    asked = '';
    layout();
    save();
  }

  // Only what the user did to a window is remembered, not what hid it otherwise.
  function changed(id) {
    const { el } = handles.get(id);
    state.windows[id] = { visible: !el.hidden, collapsed: el.classList.contains('collapsed') };
    layout();
    save();
  }

  // Creates a window. The one with the id main is the player.
  function add({ id, title, width, visible: shown = true }) {
    const saved = state.windows[id];
    const handle = createWindow({
      id,
      title,
      width,
      root,
      visible: saved?.visible ?? shown,
      collapsed: saved?.collapsed === true,
      pointer: app ? 'screen' : 'client',
      drag: { start: () => start(id), move: (dx, dy) => move(id, dx, dy), end: (moved) => end(id, moved) },
      onResize: () => changed(id),
    });
    handles.set(id, handle);
    if (id !== 'main' && !state.order.includes(id) && !Object.hasOwn(state.floating, id)) state.order.push(id);
    observe(handle.el);
    layout({ follow: false });
    return handle;
  }

  // In the app too: it decides where the messages go. A size already asked for
  // is not asked again, so this does not undo a resize by hand.
  win.addEventListener('resize', () => layout());

  // Gives the app window a size of its own, for a page other than this one.
  function makeRoom(size) {
    if (!app) return;
    held = true;
    fitWindow(size, win);
  }

  // Coming back to this page without having reloaded it.
  win.addEventListener('pageshow', (event) => {
    if (!event.persisted || !held) return;
    held = false;
    asked = '';
    layout();
  });

  return { add, refresh: () => layout(), makeRoom };
}
