// A front view mascot: a big head on a small body. Given the head, the builder
// draws the face, the arms and the legs, and so every pose.
import { BLANK, both, flip, mirrored, put, shiftHead } from './grid.js';

const TORSO = ['....offf', '....offf', '....offf', '.....ooo'];
const LEGS = {
  stand: ['....oo....oo....', '...ooo....ooo...'],
  kick: ['....oo...oo.....', '...ooo....ooo...'],
  step: ['....oo....ooo...', '...ooo..........'],
  sit: ['..oooo....oooo..', BLANK],
};
const DOWN = both([[3, 10, 'o'], [3, 11, 'o'], [3, 12, 'a']]);
// One paw up, the other out: its mirror image makes the dance.
const UP = [[0, 5, 'o'], [1, 5, 'o'], [0, 6, 'a'], [1, 6, 'f'], [1, 7, 'o'], [1, 8, 'o'], [2, 9, 'o'], [3, 10, 'o'],
  [12, 11, 'o'], [13, 12, 'o'], [13, 13, 'a']];
const TAIL = [[12, 13, 'o'], [13, 13, 'o'], [14, 12, 'o'], [14, 11, 'o'], [14, 10, 'a']];

// Dark glasses in place of the eyes. Their shine goes out when these are shut.
const LENSES = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12].flatMap((x) => (x === 7 || x === 8 ? [[x, 6, 'g']] : [[x, 6, 'g'], [x, 7, 'g']]));
const SHINE = [[4, 6, 'w'], [10, 6, 'w']];

// The face is drawn on top of the head, at (dx, dy) from where it usually is.
function face(spec, eyes, mouth, dx = 0, dy = 0) {
  const { eyeY = 6, eyeX = 4, eye = 'e', shine = 'w', lid = 'o', lips: line = 'o', blush = 'p', beak, glasses } = spec;
  const eyeAt = (x) => {
    if (eyes === 'open') return [[x, eyeY, eye], [x + 1, eyeY, eye], [x, eyeY + 1, shine], [x + 1, eyeY + 1, eye]];
    if (eyes === 'happy') return [[x, eyeY + 1, lid], [x + 1, eyeY, lid], [x + 2, eyeY + 1, lid]];
    return [[x, eyeY + 1, lid], [x + 1, eyeY + 1, lid]];
  };
  const wide = mouth === 'open';
  const open = [[7, 8, line], [8, 8, line]];
  let lips;
  if (beak) lips = wide ? [...open, [7, 9, beak], [8, 9, beak]] : [6, 7, 8, 9].map((x) => [x, 7, beak]).concat([[7, 8, beak], [8, 8, beak]]);
  else lips = wide ? [...open, [7, 9, line], [8, 9, line]] : open;
  const cheeks = blush ? [[eyeX - 1, eyeY + 2, blush], [16 - eyeX, eyeY + 2, blush]] : [];
  const move = (pixels, by) => pixels.map(([x, y, key]) => [x + by, y + dy, key]);
  // Glasses sit on the head, and move only as far as it does.
  if (glasses) return [...move([...lips, ...cheeks], dx), ...move(eyes === 'shut' ? LENSES : [...LENSES, ...SHINE], dx / 2)];
  return move([...eyeAt(eyeX), ...eyeAt(14 - eyeX), ...lips, ...cheeks], dx);
}

export function chibi(spec) {
  // back: what the colors of the face turn into when seen from behind.
  const { head, torso = TORSO, legs = {}, arms = DOWN, raised = UP, tail = TAIL, emblem = [], back = {} } = spec;
  const leg = { ...LEGS, ...legs };
  const top = mirrored(head);
  const chest = mirrored(torso);
  const body = (feet, limbs = arms) => put(put([...top, ...chest, ...leg[feet]], emblem), limbs);
  const wear = (rows, ...look) => put(rows, face(spec, ...look));

  const standing = body('stand');
  const sitting = body('sit');
  const dance = wear(body('kick', raised), 'happy', 'open');
  const walk = wear(body('step'), 'open', 'shut');
  const look = (dx, dy) => wear(shiftHead(standing, 1, 10, dx, dy), 'open', 'shut', dx * 2, dy * 2);
  const turned = top.map((row) => [...row].map((key) => back[key] ?? key).join(''));
  const behind = put(put([...turned, ...chest, ...leg.sit], arms), tail);
  const climbing = put([...turned, ...chest, ...leg.step], arms);

  return {
    stand: wear(standing, 'open', 'shut'),
    walk,
    walk2: flip(walk),
    dance,
    dance2: flip(dance),
    eat: wear(standing, 'happy', 'open'),
    chew: wear(standing, 'happy', 'shut'),
    sleep: wear(sitting, 'shut', 'shut'),
    meditate: wear(sitting, 'shut', 'shut'),
    look_left: look(-1, 0),
    look_right: look(1, 0),
    look_up: look(0, -1),
    look_down: look(0, 1),
    // From behind there is no face.
    sit: behind,
    climb: climbing,
    climb2: flip(climbing),
  };
}
