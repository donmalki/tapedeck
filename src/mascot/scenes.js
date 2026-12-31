// What the mascot does. Each scene draws one moment of itself on the stage `s`
// (see pet.js), and may answer with how high it is off the floor and its tilt.
export const SIZE = 24;

export const between = (a, b) => a + Math.random() * (b - a);
export const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

const CONFETTI = ['#ffd23f', '#ff5fa2', '#4fd8ff', '#8dff7a'];

const walking = (s, every = 0.22) => s.beat(every, 'walk', 'walk2');
const dancing = (s, every = 0.34) => s.beat(every, 'dance', s.has('dance2') ? 'dance2' : 'bob');

// The sky fades in behind the far end of the title bar.
function sky(s, mode, fade) {
  const { sky: node, sun, shoot } = s.nodes;
  const left = s.min() - 12;
  const bar = s.title();
  const width = s.width() - left;
  node.style.display = '';
  node.style.transform = `translate(${left}px, ${bar.y}px)`;
  node.style.width = `${width}px`;
  node.style.height = `${bar.b - bar.y}px`;
  node.style.opacity = clamp(Math.min(s.t / fade, (s.length - s.t) / fade), 0, 1);
  node.classList.toggle('dawn', mode === 'dawn');
  node.classList.toggle('night', mode === 'night');
  sun.style.display = mode === 'night' ? 'none' : '';
  shoot.style.display = 'none';
  return { node, sun, shoot, width };
}

// A sun that sets, or rises from under the bar. Answers how far along it is.
function sun(s, dawn) {
  const view = sky(s, dawn ? 'dawn' : 'dusk', 2.5);
  const k = Math.min(1, s.t / s.length);
  // How much of the night is in the sky.
  view.node.style.setProperty('--dusk', dawn ? clamp(1 - (k - 0.1) / 0.5, 0, 1) : clamp((k - 0.35) / 0.55, 0, 1));
  const height = dawn ? 32 - clamp((k - 0.15) / 0.7, 0, 1) * 28 : 2 + k * 30;
  view.sun.style.transform = `translate(${view.width - 30}px, ${height}px)`;
  return k;
}

// Walks to its seat at the end of the bar. Answers true once it is there.
function seated(s, dt) {
  if (s.phase === 'watch') return true;
  walking(s);
  if (s.go(s.target, 26, dt)) s.enter('watch');
  return false;
}

function sit(s) {
  s.pose('sit');
  s.face = -1;
}

