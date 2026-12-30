// Pixel art as rows of characters, 16 by 16: '.' is nothing, any other letter is
// a color of the mascot's palette.
export const BLANK = '.'.repeat(16);

export const mirrored = (halves) => halves.map((half) => half + [...half].reverse().join(''));
export const flip = (rows) => rows.map((row) => [...row].reverse().join(''));

export function put(rows, pixels) {
  const out = rows.map((row) => [...row]);
  for (const [x, y, key] of pixels) {
    if (out[y]?.[x] !== undefined) out[y][x] = key;
  }
  return out.map((row) => row.join(''));
}

// The same pixels on the right hand side.
export const both = (pixels) => [...pixels, ...pixels.map(([x, y, key]) => [15 - x, y, key])];

// Moves rows top to neck (the head). A lifted head keeps its neck.
export function shiftHead(rows, top, neck, dx, dy) {
  const out = rows.map((row, y) => (y >= top && y < neck ? [...BLANK] : [...row]));
  for (let y = top; y < neck; y++) {
    [...rows[y]].forEach((key, x) => {
      if (key !== '.' && out[y + dy]?.[x + dx] !== undefined) out[y + dy][x + dx] = key;
    });
  }
  if (dy < 0) out[neck - 1] = out[neck - 1].map((key, x) => (key !== '.' ? key : rows[neck - 1][x]));
  return out.map((row) => row.join(''));
}

// Puts fill over everything drawn in the area, but for what is already blank.
export const blank = (rows, ys, xs, fill = 'f') => put(rows, ys.flatMap((y) => xs
  .filter((x) => rows[y][x] !== '.')
  .map((x) => [x, y, fill])));

export const range = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
