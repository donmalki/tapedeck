// While a YouTube song is on its way the mascot paints its cover, as far as the
// song has loaded. Once the song is here it hangs the cover and goes back up.
// The music never waits for it. `s` is the stage of pet.js.
import { clamp, SIZE } from './scenes.js';

const COVER = 96;
const SMALL = 0.5; // of the cover: the canvas on the easel
const TINY = 20 / COVER; // and the one in the title bar, with the window rolled up
const ROWS = 7; // strokes to a painting
const PAPER = '#f7f2e6';
const PAINTS = ['#ffd23f', '#ff5fa2', '#4fd8ff', '#8dff7a'];
const NO_COVER = '/icon.svg';
// Where the head and the painting hand are, for those not built like the rest.
const BUILD = { llama: { head: 5, hand: 12 }, luckycat: { head: 6, hand: 5, mirrored: true } };

const lerp = (a, b, k) => a + (b - a) * k;
const ease = (k) => k * k * (3 - 2 * k);
const arc = (k) => Math.sin(clamp(k, 0, 1) * Math.PI);

// Where the brush is after this share of the painting: to and fro, from the top down.
function brushAt(share) {
  const k = Math.min(share, 0.999) * ROWS;
  const row = Math.floor(k);
  const along = k - row;
  return { x: COVER * (row % 2 ? 1 - along : along), y: (row + 0.5) * COVER / ROWS + Math.sin(along * 19 + row) * 2.2 };
}

function loadPicture(url) {
  const image = new Image();
  image.referrerPolicy = 'no-referrer';
  image.src = url;
  return image;
}

const ready = (image) => Boolean(image?.complete && image.naturalWidth);

// The whole of an image inside the square, as the player shows it.
function drawCover(ink, image) {
  const scale = COVER / Math.max(image.naturalWidth, image.naturalHeight);
  const [width, height] = [image.naturalWidth * scale, image.naturalHeight * scale];
  ink.drawImage(image, (COVER - width) / 2, (COVER - height) / 2, width, height);
}

function makeCanvas(node) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = COVER;
  node.append(canvas);
  return canvas.getContext('2d');
}

