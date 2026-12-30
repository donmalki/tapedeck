// How far the pointer has to travel before a press on a title bar is a drag.
const DRAG_PX = 3;

// Moves a rect onto the viewport edges and nearby windows' edges, each axis on its own.
export function snap(rect, others, viewport, threshold = 10) {
  const along = (axis, size, crossAxis, crossSize) => {
    // A window only attracts if it is close on the other axis too.
    const near = (other) => rect[crossAxis] <= other[crossAxis] + other[crossSize] + threshold
      && other[crossAxis] <= rect[crossAxis] + rect[crossSize] + threshold;
    const edges = viewport ? [0, viewport[size] - rect[size]] : [];
    for (const other of others.filter(near)) {
      const start = other[axis];
      const end = start + other[size];
      edges.push(start, end, start - rect[size], end - rect[size]);
    }
    const distance = (edge) => Math.abs(edge - rect[axis]);
    const closest = edges.reduce((best, edge) => (distance(edge) < distance(best) ? edge : best), Infinity);
    return distance(closest) <= threshold ? closest : rect[axis];
  };
  return { x: along('x', 'width', 'y', 'height'), y: along('y', 'height', 'x', 'width') };
}

// Nearest position that keeps the rect on screen; top left wins if it cannot fit.
export function clamp(rect, viewport) {
  const within = (value, room) => Math.max(0, Math.min(value, room));
  return {
    x: within(rect.x, viewport.width - rect.width),
    y: within(rect.y, viewport.height - rect.height),
  };
}

// A titled box. It only reports being dragged, collapsed or hidden: where it goes
// is the dock's business. drag gets start(), move(dx, dy) and end(moved); pointer
// says which coordinates dx and dy are counted in, the page's or the screen's.
export function createWindow({ id, title, width, root, visible = true, collapsed = false, pointer = 'client', drag, onResize = () => {} }) {
  const el = document.createElement('section');
  el.className = 'window';
  el.dataset.id = id;
  el.setAttribute('aria-label', title);
  const titleBar = document.createElement('header');
  titleBar.className = 'window-title';
  titleBar.textContent = title;
  const body = document.createElement('div');
  body.className = 'window-body';
  el.append(titleBar, body);
  el.style.width = `${width}px`;
  el.classList.toggle('collapsed', collapsed);
  el.hidden = !visible;

  const [X, Y] = [`${pointer}X`, `${pointer}Y`];
  let press = null;
  titleBar.addEventListener('pointerdown', (event) => {
    // A button in the title bar is for pressing, not for dragging by.
    if (event.button !== 0 || event.target.closest('button')) return;
    press = { x: event[X], y: event[Y], moved: false };
    titleBar.setPointerCapture?.(event.pointerId);
    drag?.start();
  });
  titleBar.addEventListener('pointermove', (event) => {
    if (!press) return;
    const dx = event[X] - press.x;
    const dy = event[Y] - press.y;
    // A click or double-click must not nudge the window.
    if (!press.moved && Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_PX) return;
    press.moved = true;
    drag?.move(dx, dy);
  });
  const drop = () => {
    if (!press) return;
    const { moved } = press;
    press = null;
    drag?.end(moved);
  };
  titleBar.addEventListener('pointerup', drop);
  titleBar.addEventListener('pointercancel', drop);
  titleBar.addEventListener('dblclick', (event) => {
    if (event.target.closest('button')) return;
    el.classList.toggle('collapsed');
    onResize();
  });

  root.append(el);

  return {
    el,
    body,
    isVisible: () => !el.hidden,
    setVisible(on) {
      el.hidden = !on;
      onResize();
    },
  };
}
