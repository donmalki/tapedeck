import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mountMenu } from '../src/ui/menu.js';
import { createWindow } from '../src/ui/windows.js';

let win, menu, onLogin, onLogout;

let drag;
const titleBar = () => win.el.querySelector('.window-title');
const opener = () => titleBar().querySelector('[data-menu]');
const panel = () => win.el.querySelector('.menu');
const item = (cmd) => panel().querySelector(`[data-cmd=${cmd}]`);
const press = (target) => target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }));

function mount(skins) {
  document.body.replaceChildren();
  drag = { start: vi.fn(), move: vi.fn(), end: vi.fn() };
  win = createWindow({ id: 'main', title: 'Tapedeck', width: 320, root: document.body, drag });
  onLogin = vi.fn();
  onLogout = vi.fn();
  menu = mountMenu(titleBar(), { skins, onLogin, onLogout });
}

beforeEach(() => mount());

afterEach(() => document.body.replaceChildren());

describe('opening', () => {
  test('is a labelled button at the left of the title bar, closed at first', () => {
    expect(titleBar().firstElementChild).toBe(opener());
    expect(opener().getAttribute('aria-label')).toBe('Menu');
    expect(opener().getAttribute('aria-expanded')).toBe('false');
    expect(panel().hidden).toBe(true);
    expect(titleBar().textContent).toBe('Tapedeck');
  });

  test('the button opens and closes it, raising the window while open', () => {
    opener().click();
    expect(panel().hidden).toBe(false);
    expect(opener().getAttribute('aria-expanded')).toBe('true');
    expect(win.el.classList.contains('menu-open')).toBe(true);
    opener().click();
    expect(panel().hidden).toBe(true);
    expect(win.el.classList.contains('menu-open')).toBe(false);
  });

  test('Escape closes it and returns to the button', () => {
    opener().click();
    item('login').focus();
    item('login').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel().hidden).toBe(true);
    expect(document.activeElement).toBe(opener());
  });

  test('a press elsewhere closes it, a press inside does not', () => {
    opener().click();
    press(panel());
    expect(panel().hidden).toBe(false);
    press(document.body);
    expect(panel().hidden).toBe(true);
  });

  test('pressing its button neither drags nor collapses the window', () => {
    press(opener());
    titleBar().dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 100, clientY: 100 }));
    opener().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(drag.start).not.toHaveBeenCalled();
    expect(drag.move).not.toHaveBeenCalled();
    expect(win.el.classList.contains('collapsed')).toBe(false);
  });

  test('works while the window is collapsed', () => {
    win.el.classList.add('collapsed');
    expect(panel().closest('.window-body')).toBeNull();
  });

  test('is drawn above the other windows', () => {
    const rule = readFileSync('src/styles.css', 'utf8').match(/^\.window\.menu-open \{[^}]*\}/m)?.[0] ?? '';
    expect(rule).toContain('z-index: 2;');
  });
});

describe('account', () => {
  test('names the account and offers to log out', () => {
    menu.setAccount({ loggedIn: true, name: 'Ana' });
    expect(panel().textContent).toContain('Connected as Ana');
    expect(item('logout').hidden).toBe(false);
    expect(item('login').hidden).toBe(true);
  });

  test('without a display name it just says connected', () => {
    menu.setAccount({ loggedIn: true, name: null });
    expect(panel().textContent).toContain('Connected to Spotify');
    expect(panel().textContent).not.toContain('null');
  });

  test('logged out it offers to log in', () => {
    menu.setAccount({ loggedIn: false, name: null });
    expect(panel().textContent).toContain('Not connected');
    expect(item('login').hidden).toBe(false);
    expect(item('logout').hidden).toBe(true);
  });

  test('the name is text, not markup', () => {
    menu.setAccount({ loggedIn: true, name: '<img src=x>' });
    expect(panel().querySelector('img')).toBeNull();
  });

  test.each([['login', () => onLogin], ['logout', () => onLogout]])('%s is passed on and closes the menu', (cmd, callback) => {
    opener().click();
    item(cmd).click();
    expect(callback()).toHaveBeenCalledTimes(1);
    expect(panel().hidden).toBe(true);
  });
});

describe('skin switcher', () => {
  const list = [{ id: 'classic', name: 'Classic' }, { id: 'amber', name: 'Amber' }];
  let skins;

  async function mountWithSkins() {
    skins = { list: Promise.resolve(list), current: () => 'amber', choose: vi.fn() };
    mount(skins);
    await skins.list;
  }

  const select = () => panel().querySelector('[data-part=skin]');
  const label = () => select().closest('label');

  test('is a labelled list of the skins with the current one selected', async () => {
    await mountWithSkins();
    expect(label().hidden).toBe(false);
    expect(label().textContent).toContain('Skin');
    expect(select().labels[0]).toBe(label());
    expect([...select().options].map((option) => [option.value, option.text])).toEqual([['classic', 'Classic'], ['amber', 'Amber']]);
    expect(select().value).toBe('amber');
  });

  test('choosing one passes it on', async () => {
    await mountWithSkins();
    select().value = 'classic';
    select().dispatchEvent(new Event('change', { bubbles: true }));
    expect(skins.choose.mock.calls).toEqual([['classic']]);
  });

  test('stays out of the way without skins', () => {
    expect(label().hidden).toBe(true);
  });
});
