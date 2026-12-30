// The llama is seen from the side, so it is drawn pose by pose. It faces left.
import { BLANK, put, shiftHead } from './grid.js';

const TOP = [BLANK, '...o..o.........', '...oooo.........', '..offffo........', '.offefffo.......', '.ofpfffo........',
  '..ooofffo.......', '....offfo.......', '....offfooooooo.', '....offrrrrrrrfo', '....offryyyyyrfo', '....offrtttttrfo',
  '.....offffffffo.'];
const stand = [...TOP, '.....ofooooofo..', '.....oo....oo...', '....oo......oo..'];
const together = ['.....ofooooofo..', '......oo..oo....', '......oo..oo....'];
const eat = [...Array(7).fill(BLANK), '......oooooooo..', '.....offffffffo.', '....offrrrrrrrfo', '...offfryyyyyrfo',
  'o.offffrtttttrfo', 'oofffooffffffffo', 'offefo.ofooooofo', 'ofpffo.oo....oo.', '.oooo.oo......oo'];
const sit = [BLANK, BLANK, ...stand.slice(1, 13), '....offffffffffo', '.....oooooooooo.'];

// Its head turned the other way, over its back.
const turned = stand.map((row, y) => {
  if (y < 1 || y > 6) return row;
  const out = [...BLANK];
  [...row].forEach((key, x) => { if (key !== '.') out[12 - x] = key; });
  return out.join('');
});

export const llama = {
  food: 'grass',
  palette: { o: '#8a4a26', f: '#f6e6cf', e: '#2a140c', p: '#e8786a', r: '#c2452d', y: '#f4b53f', t: '#1f7a6d', a: '#c2452d' },
  poses: {
    stand,
    walk: [...TOP, ...together],
    walk2: stand,
    // It dances by sinking a step and coming up.
    bob: [BLANK, BLANK, ...TOP.slice(1, 12), ...together],
    eat,
    chew: put(eat, [[1, 15, 'f'], [2, 15, 'o']]),
    sleep: [...Array(8).fill(BLANK), '..oooo..oooooo..', '.offffoorrrrrro.', 'offooffryyyyyrfo', 'ofpfffortttttrfo',
      '.ooooofffffffffo', '..offfffffffffo.', '...ooooooooooo..', BLANK],
    meditate: put(sit, [[3, 5, 'o'], [4, 5, 'o']]),
    look_left: stand,
    look_right: turned,
    look_up: shiftHead(stand, 1, 7, 0, -1),
    look_down: shiftHead(stand, 1, 7, -1, 1),
    sit,
    climb: [...TOP, ...together],
    climb2: stand,
  },
};
