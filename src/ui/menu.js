import { icon } from './icons.js';

const MARKUP = `
  <p data-part="account"></p>
  <label class="skin" hidden>Skin <select data-part="skin"></select></label>
  <button type="button" data-cmd="login">Log in with Spotify</button>
  <button type="button" data-cmd="logout">Log out</button>
`;

// Shows the switcher once the list of skins is in.
async function mountSwitcher(select, skins) {
  select.addEventListener('change', () => skins.choose(select.value));
  const list = await skins.list;
  select.append(...list.map(({ id, name }) => new Option(name, id)));
  select.value = skins.current();
  select.closest('label').hidden = false;
}

// Puts the menu button in a window's title bar. Without skins there is no
// switcher.
export function mountMenu(titleBar, { skins, onLogin, onLogout }) {
  const win = titleBar.parentElement;
  const opener = document.createElement('button');
  opener.type = 'button';
  opener.dataset.menu = '';
  opener.setAttribute('aria-label', 'Menu');
  opener.innerHTML = icon('menu');
  titleBar.prepend(opener);

  // Beside the body, not in it, so that it works while the window is collapsed.
  const panel = document.createElement('div');
  panel.className = 'menu';
  panel.innerHTML = MARKUP;
  win.append(panel);
  const account = panel.querySelector('[data-part=account]');
  const login = panel.querySelector('[data-cmd=login]');
  const logout = panel.querySelector('[data-cmd=logout]');

  function show(open) {
    panel.hidden = !open;
    opener.setAttribute('aria-expanded', open);
    // Raises the window, or the ones after it would cover the menu.
    win.classList.toggle('menu-open', open);
  }

  opener.addEventListener('click', () => show(panel.hidden));
  win.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || panel.hidden) return;
    show(false);
    opener.focus();
  });
  document.addEventListener('pointerdown', (event) => {
    if (!panel.hidden && !panel.contains(event.target) && !opener.contains(event.target)) show(false);
  });
  for (const [button, callback] of [[login, onLogin], [logout, onLogout]]) {
    button.addEventListener('click', () => {
      show(false);
      callback();
    });
  }
  if (skins) mountSwitcher(panel.querySelector('[data-part=skin]'), skins);

  function setAccount({ loggedIn, name }) {
    if (!loggedIn) account.textContent = 'Not connected';
    else account.textContent = name ? `Connected as ${name}` : 'Connected to Spotify';
    login.hidden = loggedIn;
    logout.hidden = !loggedIn;
  }

  show(false);
  setAccount({ loggedIn: false, name: null });
  return { setAccount };
}
