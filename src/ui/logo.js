// Tapedeck's own name, in the letters of an old home computer. Spotify's logo is
// used as they supply it: their rules do not allow redrawing it.
function name(tag, className) {
  const el = document.createElement(tag);
  el.className = `retro ${className}`;
  el.textContent = 'Tapedeck';
  return el;
}

// Large, while nothing plays.
export const banner = () => name('div', 'logo');

// For the title bar.
export const wordmark = () => name('span', 'wordmark');

// A tape for the title bar, beside the name, so it says nothing of its own.
export function mark() {
  const span = document.createElement('span');
  span.className = 'logo-mark';
  span.setAttribute('aria-hidden', 'true');
  span.textContent = '[o=o] ';
  return span;
}
