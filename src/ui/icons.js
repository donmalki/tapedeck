// The player's own drawings, outlined as in the sketch. Static markup, colored
// by the text color around it.
const PATHS = {
  prev: 'M2.5 3h2v10h-2zM13.5 3v10L6 8z',
  play: 'M4 3l9 5-9 5z',
  pause: 'M3.5 3h3v10h-3zM9.5 3h3v10h-3z',
  stop: 'M3.5 3.5h9v9h-9z',
  next: 'M2.5 3L10 8l-7.5 5zM11.5 3h2v10h-2z',
  shuffle: 'M2 11.5c5 0 6-7 11-7M2 4.5c5 0 6 7 11 7M11 2.5l2.5 2-2.5 2M11 9.5l2.5 2-2.5 2',
  repeat: 'M3 7.5a5 5 0 1 1 1.6 4.2M3.8 8.8l.6 3.2 3.2-.5',
  menu: 'M2 4h12M2 8h12M2 12h12',
  volume: 'M2 6h3l4-3v10l-4-3H2zM11 5.5a3.5 3.5 0 0 1 0 5M12.5 3.5a6 6 0 0 1 0 9',
  mute: 'M2 6h3l4-3v10l-4-3H2zM11 6l4 4M15 6l-4 4',
};
PATHS['repeat-one'] = `${PATHS.repeat}M7 6.6l1.6-1v4.8`;

export function icon(name) {
  return `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.4"><path d="${PATHS[name]}"/></svg>`;
}
