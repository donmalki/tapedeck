import { expect, test } from 'vitest';
import { spotifyUrl } from '../src/spotify/links.js';

test.each(['track', 'episode', 'album', 'artist', 'playlist'])('spotifyUrl of a %s', (kind) => {
  expect(spotifyUrl(`spotify:${kind}:ab1`)).toBe(`https://open.spotify.com/${kind}/ab1`);
});

// Nothing but Spotify's own pages may end up in a link.
test.each(['spotify:local:a:b:c:1', 'spotify:track:a/b', 'spotify:track:', 'javascript:alert(1)', '', undefined])('spotifyUrl of %j is null', (uri) => {
  expect(spotifyUrl(uri)).toBeNull();
});
