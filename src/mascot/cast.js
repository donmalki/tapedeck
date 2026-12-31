// Who lives in the title bar. A skin names one with "mascot"; without it, the
// frog. In each palette: o is the outline, f the body, a an accent.
import { chibi } from './chibi.js';
import { both } from './grid.js';
import { llama } from './llama.js';
import { luckyCat } from './lucky.js';

export const DEFAULT_MASCOT = 'frog';

// Things that are not a mascot.
export const PROPS = {
  grass: ['..........', '.g...g....', '.g..gg..g.', 'gg..g..gg.', '.gg.g.gg..', '.gggggg.g.', '..gggggg..', '..gggggg..'],
  battery: ['...oo...', '..oooo..', '..oaao..', '..oaao..', '..oooo..', '..oaao..', '..oaao..', '..oooo..'],
  fish: ['..........', '....aaa...', 'a..aaaaaa.', 'aaaaaaaawa', 'aaaaaaaaaa', 'a..aaaaaa.', '....aaa...', '..........'],
  fruit: ['....gg..', '...g....', '.aaaaa..', 'aawaaaa.', 'aaaaaaa.', 'aaaaaaa.', '.aaaaa..', '..aaa...'],
  bread: ['..........', '..bbbbbb..', '.bccccccb.', 'bccccccccb', 'bbccccccbb', '.bccccccb.', '.bbbbbbbb.', '..........'],
  bug: ['........', '..w..w..', '.wwoww..', '..wooww.', '..oooo..', '...oo...', '..o..o..', '........'],
  star: ['....y....', '...yyy...', 'yyyywyyyy', '.yyyyyyy.', '..yyyyy..', '.yyy.yyy.', '.y.....y.', '.........'],
  ball: ['..oooo..', '.oaaffo.', 'oaaafffo', 'oaaafffo', 'offfaaao', 'offfaaao', '.offaao.', '..oooo..'],
  towel: ['aaaaaaaaaa', 'ffffffffff', 'aaaaaaaaaa', 'a.a.a.a.a.'],
  mic: ['.mm.', 'mllm', 'mllm', '.mm.', '.ss.', '.ss.', '.ss.', '.ss.', '.ss.', '.ss.', 'ssss'],
  lotus: ['....pp....', '.pp.pp.pp.', 'pppppppppp', '.pppppppp.'],
};

// Colors of the props that are the same whoever uses them.
export const PROP_COLORS = {
  g: '#6f9d3a', w: '#ffffff', b: '#a8621f', c: '#e8b86d', y: '#ffd23f', m: '#3a3f47', l: '#c9d1da', s: '#8b939d', p: '#f39ac0',
};

const mascot = (spec, palette, food) => ({ poses: chibi(spec), palette, food });

// The one: green all over, with dark glasses and a long black coat. The coat is
// pure black, so its skin needs a display that is not.
const neoCat = {
  head: ['........', '..f.....', '..ff....', '..fof...', '..foffff', '..ffffff', '..ffffff', '..ffffff', '..ffffff', '...fffff'],
  glasses: true,
  blush: null,
  torso: ['..kkkklf', '..kkkklk', '..kkkklk', '..kkkklk'],
  legs: {
    stand: ['.kkkkkk..kkkkkk.', '.kkk.ff..ff.kkk.'],
    kick: ['kkkkkk.ff.kkkkkk', 'kkk..ff...kkk.kk'],
    step: ['.kkkkkk..ffkkkk.', '.kkk.ff....kkkk.'],
    sit: ['.kkkkkkllkkkkkk.', 'kkkkkkkkkkkkkkkk'],
  },
  arms: both([[1, 11, 'k'], [1, 12, 'k'], [1, 13, 'f'], [3, 11, 'l'], [3, 12, 'l']]),
  raised: [[0, 5, 'f'], [0, 6, 'f'], [1, 6, 'k'], [0, 7, 'k'], [1, 7, 'k'], [1, 8, 'k'], [1, 9, 'k'], [2, 9, 'k'],
    [14, 10, 'k'], [14, 11, 'k'], [15, 11, 'k'], [15, 12, 'f']],
  tail: [[14, 12, 'f'], [15, 11, 'f'], [15, 10, 'f'], [15, 9, 'a']],
};

const frog = {
  head: ['........', '...oo...', '..offo..', '..offfoo', '.offffff', 'offfffff', 'offfffff', 'offfffff', '.offffff', '..oooooo'],
  eyeY: 3,
  emblem: [[7, 11, 'w'], [8, 11, 'w'], [7, 12, 'w'], [8, 12, 'w']],
  tail: [],
};

