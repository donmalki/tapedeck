// Ornament only. These never read the audio, which Spotify's Developer Policy
// (III.13) does not allow: they are a CSS animation, running while .playing.

// Length and head start of each bar, in ms, unequal so that they look busy.
const TIMINGS = [
  [620, 140], [480, 390], [710, 60], [540, 500], [660, 270], [430, 110], [580, 450], [750, 330],
  [500, 200], [690, 520], [460, 80], [610, 360], [730, 240], [520, 420], [640, 30], [560, 300],
  [470, 210], [700, 430], [530, 90], [600, 480], [450, 160], [670, 340],
];

export function bars() {
  const el = document.createElement('div');
  el.className = 'bars';
  el.setAttribute('aria-hidden', 'true');
  el.append(...TIMINGS.map(([duration, head]) => {
    const bar = document.createElement('span');
    bar.style.animationDuration = `${duration}ms`;
    // Negative: already under way, so a frozen set is uneven too.
    bar.style.animationDelay = `-${head}ms`;
    return bar;
  }));
  return el;
}
