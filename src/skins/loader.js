// Loads the skins in public/skins and puts one on the page. A skin file is not
// trusted: only values that cannot make the page request anything from another
// host get through, and the rest falls back to the defaults.
const FOLDER = '/skins';
const STORAGE_KEY = 'tapedeck.skin';
const DEFAULT_ID = 'classic';

// The same values as :root in styles.css and public/skins/classic/skin.json.
export const DEFAULT_SKIN = Object.freeze({
  name: 'Classic',
  colors: Object.freeze({ bg: '#16181a', panel: '#2b2f33', text: '#cfd6cf', accent: '#35e06a', display: '#0a0f0b' }),
  font: 'Tahoma, Verdana, sans-serif',
  images: Object.freeze({}),
});

const ID = /^[a-z0-9_-]+$/i;
const COLOR = /^#[0-9a-f]{6}$/i;
// A file name and nothing more: no path, scheme, quote or escape.
const IMAGE = /^[a-z0-9_-]+(\.[a-z0-9_-]+)*\.(png|jpe?g|gif|webp|svg)$/i;
// A list of font family names, quoted or not: no functions, escapes or rules.
const FAMILY = /(?:-?[a-z][a-z0-9-]*(?: +[a-z][a-z0-9-]*)*|"[a-z0-9 -]+"|'[a-z0-9 -]+')/.source;
const FONT = new RegExp(`^${FAMILY}(?: *, *${FAMILY})*$`, 'i');
const IMAGE_SLOTS = ['titlebar', 'background', 'panel'];

const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);

const defaults = () => ({ ...DEFAULT_SKIN, colors: { ...DEFAULT_SKIN.colors }, images: {} });

function sanitize(id, data) {
  const colors = Object.fromEntries(Object.entries(DEFAULT_SKIN.colors).map(([key, fallback]) => (
    [key, matches(data.colors?.[key], COLOR) ? data.colors[key] : fallback]
  )));
  const images = Object.fromEntries(IMAGE_SLOTS.filter((slot) => matches(data.images?.[slot], IMAGE))
    .map((slot) => [slot, `${FOLDER}/${id}/${data.images[slot]}`]));
  return {
    name: typeof data.name === 'string' && data.name.trim() ? data.name : id,
    colors,
    font: matches(data.font, FONT) ? data.font : DEFAULT_SKIN.font,
    images,
    // Switches with one value each: square flat borders, and native controls
    // drawn for a light page.
    frame: data.frame === 'flat' ? 'flat' : undefined,
    scheme: data.scheme === 'light' ? 'light' : undefined,
    band: data.band === true ? true : undefined,
    // One of those in src/mascot, which are the app's own.
    mascot: matches(data.mascot, ID) ? data.mascot : undefined,
  };
}

// The skin, or null if there is none to be had under this id.
async function readSkin(id, fetch) {
  if (!matches(id, ID)) return null;
  try {
    const response = await fetch(`${FOLDER}/${id}/skin.json`);
    return response.ok ? sanitize(id, await response.json()) : null;
  } catch {
    return null;
  }
}

export async function loadSkin(id, fetch) {
  return await readSkin(id, fetch) ?? defaults();
}

// The id and name of every skin in the index. The default is always among them.
async function listSkins(fetch) {
  let listed = [];
  try {
    const response = await fetch(`${FOLDER}/index.json`);
    const data = response.ok ? await response.json() : null;
    if (Array.isArray(data)) listed = data.filter((id) => matches(id, ID));
  } catch {
    // Without an index there is still the default.
  }
  const ids = [...new Set([DEFAULT_ID, ...listed])];
  return Promise.all(ids.map(async (id) => ({ id, name: (await readSkin(id, fetch))?.name ?? id })));
}

export function applySkin(skin, root) {
  const url = (path) => path && `url("${path}")`;
  const properties = {
    ...Object.fromEntries(Object.keys(DEFAULT_SKIN.colors).map((key) => [`--${key}`, skin.colors?.[key]])),
    '--font': skin.font,
    '--titlebar-image': url(skin.images?.titlebar),
    '--background-image': url(skin.images?.background),
    '--panel-image': url(skin.images?.panel),
  };
  // What this skin does not set goes back to the stylesheet's own value.
  for (const [name, value] of Object.entries(properties)) {
    if (value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }
  for (const name of ['frame', 'scheme', 'band', 'mascot']) {
    if (skin[name]) root.dataset[name] = skin[name];
    else delete root.dataset[name];
  }
}

// The skin in use: the remembered one is put on the page right away, and
// choose() switches and remembers.
export function createSkins({ storage, fetch, root }) {
  let current = DEFAULT_ID;
  // Counts switches, so that a slow load for an earlier one is dropped.
  let latest = 0;

  async function use(id) {
    current = id;
    const request = ++latest;
    const skin = await loadSkin(id, fetch);
    if (request === latest) applySkin(skin, root);
  }

  function remembered() {
    try {
      return storage.getItem(STORAGE_KEY);
    } catch {
      // Storage refuses reads: the same as nothing remembered.
      return null;
    }
  }

  const list = listSkins(fetch).then((skins) => {
    const stored = remembered();
    use(skins.some(({ id }) => id === stored) ? stored : DEFAULT_ID);
    return skins;
  });

  function choose(id) {
    try {
      storage.setItem(STORAGE_KEY, id);
    } catch {
      // Storage is full or refuses writes: the choice is just not remembered.
    }
    return use(id);
  }

  return { list, current: () => current, choose };
}
