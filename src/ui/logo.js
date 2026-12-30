// Tapedeck's own logo, drawn with characters. Spotify's is used as they supply
// it: their rules do not allow redrawing it.
const BANNER = [
  '▀█▀ ▄▀█ █▀█ █▀▀ █▀▄ █▀▀ █▀▀ █▄▀',
  ' █  █▀█ █▀▀ ██▄ █▄▀ ██▄ █▄▄ █ █',
].join('\n');

export function banner() {
  const pre = document.createElement('pre');
  pre.className = 'logo';
  pre.setAttribute('role', 'img');
  pre.setAttribute('aria-label', 'Tapedeck');
  pre.textContent = BANNER;
  return pre;
}

// A tape for the title bar, beside the name, so it says nothing of its own.
export function mark() {
  const span = document.createElement('span');
  span.className = 'logo-mark';
  span.setAttribute('aria-hidden', 'true');
  span.textContent = '[o=o] ';
  return span;
}
