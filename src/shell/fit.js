// Sizing the window of the installed app. A normal tab cannot be resized.
export function isApp(win = window) {
  return win.matchMedia?.('(display-mode: standalone)').matches ?? false;
}

// Makes the inside of the window the given size, as far as the screen allows.
// False if the browser refuses out loud; it can also ignore the call.
export function fitWindow({ width, height }, win = window) {
  const frame = { width: win.outerWidth - win.innerWidth, height: win.outerHeight - win.innerHeight };
  try {
    win.resizeTo(
      Math.min(width + frame.width, win.screen.availWidth),
      Math.min(height + frame.height, win.screen.availHeight),
    );
  } catch {
    return false;
  }
  return true;
}
