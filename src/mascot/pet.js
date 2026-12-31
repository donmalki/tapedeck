// The mascot that lives in the player's title bar. While music plays it takes
// turns resting and doing things; with none it sleeps. It never looks at the
// audio: it only knows whether something is playing, and how far a YouTube song
// on its way has loaded, whose cover it then paints (see painter.js).
import { CAST, DEFAULT_MASCOT, PROP_COLORS, PROPS } from './cast.js';
import { createPainter } from './painter.js';
import { between, clamp, SCENES, SIZE } from './scenes.js';
import { sprite } from './sprite.js';
import { waveAt } from '../ui/visualizer.js';

// Rest and activity take turns. Within each, every scene comes up once before
// any comes up again.
export const REST = ['idle', 'sunset', 'sunrise', 'stars', 'meditate', 'sleep'];
// On the wave of the music it surfs instead of riding the bars.
export const ACTIVE = ['walk', 'perform', 'eat', 'dance', 'play', 'bathe', 'ride'];
// In seconds. The scenes not listed end when they are through.
export const LASTS = { idle: 16, sunset: 20, sunrise: 20, stars: 19, meditate: 18, sleep: 18, walk: 8, eat: 7, dance: 6, play: 9 };

const STAGE = `
  <div class="sky">
    <i class="cloud one"></i><i class="cloud two"></i><i class="sun"></i><i class="stars"></i><i class="stars more"></i><i class="shoot"></i>
    <svg class="birds" width="30" height="10" viewBox="0 0 30 10"><path d="M1 5q3-4 6 0q3-4 6 0M17 8q2.5-3.5 5 0q2.5-3.5 5 0"/></svg>
  </div>
  <div class="ladder"></div>
  <div class="board"><svg width="30" height="5" viewBox="0 0 30 5" shape-rendering="crispEdges"><path fill="currentColor" d="M4 0h22v1h2v1h2v1h-2v1h-2v1H4V4H2V3H0V2h2V1h2z"/><path fill="var(--display)" d="M7 2h16v1H7z"/></svg></div>
  <div class="lights"><i class="beam left"></i><i class="beam right"></i></div>
  <div class="aura"></div>
  <div class="food"></div>
  <div class="ball"></div>
  <div class="easel"><svg width="60" height="60" viewBox="0 0 60 60"><path d="M30 0L10 60M30 0l20 60M30 0v56"/><path class="ledge" d="M8 50h44"/></svg></div>
  <div class="nail"></div>
  <div class="old"></div>
  <div class="junk"></div>
  <div class="art"></div>
  <div class="pet"></div>
  <div class="beret"><svg width="18" height="9" viewBox="0 0 12 6" shape-rendering="crispEdges"><path fill="#8f1626" d="M5 0h2v1H5zM1 4h10v1H1z"/><path fill="#d8283f" d="M3 1h7v1H3zM1 2h10v2H1z"/><path fill="#ff7486" d="M3 2h3v1H3z"/></svg></div>
  <div class="brush"><i></i></div>
  <div class="lotus"></div>
  <div class="mic"></div>
  <div class="notes"><i>&#9834;</i><i>&#9835;</i><i>&#9834;</i></div>
  <div class="pool"></div>
  <div class="towel"></div>
  <div class="drops"></div>
  <div class="zzz">z<small>z</small></div>`;

const STUDIO = ['easel', 'nail', 'old', 'junk', 'art', 'beret', 'brush'];
const NODES = ['sky', 'sun', 'shoot', 'ladder', 'board', 'lights', 'aura', 'food', 'ball', 'pet', 'lotus', 'mic', 'notes', 'pool', 'towel', 'drops', 'zzz', ...STUDIO];
// Everything a scene may put out, and the next one must not find there.
const SCENERY = ['sky', 'ladder', 'board', 'lights', 'aura', 'food', 'ball', 'lotus', 'mic', 'notes', 'pool', 'towel', 'zzz', ...STUDIO];