export const SCENES = {
  walk(s, dt) {
    walking(s);
    s.go(s.target, 26, dt);
  },

  // Head up, down or to a side, and back to the front in between.
  idle(s, dt) {
    s.gazeLeft -= dt;
    if (s.gazeLeft <= 0) {
      const sides = ['look_left', 'look_right', 'look_up', 'look_down'].filter((name) => name !== s.gaze);
      s.gaze = s.gaze === 'stand' ? sides[Math.floor(Math.random() * sides.length)] : 'stand';
      s.gazeLeft = s.gaze === 'stand' ? between(1.8, 3.2) : between(1, 1.8);
    }
    s.pose(s.gaze);
  },

  // Breathes slowly, rising a little off a lotus, inside a soft glow.
  meditate(s) {
    s.pose('meditate');
    s.face = 1;
    const rise = clamp(Math.min(s.t / 3, (s.length - s.t) / 2), 0, 1);
    const breath = Math.sin(s.t * Math.PI / 2.5);
    const lift = rise * (3 + breath);
    s.place(s.nodes.lotus, s.x + 2, s.floor() + SIZE - 7);
    s.nodes.lotus.style.opacity = rise;
    s.place(s.nodes.aura, s.x - 8, s.floor() - 8 - lift, `scale(${1 + breath * 0.12})`);
    s.nodes.aura.style.opacity = rise * (0.75 + breath * 0.25);
    return { lift };
  },

  eat(s) {
    s.beat(0.4, 'eat', 'chew');
    const left = 0.35 + 0.65 * Math.max(0, 1 - s.t / s.length);
    s.place(s.nodes.food, s.x - 14, s.floor() + SIZE - 13, `scale(${left})`);
  },

  sleep(s) {
    s.pose('sleep');
    s.place(s.nodes.zzz, s.x + 18, s.floor() - 1 - (s.t % 3) * 2);
    s.nodes.zzz.style.opacity = 1 - (s.t % 3) / 4;
  },

  dance(s) {
    dancing(s);
    s.face = Math.floor(s.t / 1.4) % 2 ? -1 : 1;
    return { lift: Math.abs(Math.sin(s.t * 7)) * 4 };
  },

  // Chases a ball along the bar and bats it away.
  play(s, dt) {
    walking(s, 0.18);
    const reached = s.go(s.ball.x < s.x ? s.ball.x + 8 : s.ball.x - 16, 50, dt);
    const { ball } = s;
    if (reached && ball.up < 4 && Math.abs(ball.speed) < 25) {
      const away = ball.x - s.min() < 50 ? 1 : s.max() - ball.x < 50 ? -1 : Math.sign(ball.x - s.x) || 1;
      ball.speed = away * between(55, 100);
      ball.up = 13;
    }
    ball.x += ball.speed * dt;
    ball.speed *= 0.96 ** (dt * 30);
    ball.up = Math.max(0, ball.up - 30 * dt);
    if (ball.x < s.min() || ball.x > s.max() + 14) {
      ball.speed *= -1;
      ball.x = clamp(ball.x, s.min(), s.max() + 14);
    }
    s.place(s.nodes.ball, ball.x, s.floor() + SIZE - 10 - ball.up, `rotate(${ball.x * 9}deg)`);
  },

  // Sits with its back to us while the sun sets.
  sunset(s, dt) {
    sun(s, false);
    if (seated(s, dt)) sit(s);
  },

  // The same seat at the other end of the day. When the sun is up it gets to its
  // feet and greets it.
  sunrise(s, dt) {
    const k = sun(s, true);
    if (!seated(s, dt)) return undefined;
    if (k < 0.72) sit(s);
    else if (k < 0.8) { s.pose('look_up'); s.face = -1; }
    else {
      dancing(s, 0.4);
      s.face = -1;
      return { lift: Math.abs(Math.sin(s.t * 6)) * 3 };
    }
    return undefined;
  },

  // A clear night, and twice a star falls. It perks up to watch each one.
  stars(s, dt) {
    const { shoot, width } = sky(s, 'night', 2);
    if (seated(s, dt)) sit(s);
    let lift = 0;
    for (const [at, from, high] of [[6, 0.64, 2], [12.5, 0.48, 6]]) {
      const k = (s.t - at) / 0.9;
      if (k >= 0 && k <= 1) {
        shoot.style.display = '';
        shoot.style.transform = `translate(${width * from - k * 90}px, ${high + k * 16}px) rotate(-10deg)`;
        shoot.style.opacity = Math.min(1, (1 - k) * 2);
      }
      if (k > 0.6 && k < 2.2) lift = Math.abs(Math.sin((k - 0.6) * 6)) * 3;
    }
    return { lift };
  },

  // A dive head first into a pool on the bar, a swim, and a rub down.
  bathe(s, dt) {
    const water = s.floor() + SIZE - 11;
    const inPool = { x: s.poolX + 11, y: s.floor() };
    let lift = 0;
    let tilt = 0;
    if (s.phase !== 'dry') {
      const grown = s.phase === 'go' ? Math.min(1, s.t * 2) : 1;
      s.place(s.nodes.pool, s.poolX, water, `scaleY(${grown})`);
    }
    if (s.phase === 'go') {
      walking(s);
      if (s.go(s.target, 30, dt) && s.t > 0.6) s.enter('dive');
    } else if (s.phase === 'dive') {
      const k = Math.min(1, s.since / 0.8);
      s.pose('stand');
      s.hop(s.from, inPool, k, 9);
      tilt = -150 * k;
      if (k === 1) {
        s.splash(s.poolX + 23, water + 2, 16, 55);
        s.enter('swim');
      }
    } else if (s.phase === 'swim') {
      dancing(s, 0.5);
      s.face = Math.floor(s.since / 1.6) % 2 ? 1 : -1;
      s.x = inPool.x + Math.sin(s.since * 2) * 7;
      // Head and shoulders out; what is below the water line is cut off.
      s.y = s.floor() + Math.sin(s.since * 7) * 1.5;
      s.nodes.pet.style.clipPath = `inset(0 0 ${(s.y + SIZE - water - 2).toFixed(1)}px 0)`;
      if (Math.random() < dt * 9) s.splash(s.x + 12, water + 1, 2, 32);
      if (s.since > 4.5) {
        s.nodes.pet.style.clipPath = '';
        s.y = s.floor();
        s.splash(s.poolX + 23, water, 8, 40);
        s.enter('out');
      }
    } else if (s.phase === 'out') {
      const k = Math.min(1, s.since / 0.6);
      s.pose('walk');
      s.hop(s.from, { x: s.poolX + 44, y: s.floor() }, k, 8);
      if (k === 1) s.enter('dry');
    } else {
      s.x = Math.min(s.from.x, s.max());
      s.y = s.floor();
      if (s.since < 1.2) {
        // A shake that throws the water off.
        s.pose('stand');
        s.x += Math.sin(s.since * 60) * 1.8;
        if (Math.random() < dt * 30) s.splash(s.x + 12, s.y + 10, 2, 45);
      } else {
        s.beat(0.25, 'stand', 'look_down');
        s.place(s.nodes.towel, s.x + 4 + Math.sin(s.since * 14) * 4, s.floor() + 1);
        if (s.since > 3.4) s.done();
      }
    }
    return { lift, tilt };
  },

  // A number on stage: sings, steps side to side, spins, jumps and takes a bow.
  perform(s, dt) {
    const { lights, mic, notes } = s.nodes;
    const bar = s.title();
    const centre = s.target;
    let lift = 3;
    let tilt = 0;
    let singing = false;
    // The set is up while it walks on.
    const leaving = s.phase === 'bow' ? Math.max(0, (3 - s.since) / 0.8) : 1;
    s.place(lights, centre - 36, bar.y);
    lights.style.height = `${bar.b - bar.y}px`;
    lights.style.opacity = Math.min(1, s.t / 1.2, leaving);
    lights.style.setProperty('--swing', `${Math.sin(s.t * 2.6) * 16}deg`);
    if (s.phase === 'go') {
      lift = 0;
      walking(s);
      if (s.go(centre, 40, dt) && s.t > 1) s.enter('show');
    } else if (s.phase === 'show') {
      // With no mouth to open, the llama sings with its head up.
      const open = s.has('dance') ? 'eat' : 'look_up';
      const { since } = s;
      s.x = centre;
      s.face = 1;
      if (since < 2.4) {
        singing = true;
        s.beat(0.3, open, 'stand');
      } else if (since < 4.8) {
        const sway = (since - 2.4) * Math.PI / 0.6;
        walking(s, 0.2);
        s.x = centre + Math.sin(sway) * 9;
        s.face = Math.cos(sway) < 0 ? 1 : -1;
        lift += Math.abs(Math.sin(since * 10)) * 2;
      } else if (since < 6) {
        // A full turn, drawn as the sprite narrowing and widening.
        s.pose('stand');
        s.face = Math.cos((since - 4.8) * Math.PI / 0.3);
        lift += 1;
      } else if (since < 7.4) {
        dancing(s, 0.35);
        lift += Math.abs(Math.sin((since - 6) * Math.PI / 0.7)) * 6;
      } else {
        singing = true;
        s.beat(0.3, open, s.has('dance') ? 'dance' : 'stand');
      }
      if (since > 9.4) s.enter('bow');
    } else {
      s.x = centre;
      s.face = 1;
      s.pose('look_down');
      tilt = s.since < 1.8 ? -28 * Math.sin(Math.min(1, s.since / 1.8) * Math.PI) : 0;
      if (s.since > 0.3 && s.since < 2 && Math.random() < 0.5) {
        s.splash(centre + between(-20, 40), bar.y + 8, 3, 30, CONFETTI);
      }
    }
    if (s.phase !== 'go') s.place(mic, centre - 6, s.floor() + SIZE - 3 - 15);
    notes.style.display = 'none';
    if (singing) {
      s.place(notes, centre + 20, s.floor() + 8);
      [...notes.children].forEach((note, i) => {
        const k = (s.t * 0.7 + i / 3) % 1;
        note.style.transform = `translate(${i * 7 + Math.sin(k * 8) * 3}px, ${6 - k * 14}px)`;
        note.style.opacity = 1 - k;
      });
    }
    if (s.phase === 'bow' && s.since > 3) s.done();
    return { lift, tilt };
  },

  // Takes out a ladder, climbs down to the bars, rides them, and climbs back.
  ride(s, dt) {
    // Over the last bars: beside them is the link.
    const foot = { x: s.box(s.bars.at(-1)).r - SIZE, y: s.box(s.bars[0].parentElement).y - SIZE };
    const head = { x: foot.x, y: s.floor() };
    const top = s.title().b - 2;
    const [first, second] = [s.bars.length - 6, Math.floor(s.bars.length / 2) - 1];
    const climb = (a, b, k) => {
      s.x = b.x;
      // One rung at a time.
      s.y = a.y + (b.y - a.y) * (Math.round(k * 7) / 7);
      s.beat(0.22, 'climb', 'climb2');
      s.face = 1;
    };
    let reach = 1;
    if (s.phase === 'fetch') {
      walking(s);
      if (s.go(head.x, 45, dt)) s.enter('unfold');
    } else if (s.phase === 'unfold') {
      s.pose('look_down');
      reach = Math.min(1, s.since / 0.7);
      if (reach === 1) s.enter('down');
    } else if (s.phase === 'down') {
      climb(head, foot, Math.min(1, s.since / 2));
      if (s.since >= 2) s.enter('mount');
    } else if (s.phase === 'mount') {
      const k = Math.min(1, s.since / 0.5);
      s.pose('walk');
      s.hop(foot, s.onBar(first), k, 8);
      if (k === 1) {
        s.bar = first;
        s.enter('bars');
      }
    } else if (s.phase === 'bars') {
      // Halfway through, a hop to another bar further along.
      if (s.since > 3 && s.since < 3.5) {
        s.pose('walk');
        s.hop(s.onBar(first), s.onBar(second), (s.since - 3) / 0.5, 8);
        s.bar = second;
      } else {
        const at = s.onBar(s.bar);
        s.x = at.x;
        s.y = at.y;
        s.beat(0.5, 'stand', 'dance');
      }
      if (s.since > 6.5) s.enter('dismount');
    } else if (s.phase === 'dismount') {
      const k = Math.min(1, s.since / 0.7);
      s.pose('walk');
      s.hop(s.from, foot, k, 10);
      if (k === 1) s.enter('up');
    } else if (s.phase === 'up') {
      climb(foot, head, Math.min(1, s.since / 2));
      if (s.since >= 2) s.enter('stow');
    } else {
      s.pose('look_down');
      reach = Math.max(0, 1 - s.since / 0.6);
    }
    if (s.phase !== 'fetch') {
      s.place(s.nodes.ladder, foot.x + 5, top);
      s.nodes.ladder.style.height = `${(foot.y + SIZE - top) * reach}px`;
    }
    if (s.phase === 'stow' && reach === 0) s.done();
  },

  // Only while the wave of the music shows: takes out a surfboard, drops in, rides
  // the wave with a full turn halfway, and jumps back up.
  surf(s, dt) {
    const sea = s.box(s.bars[0].parentElement);
    const width = sea.r - sea.x;
    const start = { x: sea.r - SIZE - 6, y: s.floor() };
    // On the wave, feet on the board, when it is in the middle of the pet.
    const riding = (x) => sea.y + s.waveAt(x + SIZE / 2 - sea.x) - SIZE - 1;
    // From one side to the other and back, always starting on the right.
    const across = (t) => sea.x + 4 + ((width - SIZE - 8) * (1 + Math.cos(t * 1.1))) / 2;
    const { board } = s.nodes;
    let tilt = 0;
    let size = 1;

    if (!s.waving() && ['drop', 'surf'].includes(s.phase)) s.enter('back');
    if (s.phase === 'fetch') {
      walking(s);
      if (s.go(clamp(start.x, s.min(), s.max()), 60, dt)) s.enter('board');
      return {};
    }
    if (s.phase === 'board' || s.phase === 'stow') {
      // Stands it up at its side.
      const out = s.phase === 'board';
      size = out ? Math.min(1, s.since / 0.4) : Math.max(0, 1 - s.since / 0.4);
      s.pose(out ? 'look_right' : 'stand');
      s.face = 1;
      s.place(board, s.x + 14, s.y + SIZE / 2 - 2, `rotate(90deg) scale(${size})`);
      if (out && s.since > 1) s.enter('drop');
      if (!out && size === 0) s.done();
      return {};
    }
    if (s.phase === 'drop') {
      const k = Math.min(1, s.since / 0.7);
      s.pose('dance');
      s.hop(s.from, { x: across(0), y: riding(across(0)) }, k, 12);
      if (k === 1) {
        s.splash(s.x + SIZE / 2, s.y + SIZE, 14, 50);
        s.lean = 0;
        s.enter('surf');
      }
    } else if (s.phase === 'surf') {
      const x = across(s.since);
      s.face = Math.sin(s.since * 1.1) > 0 ? 1 : -1;
      s.x = x;
      // The line shakes: the board follows it as something with weight would.
      const ease = 1 - Math.exp(-dt * 9);
      s.y += (riding(x) - s.y) * ease;
      const slope = s.waveAt(x + SIZE - sea.x) - s.waveAt(x - sea.x);
      s.lean += (clamp(Math.atan2(slope, SIZE) * 57, -28, 28) - s.lean) * ease;
      tilt = s.lean;
      const turn = (s.since - 5) / 0.8;
      if (turn > 0 && turn < 1) {
        s.pose('dance');
        s.lift = Math.sin(turn * Math.PI) * 18;
        tilt += turn * 360;
        s.landed = false;
      } else {
        s.beat(0.45, 'stand', 'dance');
        s.lift = 0;
        if (turn >= 1 && !s.landed) {
          s.landed = true;
          s.splash(s.x + SIZE / 2, s.y + SIZE, 16, 60, CONFETTI);
        }
      }
      // Spray off the back of the board.
      if (Math.random() < dt * 14 && !s.lift) s.splash(s.x + SIZE / 2 + s.face * 10, s.y + SIZE, 1, 22);
      if (s.since > 11.4) s.enter('back');
    } else {
      const k = Math.min(1, s.since / 0.7);
      s.lift = 0;
      s.pose('dance');
      s.hop(s.from, { x: clamp(start.x, s.min(), s.max()), y: s.floor() }, k, 12);
      if (k === 1) s.enter('stow');
    }
    const lift = s.phase === 'surf' ? s.lift : 0;
    // Under its feet, whichever way up it is.
    const angle = tilt / 57.3;
    const reach = SIZE / 2 + 1;
    s.place(board, s.x + SIZE / 2 - 15 - Math.sin(angle) * reach, s.y - lift + SIZE / 2 - 2.5 + Math.cos(angle) * reach, `rotate(${tilt}deg)`);
    // The drawing is mirrored before it is turned.
    return { lift, tilt: tilt * s.face };
  },
};