const fox = {
  head: ['.o......', '.oo.....', '.oao....', '.oafoooo', '.offffff', 'offfffff', 'offfffff', 'offfffff', '.owwwwww', '..oooooo'],
  eye: 'o',
  back: { w: 'f' },
  emblem: [[7, 10, 'w'], [8, 10, 'w'], [7, 11, 'w'], [8, 11, 'w']],
  tail: [[12, 13, 'o'], [13, 13, 'o'], [14, 12, 'f'], [15, 11, 'o'], [14, 11, 'f'], [15, 10, 'w'], [14, 10, 'w'], [14, 9, 'o']],
};

const penguin = {
  head: ['........', '.....ooo', '...oofff', '..offfff', '..offfff', '.offwwwf', '.ofwwwwf', '.ofwwwww', '.ofwwwww', '..oooooo'],
  eye: 'e',
  beak: 'b',
  back: { w: 'f' },
  emblem: [[6, 10, 'w'], [7, 10, 'w'], [8, 10, 'w'], [9, 10, 'w'], [6, 11, 'w'], [7, 11, 'w'], [8, 11, 'w'], [9, 11, 'w'],
    [7, 12, 'w'], [8, 12, 'w']],
  tail: [],
};

const android = {
  head: ['.......a', '.......o', '...ooooo', '..offfff', '..offfff', 'aoffffff', 'aoffffff', 'aoffffff', '..offfff', '...ooooo'],
  blush: 'a',
  emblem: [[6, 11, 'a'], [7, 11, 'a'], [8, 11, 'a'], [9, 11, 'a']],
  tail: [],
};

const duck = {
  head: ['........', '......o.', '....oooo', '...offff', '..offfff', '..offfff', '..offfff', '..offfff', '...offff', '....oooo'],
  eye: 'o',
  beak: 'b',
  tail: [[12, 12, 'o'], [13, 12, 'o'], [14, 11, 'o'], [13, 11, 'f']],
};

const golem = {
  head: ['........', '........', '..oooooo', '..ofgfff', '..offffg', '..offfff', '..ofgfff', '..offfff', '..offffg', '..oooooo'],
  eye: 'a',
  shine: 'a',
  blush: null,
  torso: ['..oooooo', '..offgff', '..offfff', '..oooooo'],
  tail: [],
};

const owl = {
  head: ['........', '..o.....', '..oo....', '..ofoooo', '..offfff', '..owwwff', '..owwwwf', '..owwwwf', '..offwff', '...ooooo'],
  eye: 'o',
  beak: 'b',
  blush: null,
  back: { w: 'f' },
  emblem: [[6, 11, 'w'], [9, 11, 'w'], [7, 12, 'w'], [8, 12, 'w']],
  tail: [],
};

const fennec = {
  head: ['oo......', 'oao.....', 'oaao....', 'oaafo...', '.oaffooo', '.offffff', '..offfff', '..offfff', '...owwww', '....oooo'],
  eye: 'e',
  lid: 'e',
  lips: 'e',
  back: { w: 'f' },
  tail: [[12, 13, 'o'], [13, 13, 'o'], [14, 12, 'f'], [15, 11, 'o'], [14, 11, 'f'], [15, 10, 'o'], [14, 10, 'o']],
};

const ghost = {
  head: ['........', '.....ooo', '...oofff', '..offfff', '..offfff', '.offffff', '.offffff', '.offffff', '.offffff', '.offffff'],
  eye: 'e',
  lid: 'e',
  lips: 'e',
  torso: ['.offffff', '.offffff', '.offffff', '.offffff'],
  // No legs: the foot of the sheet waves instead.
  legs: {
    stand: ['.offoofffffoofo.', '..oo..oooo..oo..'],
    kick: ['.ofoofffoofffoo.', '..o..ooo..ooo...'],
    step: ['.oofffoofffoofo.', '...ooo..ooo..o..'],
    sit: ['.offffffffffffo.', '..oooooooooooo..'],
  },
  arms: both([[0, 10, 'o'], [0, 11, 'a']]),
  raised: [[0, 5, 'o'], [0, 6, 'a'], [0, 7, 'o'], [15, 10, 'o'], [15, 11, 'a']],
  tail: [],
};

const fairy = {
  head: ['........', '.....ooo', '...oohhh', '..ohhhhh', '..ohahhh', '..ohhfff', '..ohffff', '..ohffff', '..ohffff', '..ohoooo'],
  eye: 'e',
  lid: 'h',
  back: { f: 'h' },
  torso: ['.ww.oddd', 'wwwwoddd', '.wwodddd', '...ooooo'],
  tail: [],
};

const bauhaus = {
  head: ['........', '.....ooo', '....offf', '...offff', '..offfff', '..offfff', '..offfff', '...offff', '....offf', '.....ooo'],
  eye: 'o',
  blush: 'a',
  torso: ['...otttt', '...otttt', '...otttt', '...ooooo'],
  emblem: [[7, 11, 'a'], [8, 11, 'a'], [6, 12, 'a'], [7, 12, 'a'], [8, 12, 'a'], [9, 12, 'a']],
  tail: [],
};