export function createPet(windowEl, {
  root = document.documentElement,
  reducedMotion = false,
  frame = (fn) => requestAnimationFrame(fn),
  cancel = (id) => cancelAnimationFrame(id),
  picture,
} = {}) {
  const titleBar = windowEl.querySelector('.window-title');
  // Marks where the name ends: the mascot's ground starts there.
  const lane = document.createElement('span');
  lane.className = 'pet-lane';
  titleBar.append(lane);
  const stage = document.createElement('div');
  stage.className = 'pet-stage';
  stage.setAttribute('aria-hidden', 'true');
  stage.innerHTML = STAGE;
  windowEl.append(stage);
  windowEl.classList.add('with-pet');

  const nodes = Object.fromEntries(NODES.map((name) => [name, stage.querySelector(`.${name}`)]));
  const bags = { rest: [], active: [] };
  // The drawing of each pose, and the one on show.
  let poses = new Map();
  let posed = null;
  let drawings = {};
  let action = 'idle';
  let playing = false;
  let finished = false;
  let drops = [];
  // Whether the wave was showing the last time it was looked at.
  let wasWaving = false;
  let request = null;
  let last = null;

  // Where an element is, measured as the stage measures.
  function box(node) {
    const r = node.getBoundingClientRect();
    const o = windowEl.getBoundingClientRect();
    const dx = o.left + windowEl.clientLeft;
    const dy = o.top + windowEl.clientTop;
    return { x: r.left - dx, y: r.top - dy, r: r.right - dx, b: r.bottom - dy };
  }

  const s = {
    nodes, box, t: 0, since: 0, length: 0, phase: '', from: null, x: null, y: 0, face: 1, target: 0,
    gaze: 'stand', gazeLeft: 0, ball: { x: 0, speed: 0, up: 0 }, poolX: 0, bar: 0, bars: [], lean: 0, lift: 0, landed: true,
    title: () => box(titleBar),
    width: () => windowEl.clientWidth,
    floor: () => box(titleBar).b - SIZE,
    min: () => box(lane).x + 8,
    max: () => windowEl.clientWidth - SIZE - 6,
    has: (name) => poses.has(name),
    waving: () => Boolean(barsOnShow()?.classList.contains('wave')),
    waveAt: (x) => waveAt(s.bars[0].parentElement, x),
    mascot: DEFAULT_MASCOT,
    // The drawing on show, as rows of pixels.
    rows: () => drawings[posed.dataset.pose],
    // A mascot without a pose takes the other one, or else just stands.
    pose(name, fallback = 'stand') {
      const next = poses.get(name) ?? poses.get(fallback) ?? poses.get('stand');
      if (next === posed) return;
      if (posed) posed.style.display = 'none';
      next.style.display = '';
      posed = next;
    },
    beat(every, a, b) {
      s.pose(Math.floor(s.t / every) % 2 ? b : a, a);
    },
    enter(phase) {
      s.phase = phase;
      s.since = 0;
      s.from = { x: s.x, y: s.y };
    },
    done() {
      finished = true;
    },
    go(to, speed, dt) {
      const step = Math.sign(to - s.x) * Math.min(Math.abs(to - s.x), speed * dt);
      if (step) s.face = step < 0 ? 1 : -1;
      s.x += step;
      return Math.abs(to - s.x) < 1;
    },
    hop(a, b, k, height) {
      s.x = a.x + (b.x - a.x) * k;
      s.y = a.y + (b.y - a.y) * k - Math.sin(k * Math.PI) * height;
      s.face = b.x < a.x ? 1 : -1;
    },
    place(node, x, y, more = '') {
      node.style.display = '';
      node.style.transform = `translate(${x}px, ${y}px) ${more}`;
    },
    onBar(i) {
      const at = box(s.bars[i]);
      return { x: (at.x + at.r) / 2 - SIZE / 2, y: at.y - SIZE + 2 };
    },
    splash(x, y, count, power, colors = ['#9fe0ff']) {
      for (let i = 0; i < count; i++) {
        drops.push({
          x: x + between(-8, 8), y, vx: between(-power, power), vy: -between(power * 0.4, power * 1.3),
          life: between(0.35, 0.8), color: colors[i % colors.length],
        });
      }
    },
  };

  function moveDrops(dt) {
    if (!drops.length && !nodes.drops.firstChild) return;
    drops = drops.filter((drop) => {
      drop.life -= dt;
      return drop.life > 0;
    });
    for (const drop of drops) {
      drop.vy += 180 * dt;
      drop.x += drop.vx * dt;
      drop.y += drop.vy * dt;
    }
    nodes.drops.innerHTML = drops
      .map((d) => `<i style="background:${d.color};transform:translate(${d.x.toFixed(1)}px,${d.y.toFixed(1)}px)"></i>`)
      .join('');
  }

  function clear() {
    for (const name of SCENERY) nodes[name].style.display = 'none';
    nodes.pet.style.clipPath = '';
    drops = [];
    nodes.drops.replaceChildren();
  }

  function draw(lift = 0, tilt = 0) {
    nodes.pet.style.transform = `translate(${s.x}px, ${s.y - lift}px) scaleX(${s.face}) rotate(${tilt}deg)`;
  }

  // The bars are part of the player, which is there only once connected, and
  // they are out of sight with no track or with the window rolled up. Each source
  // has its own, and one at most is on show.
  function barsOnShow() {
    return [...windowEl.querySelectorAll('.bars')].find((row) => box(row).r > box(row).x);
  }

  function findBars() {
    s.bars = [...barsOnShow()?.querySelectorAll('span') ?? []];
    return s.bars.length > 0;
  }

  // A place to stand, for when it is new or the window has changed.
  function settle() {
    s.x = s.x === null || s.max() < s.min() ? s.max() - 80 : clamp(s.x, s.min(), s.max());
    s.y = s.floor();
  }

  function start(asked) {
    const next = asked === 'ride' && s.waving() ? 'surf' : asked;
    if (['ride', 'surf'].includes(next) && !findBars()) {
      choose(['ride']);
      return;
    }
    action = next;
    finished = false;
    s.t = 0;
    s.length = (LASTS[next] ?? 60) * between(0.9, 1.15);
    clear();
    settle();
    s.enter(['ride', 'surf'].includes(next) ? 'fetch' : 'go');
    Object.assign(s, { lean: 0, lift: 0, landed: true });
    const [min, max] = [s.min(), s.max()];
    if (next === 'walk') {
      do s.target = between(min, max); while (Math.abs(s.target - s.x) < 60 && max - min > 130);
    }
    if (next === 'play') s.ball = { x: s.x < (min + max) / 2 ? s.x + 60 : s.x - 60, speed: 0, up: 0 };
    if (next === 'eat') {
      s.x = clamp(s.x, min + 20, max);
      s.face = 1;
    }
    if (['sunset', 'sunrise', 'stars'].includes(next)) s.target = max - 52;
    if (next === 'bathe') {
      s.poolX = between(min + 34, max - 40);
      s.target = s.poolX - SIZE + 4;
    }
    if (next === 'perform') s.target = (min + max) / 2;
    if (next === 'idle') Object.assign(s, { face: 1, gaze: 'stand', gazeLeft: between(1.5, 2.5) });
  }

  function choose(skip = []) {
    const kind = REST.includes(action) ? 'active' : 'rest';
    if (!bags[kind].length) {
      bags[kind] = [...(kind === 'rest' ? REST : ACTIVE)].sort(() => Math.random() - 0.5);
      if (bags[kind].at(-1) === action) bags[kind].reverse();
    }
    const next = bags[kind].pop();
    if (skip.includes(next)) choose(skip);
    else start(next);
  }

  function update(dt) {
    if (painter.song) {
      painter.update(dt);
      moveDrops(dt);
      if (!painter.song) painted();
      return;
    }
    s.t += dt;
    s.since += dt;
    // The wave has just been put on: straight to the beach.
    const waving = s.waving();
    if (waving && !wasWaving && action !== 'surf' && findBars()) start('surf');
    wasWaving = waving;
    if (!['ride', 'surf', 'bathe'].includes(action)) s.y = s.floor();
    // The window was rolled up, or the track went, in the middle of the ride.
    if (['ride', 'surf'].includes(action) && !findBars()) {
      choose(['ride']);
      return;
    }
    const { lift = 0, tilt = 0 } = SCENES[action](s, dt) ?? {};
    moveDrops(dt);
    draw(lift, tilt);
    const arrived = action === 'walk' && Math.abs(s.target - s.x) < 1;
    const timedOut = !['bathe', 'ride', 'surf', 'perform'].includes(action) && s.t >= s.length;
    if (finished || arrived || timedOut) choose();
  }

  const painter = createPainter(s, { windowEl, clear, picture });

  // Its painting is done, or given up: back to what the music asks for.
  function painted() {
    settle();
    if (reducedMotion) {
      if (playing) stand();
      else doze();
    } else if (playing) choose();
    else {
      halt();
      doze();
    }
  }

  // The song on its way, if any, how much of it has loaded, and the current one.
  function setLoading(coming, percent, track) {
    if (coming) {
      if (coming.uri !== painter.song?.uri || painter.arrived) {
        settleOnce();
        painter.begin(coming);
      }
      painter.progress(percent / 100);
      if (reducedMotion) painter.still(percent / 100);
      else if (request === null) request = frame(loop);
      return;
    }
    if (!painter.song) return;
    const here = track?.uri === painter.song.uri;
    if (here && painter.arrived) return;
    // Nobody sees it, or the song it was for is over.
    if (reducedMotion || document.hidden || painter.arrived) {
      painter.stop();
      painted();
    } else if (here) painter.arrive();
    else painter.cancel();
  }

  // It may not have been given a place yet.
  function settleOnce() {
    if (s.x === null) settle();
  }

  // With no music it dozes off wherever it is.
  function doze() {
    clear();
    if (action !== 'ride' || !findBars()) settle();
    s.pose('sleep');
    nodes.zzz.style.opacity = 1;
    s.place(nodes.zzz, s.x + 18, s.y - 2);
    draw();
  }

  // Less motion was asked for: it just stands there.
  function stand() {
    clear();
    settle();
    s.pose('stand');
    draw();
  }

  function loop(time) {
    const dt = last === null ? 0 : clamp((time - last) / 1000, 0, 0.05);
    last = time;
    request = frame(loop);
    update(dt);
  }

  function halt() {
    if (request !== null) cancel(request);
    request = null;
    last = null;
  }

  function setPlaying(on) {
    if (on === playing) return;
    playing = on;
    // The painting goes on with or without music.
    if (painter.song) return;
    halt();
    if (reducedMotion) {
      if (on) stand();
      else doze();
      return;
    }
    if (!on) {
      doze();
      return;
    }
    // The first time it gets going; later it carries on with what it was doing.
    if (s.length === 0) start(action);
    else {
      nodes.zzz.style.display = 'none';
      s.enter(s.phase);
    }
    request = frame(loop);
  }

  // Each skin has its own mascot.
  function dress() {
    const name = root.dataset.mascot;
    s.mascot = Object.hasOwn(CAST, name ?? '') ? name : DEFAULT_MASCOT;
    const { palette, food } = CAST[s.mascot];
    drawings = CAST[s.mascot].poses;
    const colors = { ...palette, ...PROP_COLORS };
    const prop = (drawing, scale) => sprite({ x: PROPS[drawing] }, colors, scale);
    nodes.pet.innerHTML = sprite(drawings, palette, SIZE / 16);
    poses = new Map([...nodes.pet.querySelectorAll('g')].map((g) => [g.dataset.pose, g]));
    for (const g of poses.values()) g.style.display = 'none';
    posed = null;
    nodes.food.innerHTML = prop(food, 1.6);
    nodes.ball.innerHTML = prop('ball', 1.25);
    nodes.towel.innerHTML = prop('towel', 1.6);
    nodes.lotus.innerHTML = prop('lotus', 2);
    nodes.mic.innerHTML = prop('mic', 1.4);
    if (painter.song) s.pose('stand');
    else if (!playing) doze();
    else if (reducedMotion) stand();
  }

  const observer = new MutationObserver(dress);
  observer.observe(root, { attributes: true, attributeFilter: ['data-mascot', 'data-band'] });
  dress();

  return {
    get action() {
      return action;
    },
    start,
    update,
    setPlaying,
    setLoading,
    // How much of the cover is painted, from 0 to 1.
    get painted() {
      return painter.painted;
    },
    destroy() {
      halt();
      observer.disconnect();
      stage.remove();
      lane.remove();
      windowEl.classList.remove('with-pet');
    },
  };
}
