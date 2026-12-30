// The lucky cat sits to the left, so that its waving paw has room.
import { BLANK, blank, mirrored, put, range, shiftHead } from './grid.js';

const HAPPY = ['offoff', 'ofofof'];
const OPEN = ['ofofff', 'ofofff'];
const SHUT = ['offfff', 'ofooff'];
const FEET = ['..oooffooo..', '...oo..oo...'];

function body(eyes, { mouth = 'opfffo', feet = FEET } = {}) {
  const head = ['......', '.oo...', '.oro..', '.orfoo', '.offff', 'offfff', ...eyes, mouth, '.offff', '..orrr'];
  const rows = [...mirrored(head), '..offyyffo..', '..offyyffo..', '..offffffo..', ...feet];
  return rows.map((row) => `.${row}...`);
}

const UP = [[13, 2, 'o'], [14, 2, 'o'], [12, 3, 'o'], [13, 3, 'f'], [14, 3, 'f'], [15, 3, 'o'], [12, 4, 'o'], [13, 4, 'p'],
  [14, 4, 'f'], [15, 4, 'o'], [12, 5, 'o'], [13, 5, 'f'], [14, 5, 'f'], [15, 5, 'o'], [13, 6, 'o'], [14, 6, 'f'], [15, 6, 'o'],
  [13, 7, 'o'], [14, 7, 'f'], [15, 7, 'o'], [13, 8, 'o'], [14, 8, 'f'], [15, 8, 'o'], [12, 9, 'o'], [13, 9, 'f'], [14, 9, 'o'],
  [12, 10, 'o'], [13, 10, 'o']];
const LOW = [[13, 8, 'o'], [14, 8, 'o'], [12, 9, 'o'], [13, 9, 'f'], [14, 9, 'f'], [15, 9, 'o'], [12, 10, 'o'], [13, 10, 'p'],
  [14, 10, 'f'], [15, 10, 'o'], [11, 11, 'o'], [12, 11, 'f'], [13, 11, 'f'], [14, 11, 'f'], [15, 11, 'o'], [12, 12, 'o'],
  [13, 12, 'o'], [14, 12, 'o']];

const stand = body(OPEN);
const walk = body(OPEN, { feet: ['..oooffooo..', '...oo.......'] });
const walk2 = body(OPEN, { feet: ['..oooffooo..', '.......oo...'] });
const sleep = body(SHUT, { feet: ['..oooooooo..', '............'] });
const noFace = (rows) => blank(rows, range(6, 10), range(2, 12));

// Eyes and mouth move over the face, on top of the head turning.
function look(dx, dy) {
  const face = range(6, 9).flatMap((y) => range(3, 11).filter((x) => !'f.'.includes(stand[y][x])).map((x) => [x, y, stand[y][x]]));
  const moved = put(put(stand, face.map(([x, y]) => [x, y, 'f'])), face.map(([x, y, key]) => [x + dx, y + dy, key]));
  return shiftHead(moved, 1, 10, dx, dy);
}

const behind = blank(noFace(stand), range(11, 14), range(4, 10));

export const luckyCat = {
  food: 'fish',
  palette: { o: '#1b293a', f: '#fffaf0', p: '#f08a8a', r: '#c2362b', y: '#e0a526', a: '#17457a' },
  poses: {
    stand,
    walk,
    walk2,
    dance: put(body(HAPPY), UP),
    dance2: put(body(HAPPY), LOW),
    eat: body(HAPPY, { mouth: 'opfooo' }),
    chew: body(HAPPY),
    sleep,
    meditate: sleep,
    look_left: look(-1, 0),
    look_right: look(1, 0),
    look_up: look(0, -1),
    look_down: look(0, 1),
    sit: put([...behind.slice(0, 14), '...oooooooo.....', BLANK], [[12, 13, 'o'], [13, 13, 'o'], [14, 12, 'o'], [14, 11, 'o'], [14, 10, 'r']]),
    climb: noFace(walk),
    climb2: noFace(walk2),
  },
};