export function createPainter(s, { windowEl, clear, picture = loadPicture }) {
  const { nodes } = s;
  // Made with the first painting.
  let inks = null;
  let song = null; // the one being painted, or null when it has nothing to do
  let image = null;
  let phase = null;
  let since = 0;
  let clock = 0;
  let goal = 0; // how much of the song has loaded
  let shown = 0; // how much is to be seen painted, a little behind
  let drawn = 0;
  let atArrival = 0;
  let arrived = false;
  let from = null;
  let homeX = 0;
  let art = null; // the canvas: {x, y, size, angle}
  let swing = null;
  let covered = false; // whether there was a cover before this one
  let falling = {}; // old: the cover before; junk: a canvas thrown away
  let beret = null; // in the air
  let squash = 1;
  let lift = 0;
  let tilt = 0;

  const build = () => ({ head: 8, hand: 9, ...BUILD[s.mascot] });
  const enter = (name) => {
    phase = name;
    since = 0;
    from = { x: s.x, y: s.y };
  };

  // Where everything goes, or null with no player on show.
  function place() {
    const home = clamp(homeX, s.min(), Math.max(s.min(), s.max() - 30));
    if (windowEl.classList.contains('collapsed')) {
      const bar = s.title();
      return { rolled: true, home, pet: { x: home, y: s.floor() }, art: { x: home + SIZE + 6, y: (bar.y + bar.b - COVER * TINY) / 2, size: TINY } };
    }
    // Each source has its own player.
    const now = [...windowEl.querySelectorAll('.now')].find((el) => el.getBoundingClientRect().width > 0);
    if (!now) return null;
    const display = s.box(now.querySelector('.display'));
    const readout = s.box(now.querySelector('.readout'));
    const bottom = display.b - 5;
    const left = lerp(readout.x, readout.r, 0.62) - 24;
    const cover = s.box(now.querySelector('img'));
    return {
      rolled: false, home, now,
      pet: { x: left - SIZE - 14, y: bottom - SIZE },
      art: { x: left, y: bottom - 56, size: SMALL },
      easel: { x: left - 6, y: bottom - 59 },
      slot: { x: cover.x, y: cover.y, size: 1 },
    };
  }

  // --- the canvas ---

  function clean() {
    inks.art.fillStyle = PAPER;
    inks.art.fillRect(0, 0, COVER, COVER);
    shown = drawn = 0;
  }

  function paintTo(share) {
    shown = share;
    if (image.complete && !image.naturalWidth && image.src && !image.src.endsWith(NO_COVER)) image = picture(NO_COVER);
    // Until the cover is here the canvas stays blank; then the brush catches up.
    if (!ready(image)) return;
    const { art: ink } = inks;
    for (; drawn < share; drawn += 0.0025) {
      const at = brushAt(drawn);
      ink.save();
      ink.beginPath();
      // Bristles: each leaves its own trace, a little apart.
      for (let i = 0; i < 6; i++) ink.rect(at.x - 5 + Math.sin(i * 5 + drawn * 40) * 3, at.y - 8.6 + i * 2.9, 10, 3.1);
      ink.clip();
      drawCover(ink, image);
      ink.restore();
    }
    if (share >= 1) drawCover(ink, image);
  }

  function splash(share, count, power) {
    const at = brushAt(share);
    s.splash(art.x + at.x * art.size, art.y + at.y * art.size, count, power, PAINTS);
  }

  function drop(name, at, vx, vy) {
    falling[name] = { x: at.x, y: at.y, size: at.size, vx, vy, turn: 0, t: 0 };
  }

  function throwAway() {
    if (!art) return;
    inks.junk.drawImage(inks.art.canvas, 0, 0);
    drop('junk', art, 70, -110);
  }

  // --- from the beret to the landing ---

  // On a long wait it now and then steps back, to look at its work and at us.
  const resting = () => phase === 'paint' && !arrived && since > 7 && (since - 7) % 4 < 1.5;

  const STEPS = {
    // The beret lands on it, and it hops down while the easel comes up.
    down(at) {
      const k = clamp((since - 0.3) / 0.6, 0, 1);
      art = { ...at.art, size: at.art.size * clamp((since - 0.25) / 0.25, 0, 1), angle: 0 };
      s.face = -1;
      if (k === 0) {
        s.pose('look_up');
        lift = arc(since / 0.3) * 4;
        return;
      }
      s.pose('dance', 'bob');
      s.x = lerp(from.x, at.pet.x, k);
      s.y = lerp(from.y, at.pet.y, k * k) - arc(k) * 8;
      tilt = arc(k) * -18;
      if (k === 1) enter('paint');
    },

    paint(at, dt) {
      Object.assign(s, at.pet, { face: build().mirrored ? 1 : -1 });
      art = { ...at.art, angle: 0 };
      if (resting()) {
        s.face = -1;
        s.pose((since - 7) % 4 < 0.75 ? 'look_right' : 'look_up');
        s.x -= at.rolled ? 0 : 5;
        return;
      }
      // Never back: what is painted stays when the song is asked for again.
      paintTo(shown + Math.max(0, goal - shown) * Math.min(1, dt * 5));
      dab(0.24);
      lift = Math.abs(Math.sin(clock * 9)) * 3;
      if (Math.random() < dt * 2) splash(shown, 1, 25);
      if (arrived) {
        atArrival = shown;
        enter('flourish');
      }
    },

    // The song is here: the rest of it in one go.
    flourish(at, dt) {
      const k = clamp(since / 0.6, 0, 1);
      Object.assign(s, at.pet);
      art = { ...at.art, angle: 0 };
      paintTo(lerp(atArrival, 1, k));
      dab(0.09);
      lift = Math.abs(Math.sin(clock * 20)) * 5;
      if (Math.random() < dt * 25) splash(shown, 2, 50);
      if (k === 1) {
        splash(0.5, 14, 75);
        enter('admire');
      }
    },

    admire(at) {
      s.pose('dance', 'bob');
      s.x = at.pet.x;
      s.y = at.pet.y;
      lift = arc(since / 0.35) * 9;
      art = { ...at.art, angle: Math.sin(since * 25) * 3 };
      if (since < 0.35) return;
      if (at.rolled) stop();
      else enter('carry');
    },

    // It runs under the painting, which wobbles over its head.
    carry(at) {
      const k = clamp(since / 0.8, 0, 1);
      const e = ease(k);
      s.face = 1;
      s.beat(0.08, 'walk', 'walk2');
      s.x = lerp(at.pet.x, at.slot.x + 36, e);
      s.y = at.pet.y;
      lift = Math.abs(Math.sin(k * Math.PI * 3)) * 6;
      art = {
        x: lerp(at.art.x, at.slot.x, e),
        y: lerp(at.art.y, at.slot.y, e) - arc(k) * 14 - lift * 0.5 * (1 - e),
        size: lerp(SMALL, 1, e),
        angle: Math.sin(k * 16) * 7 * (1 - k),
      };
      if (k < 1) return;
      if (covered) drop('old', at.slot, -14, -30);
      covered = false;
      nodes.nail.style.display = 'none';
      swing = { t: 0, size: 13 };
      enter('hang');
    },

    // Up on the frame, which gives under its feet.
    hang(at) {
      const k = clamp((since - 0.15) / 0.4, 0, 1);
      s.face = -1;
      s.pose(k ? 'dance' : 'look_up', 'bob');
      s.x = at.slot.x + 36;
      s.y = lerp(at.pet.y, at.slot.y - SIZE + 5, ease(k)) - arc(k) * 10;
      squash = 1 - arc((since - 0.55) / 0.2) * 0.4;
      if (since < 0.75) return;
      swing = { t: 0, size: 9 };
      beret = { x: s.x + 3, y: s.y - 4, vx: 45, vy: -60, turn: 0, left: 1.1 };
      s.splash(s.x + 12, s.y + 20, 10, 70, PAINTS);
      enter('home');
    },

    // Two somersaults to the title bar, and a landing with a bounce.
    home(at, dt) {
      const k = clamp(since / 0.85, 0, 1);
      s.face = -1;
      if (k < 1) {
        s.pose('dance', 'bob');
        s.x = lerp(from.x, at.home, k);
        s.y = lerp(from.y, s.floor(), k) - arc(k) * 7;
        tilt = 720 * ease(k);
        if (Math.random() < dt * 22) s.splash(s.x + 12, s.y + 12, 1, 30, PAINTS);
        return;
      }
      land(at, (since - 0.85) / 0.5);
    },

    // Nothing is on its way any more: up again, with no painting.
    away(at) {
      const k = clamp(since / 0.6, 0, 1);
      s.pose('walk');
      s.x = lerp(from.x, at.home, k);
      s.y = lerp(from.y, s.floor(), k) - arc(k) * 7;
      if (k === 1) land(at, (since - 0.6) / 0.4);
    },
  };

  const dab = (every) => (s.has('dance') ? s.beat(every, 'dance', 'stand') : s.beat(every, 'bob', 'stand'));

  function land(at, k) {
    s.x = at.home;
    s.y = s.floor();
    squash = 1 - arc(k / 0.3) * 0.4;
    lift = arc((k - 0.3) / 0.7) * 6;
    if (k < 0.3) s.pose('look_down');
    else s.pose('dance', 'bob');
    if (k >= 1) stop();
  }

  // --- drawing ---

  function put(node, on, transform) {
    node.style.display = on ? '' : 'none';
    if (on) node.style.transform = transform();
  }

  // A canvas and a cover hang by the middle of their top edge.
  function hang(node, at) {
    put(node, Boolean(at), () => `translate(${at.x}px, ${at.y}px) scale(${at.size})`);
    if (at) node.firstChild.style.transform = `rotate(${at.angle ?? at.turn}deg)`;
  }

  function draw(at) {
    const turned = `scale(${s.face * (2 - squash)}, ${squash}) rotate(${tilt}deg)`;
    // Squashed on its feet, not around its middle.
    const y = s.y - lift + (1 - squash) * SIZE / 2;
    nodes.pet.style.transform = `translate(${s.x}px, ${y}px) ${turned}`;

    const { head, hand } = build();
    const worn = phase !== 'home' && phase !== 'away';
    put(nodes.beret, worn || beret, () => {
      if (!worn) return `translate(${beret.x}px, ${beret.y}px) rotate(${beret.turn}deg)`;
      // On top of the head, wherever this pose has it. It turns around the middle of the mascot.
      const top = s.rows().findIndex((row) => row[head] !== '.') * SIZE / 16;
      const high = phase === 'down' ? Math.max(0, 1 - since / 0.25) * 16 : 0;
      return `translate(${s.x + 3}px, ${y + 7.5 - high}px) ${turned} translate(${head * SIZE / 16 - 12}px, ${top - 13.5}px)`;
    });
    nodes.beret.style.opacity = worn ? 1 : clamp((beret?.left ?? 0) * 2, 0, 1);

    if (swing) art = { ...at.slot, angle: Math.sin(swing.t * 9) * swing.size * Math.exp(-swing.t * 2.6) };
    hang(nodes.art, art);
    hang(nodes.junk, falling.junk);
    for (const name of ['junk', 'old']) if (falling[name]) nodes[name].style.opacity = clamp(1.3 - falling[name].t * 1.6, 0, 1);
    // The place of the cover, from the song's arrival until the new one is hung.
    const waiting = arrived && !at.rolled && !swing && phase !== 'home';
    hang(nodes.old, falling.old ?? (waiting && covered ? { ...at.slot, angle: 0 } : null));
    put(nodes.nail, waiting && !covered, () => `translate(${at.slot.x}px, ${at.slot.y}px)`);

    const easel = !at.rolled && ['down', 'paint', 'flourish', 'admire', 'carry'].includes(phase);
    put(nodes.easel, easel, () => {
      const k = ease(clamp(phase === 'down' ? since / 0.45 : phase === 'carry' ? 1 - since / 0.3 : 1, 0, 1));
      return `translate(${at.easel.x}px, ${at.easel.y}px) scale(${lerp(0.3, 1, k)}, ${k})`;
    });
    windowEl.classList.toggle('easel-up', easel && phase !== 'carry');

    put(nodes.brush, phase === 'paint' || phase === 'flourish', () => {
      const grip = { x: s.x + 21, y: s.y - lift + hand };
      const stroke = brushAt(shown);
      const tip = resting() ? { x: grip.x + 7, y: grip.y - 12 }
        : { x: art.x + stroke.x * art.size, y: art.y + stroke.y * art.size + Math.sin(clock * 22) * 1.5 };
      nodes.brush.style.width = `${Math.hypot(tip.x - grip.x, tip.y - grip.y)}px`;
      nodes.brush.firstChild.style.background = PAINTS[Math.floor(shown * ROWS) % PAINTS.length];
      return `translate(${grip.x}px, ${grip.y}px) rotate(${Math.atan2(tip.y - grip.y, tip.x - grip.x)}rad)`;
    });
  }

  function move(dt) {
    for (const [name, it] of Object.entries(falling)) {
      it.t += dt;
      it.vy += 420 * dt;
      it.x += it.vx * dt;
      it.y += it.vy * dt;
      it.turn += Math.sign(it.vx) * 70 * dt;
      if (it.t > 0.9) delete falling[name];
    }
    if (beret) {
      beret.left -= dt;
      beret.vy += 130 * dt;
      beret.x += beret.vx * dt;
      beret.y += beret.vy * dt;
      beret.turn += 500 * dt;
      if (beret.left <= 0) beret = null;
    }
    if (swing) swing.t += dt;
  }

  // --- what pet.js calls ---

  // Puts everything away, wherever it was. A new cover is then simply there.
  function stop() {
    song = phase = art = swing = beret = null;
    falling = {};
    arrived = false;
    windowEl.classList.remove('easel-up', 'hanging');
    clear();
  }

  function begin(coming) {
    inks ??= Object.fromEntries(['art', 'old', 'junk'].map((name) => [name, makeCanvas(nodes[name])]));
    const working = phase === 'down' || phase === 'paint';
    if (working && !arrived) {
      throwAway();
    } else {
      // In the middle of hanging the last one, it goes back down from where it is.
      const busy = song !== null;
      stop();
      if (!busy) homeX = s.x;
      const cover = place()?.now?.querySelector('img');
      covered = ready(cover) && !cover.classList.contains('nail');
      if (covered) {
        inks.old.clearRect(0, 0, COVER, COVER);
        drawCover(inks.old, cover);
      }
      enter('down');
    }
    song = coming;
    image = picture(coming.imageUrl ?? NO_COVER);
    goal = 0;
    clean();
  }

  return {
    get song() { return song; },
    get arrived() { return arrived; },
    get painted() { return shown; },
    begin,
    stop,
    progress(share) { goal = share; },

    arrive() {
      arrived = true;
      windowEl.classList.add('hanging');
    },

    // The song is not coming after all.
    cancel() {
      if (phase === 'away') return;
      throwAway();
      art = null;
      enter('away');
    },

    update(dt) {
      clock += dt;
      since += dt;
      const at = place();
      // Rolled up or out of sight with nowhere to hang it.
      if (!at || (at.rolled && ['carry', 'hang', 'home'].includes(phase))) {
        stop();
        return;
      }
      squash = 1;
      lift = tilt = 0;
      STEPS[phase](at, dt);
      if (!song) return;
      move(dt);
      draw(at);
    },

    // With less motion asked for: the canvas fills in, and nothing else moves.
    still(share) {
      const at = place();
      if (!at) {
        stop();
        return;
      }
      phase = 'still';
      squash = 1;
      lift = tilt = 0;
      Object.assign(s, at.pet, { face: -1 });
      s.pose('stand');
      art = { ...at.art, angle: 0 };
      paintTo(Math.max(shown, share));
      draw(at);
    },
  };
}
