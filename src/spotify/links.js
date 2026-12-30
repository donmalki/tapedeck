const PAGES = /^spotify:(track|episode|album|artist|playlist):([A-Za-z0-9]+)$/;

// The page of a Spotify item, or null for anything else, such as a local file.
export function spotifyUrl(uri) {
  const [, kind, id] = PAGES.exec(uri) ?? [];
  return kind ? `https://open.spotify.com/${kind}/${id}` : null;
}

// Opens in a new tab, so that the music does not stop. The page is told nothing.
export function externalLink() {
  const link = document.createElement('a');
  link.target = '_blank';
  link.rel = 'noreferrer';
  return link;
}

// Hidden while there is nowhere to go.
export function pointLink(link, url) {
  link.hidden = !url;
  if (!url) link.removeAttribute('href');
  else if (link.getAttribute('href') !== url) link.href = url;
}