const dreamer = {
  head: ['..y.y...', '..yyy...', '...oohhh', '..ohhhhh', '..ohhhhh', '.ohhffff', '.ohfffff', '.ohfffff', '.ohhffff', '.ohooooo'],
  eye: 'e',
  lid: 'e',
  lips: 'e',
  back: { f: 'h' },
  torso: ['....oddd', '....oddd', '...odddd', '...ooooo'],
  tail: [],
};

const toucan = {
  head: ['........', '.....ooo', '...oofff', '..offfff', '..offfff', '..ofwwww', '..ofwwww', '..ofwbbb', '..ofwbbb', '...oobbb'],
  eye: 'o',
  beak: 'b',
  blush: null,
  back: { w: 'f', b: 'f' },
  emblem: [[6, 10, 'w'], [7, 10, 'w'], [8, 10, 'w'], [9, 10, 'w'], [7, 11, 'w'], [8, 11, 'w']],
  tail: [[12, 13, 'o'], [13, 14, 'o'], [13, 13, 'a'], [14, 14, 'a']],
};

const astronaut = {
  head: ['........', '....oooo', '..ooffff', '.offffff', '.ofvvvvv', 'aofvssss', 'aofvssss', 'aofvssss', '.ofvvvvv', '..oooooo'],
  eye: 'e',
  lid: 'e',
  lips: 'e',
  back: { v: 'f', s: 'f' },
  emblem: [[6, 11, 'a'], [7, 11, 'b'], [8, 11, 'v'], [9, 11, 'a']],
  tail: [],
};

export const CAST = {
  frog: mascot(frog, { o: '#1f5c2e', f: '#7ed957', a: '#f4e04d', e: '#10240f', w: '#eaffd8', p: '#ff8fb0' }, 'bug'),
  fox: mascot(fox, { o: '#7a3410', f: '#ff9436', a: '#ffd9a8', w: '#fff3e0', p: '#ff6f61' }, 'fruit'),
  penguin: mascot(penguin, { o: '#3fdcff', f: '#1c2b52', a: '#ffb627', e: '#0a1020', w: '#f2f7ff', b: '#ffb627', p: '#ff8fb0' }, 'fish'),
  neocat: mascot(neoCat, { o: '#1cae52', f: '#35ea78', a: '#9dffbc', k: '#000000', l: '#46554b', g: '#000000', w: '#e8fff0' }, 'battery'),
  android: mascot(android, { o: '#3522c4', f: '#dfe6fb', a: '#27b6d6', e: '#1b2140', w: '#ffffff', p: '#ff7bb0' }, 'battery'),
  duck: mascot(duck, { o: '#5a4a1d', f: '#ffdf5e', a: '#f08a24', b: '#f08a24', w: '#ffffff', e: '#2b2108', p: '#ff8fa8' }, 'bread'),
  golem: mascot(golem, { o: '#111111', f: '#b9b9b0', g: '#8d8d85', a: '#a8000f', w: '#ffffff', e: '#a8000f' }, 'bread'),
  owl: mascot(owl, { o: '#1c0f07', f: '#a4612f', a: '#e0a526', w: '#f6e3bf', b: '#e0a526', e: '#1c0f07' }, 'bug'),
  fennec: mascot(fennec, { o: '#ffd27a', f: '#e7b878', a: '#ffd9c2', w: '#fff5e4', e: '#3a2410', p: '#ff8f7a' }, 'fruit'),
  ghost: mascot(ghost, { o: '#b9a7d6', f: '#f2edfb', a: '#e8657c', w: '#ffffff', e: '#1b1115', p: '#e8657c' }, 'star'),
  fairy: mascot(fairy, { o: '#46531c', f: '#f6d3b8', a: '#d96a8a', h: '#a5602c', d: '#8fae5a', w: '#cfe8e0', e: '#2d311e', p: '#ee8f9a' }, 'fruit'),
  bauhaus: mascot(bauhaus, { o: '#151515', f: '#f2bd16', a: '#d8341f', t: '#1d3f9e', w: '#ffffff', e: '#151515' }, 'fruit'),
  dreamer: mascot(dreamer, { o: '#e9c9a0', f: '#c98d62', a: '#ffd836', y: '#ffd836', h: '#2a1710', d: '#f2ead8', w: '#ffffff', e: '#1d0f08', p: '#e8796a' }, 'fruit'),
  toucan: mascot(toucan, { o: '#22301b', f: '#1d1d24', a: '#e8366f', w: '#fff2c2', b: '#f2761f', e: '#0c0c10' }, 'fruit'),
  astronaut: mascot(astronaut, { o: '#2ff3c8', f: '#eef0ff', v: '#2a1b52', s: '#8a5a3c', a: '#ffb627', b: '#d9459b', w: '#ffffff', e: '#140c08', p: '#c96a5a' }, 'star'),
  llama,
  luckycat: luckyCat,
};
