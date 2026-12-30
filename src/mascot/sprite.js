// Drawings as inline SVG: one path for each color of each pose. Everything that
// goes into the markup is the app's own.
function paths(rows, palette) {
  const byColor = new Map();
  rows.forEach((row, y) => [...row].forEach((key, x) => {
    if (key === '.') return;
    // A hair over one unit, so that no seams show between pixels.
    byColor.set(palette[key], `${byColor.get(palette[key]) ?? ''}M${x} ${y}h1.03v1.03h-1.03z`);
  }));
  return [...byColor].map(([color, d]) => `<path fill="${color}" d="${d}"/>`).join('');
}

export function sprite(poses, palette, scale) {
  const [first] = Object.values(poses);
  const [width, height] = [first[0].length, first.length];
  const groups = Object.entries(poses)
    .map(([name, rows]) => `<g data-pose="${name}">${paths(rows, palette)}</g>`)
    .join('');
  return `<svg width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">${groups}</svg>`;
}
