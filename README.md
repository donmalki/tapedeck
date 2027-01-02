# Tapedeck

[![checks](https://github.com/donmalki/tapedeck/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/donmalki/tapedeck/actions/workflows/ci.yml)

A retro music player for Windows, like old-school Winamp. It plays from YouTube
with no login, or from your own Spotify account (requires Spotify Premium).

The code is public on GitHub, although this is a personal project. Feel free to copy
and adapt as you see fit. 🏴‍☠️ Just not to make money: see [License](#license).

**Guía de instalación en español:** [`docs/instalacion.html`](docs/instalacion.html).
Download it or the whole project and open it in your browser.

No ads, analytics or cookies. The page talks to Spotify (accounts, Web API and
the Web Playback SDK) and, for YouTube, to a helper on your own computer
(`127.0.0.1:47124`), which searches and fetches the audio from YouTube; pictures
of YouTube songs come from Google's picture servers. Spotify and YouTube still
see what you play. Login tokens are kept in this browser's local storage.

## Install

You need Windows 10 or 11, Chrome or Edge, [Python](https://www.python.org) 3.11 or
later and [Node.js](https://nodejs.org) 22.13 or later.

1. Download this project (**Code**, then **Download ZIP**, and extract it), or
   `git clone https://github.com/donmalki/tapedeck.git`.
2. Double-click `Tapedeck.cmd`. The first time it installs what it needs, inside
   this folder only. When it says that Tapedeck is ready, leave its window open.
3. Open <http://127.0.0.1:47123> in Chrome or Edge, and install it with the icon in
   the address bar.

The browser keeps the app, so Tapedeck also opens from its own icon with that window
closed, but then only Spotify plays: YouTube needs the helper that runs in it.

To update, get the new version (`git pull`, or a new ZIP with your `.env.local`
copied into it), double-click `Tapedeck.cmd`, open the app, then close and reopen it.
A new or changed skin needs the same. Clearing the browser's data for this address
removes the app's files, login and layout.

## Spotify (optional)

1. At <https://developer.spotify.com/dashboard>, create an app. Select
   **Web API** and **Web Playback SDK** if the form asks which APIs you use.
2. Add this redirect URI exactly: `http://127.0.0.1:47123/callback`
   (`localhost` is not accepted by Spotify).
3. To let someone else use your app, add their account under **User Management**
   (up to five people).
4. Copy the app's Client ID into a file named `.env.local` next to
   `package.json`. No client secret is needed. Git ignores that file.

   ```
   VITE_SPOTIFY_CLIENT_ID=your-client-id
   ```
5. Close the `Tapedeck.cmd` window, start it again, and log in from the ☰ menu.

## Develop

`npm ci`, then `npm run dev`, and open <http://127.0.0.1:5173> (not `localhost`).
Spotify needs `http://127.0.0.1:5173/callback` as a second redirect URI, and YouTube
needs the helper: `.venv\Scripts\python helper\server.py`, once `Tapedeck.cmd` has
installed it, in its own window. `npm test` runs the app's tests, and
`.venv\Scripts\python helper\test_server.py` the helper's.

## YouTube

Choose it with **YouTube** at the top of the Library window. Search for songs or
playlists, and use **Next** or **Queue** to add a song. There are no albums, shuffle
or repeat yet.

The helper in `helper/` searches with `ytmusicapi` and gets the audio with `yt-dlp`.
It answers only Tapedeck's own addresses on this computer and saves no songs; it
keeps YouTube's player code for up to 30 days in the temporary folder, to start songs
sooner. YouTube changes often: if songs stop playing, update Tapedeck, or run
`.venv\Scripts\python -m pip install -U yt-dlp yt-dlp-ejs`. Getting audio this way is
not something YouTube's terms allow, and it may block it.

## Skins

Pick one with **Skin** in the ☰ menu; the choice is remembered. Classic,
Amber, Midnight, Matrix, Futurist, Impressionist and Brutalist come with the app,
and ten after movements in art and culture: Hellenic, Al-Andalus, Andean,
Ukiyo-e, Gothic, Art Nouveau, Bauhaus, Magical Realism, Tropicália and
Afrofuturism.

To add your own:

1. Make a folder `public/skins/<id>/`. The id may use letters, digits, `-` and
   `_`.
2. Put a `skin.json` in it:

   ```json
   {
     "name": "My skin",
     "colors": {
       "bg": "#101010",
       "panel": "#303030",
       "text": "#e0e0e0",
       "accent": "#ff66aa",
       "display": "#000000"
     },
     "font": "Verdana, sans-serif",
     "images": { "titlebar": "bar.png", "background": "wall.png", "panel": "grain.png" },
     "frame": "flat",
     "scheme": "light",
     "band": true
   }
   ```

3. Add the id to the list in `public/skins/index.json` and reload the page.

| Key | Used for |
| --- | --- |
| `bg` | page behind the windows |
| `panel` | window face and buttons |
| `text` | labels and messages |
| `accent` | title text, readouts, lists, inputs, pressed buttons, focus |
| `display` | background of title bars, readouts, lists and inputs |

`accent` has to be readable on both `display` and `panel`, and `text` on `panel`
and `bg`.

- Colors are `#rrggbb`.
- `font` is a list of fonts installed on your computer; none are downloaded.
- Images are optional `png`, `jpg`, `gif`, `webp` or `svg` files in the skin's
  folder, named without spaces. All are tiled: `titlebar` behind each window's
  title, `background` behind the windows, `panel` on the face of each window. The
  installed app is all windows, so `panel` is what shows there.
- `"frame": "flat"` draws square solid borders instead of bevels, and
  `"scheme": "light"` draws scrollbars, sliders and lists for a light skin.
- `"band": true` puts the `titlebar` image in an 8px strip under the title, so
  that a drawing does not run behind the letters.

Anything left out or not in these forms uses the Classic value (or no image).

## Mascots

A small pixel-art character lives in the player's title bar, one for each skin.
While music plays it takes turns resting (looking around, sunset, sunrise,
stars, meditating, sleeping) and doing things (walking, a stage number, eating,
dancing, playing with a ball, bathing, climbing down to the bars). With no music
it sleeps. With the system set to reduce motion it just stands there.

It does not follow the beat: it only knows whether something is playing. The
exception is YouTube's wave: while that shows, it takes out a surfboard and rides it.

A skin picks one with `"mascot": "<name>"` in its `skin.json`; without it, the
frog. The names are those of `CAST` in `src/mascot/cast.js`, where the drawings
are.

## Spotify rules as of 2026-12-28

Read from developer.spotify.com:

- **Development Mode is now the "Personal" tier** (December 2026). The app owner
  needs Premium; the owner plus up to five added users can use the app.
- **Playlist contents:** the December 2026 changelog lifts the February rule
  that only owned or co-edited playlists list their tracks. Other users'
  playlists can now be read, subject to visibility. Spotify's own editorial
  playlists return 404.
- **Logins expire:** a refresh token lasts 180 days from when you authorize the
  app, and refreshing does not extend it. After that you log in again.
- **Refresh tokens rotate:** when Spotify returns a new one, the old one stops
  working. Tokens are discarded only on `invalid_grant`; network errors, `429`,
  `5xx` and `invalid_client` keep them.

Also: PKCE flow, loopback redirect URI, playlist tracks at
`/v1/playlists/{id}/items` (entry field `item`), and a search limit of at most 10
per type (default 5).

## Windows

The library and the queue dock in a stack under the player; the buttons beside the volume show and hide them. Drag the player to move the stack, or drag another window off it to let it float, and drop it back at a joint of the stack to dock it. Double-click a title bar to collapse a window.

In the installed app the browser window moves with the player and is fitted to what is in it.

With YouTube, the bars beside the time follow the music; click them to see its wave. With Spotify they are decoration: they do not read or analyze the audio.

## Attribution

Music, cover art and titles come from Spotify or YouTube, and each links back to its source. The logo in `public/spotify/` is Spotify's trademark, taken unchanged from their [design guidelines](https://developer.spotify.com/documentation/design) and used only to say where the content comes from. Tapedeck is not made or endorsed by Spotify or YouTube.

The lettering of the app's name and of the YouTube link is [Sixtyfour](https://github.com/jenskutilek/homecomputer-fonts), by The Sixtyfour Project Authors, under the [SIL Open Font License 1.1](public/fonts/sixtyfour-OFL.txt).

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md): use, change and share Tapedeck for any
noncommercial purpose, and keep the license with every copy. It does not cover
Spotify's logo, the Sixtyfour font, nor the packages Tapedeck installs, which have their own licenses.
