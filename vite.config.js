import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig } from 'vite';
import { buildServiceWorker } from './src/shell/service-worker.js';

// Writes sw.js listing every built file. The version is a hash of their contents,
// so a new build replaces what was kept.
function serviceWorker() {
  let outDir;
  return {
    name: 'tapedeck-service-worker',
    apply: 'build',
    configResolved: (config) => { outDir = join(config.root, config.build.outDir); },
    closeBundle() {
      const paths = readdirSync(outDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name !== 'sw.js')
        .map((entry) => join(entry.parentPath, entry.name))
        .sort();
      const hash = createHash('sha256');
      const files = paths.map((path) => {
        const file = `/${relative(outDir, path).split(sep).join('/')}`;
        hash.update(file).update(readFileSync(path));
        return file;
      });
      writeFileSync(join(outDir, 'sw.js'), buildServiceWorker({ files, version: hash.digest('hex').slice(0, 12) }));
    },
  };
}

export default defineConfig({
  plugins: [serviceWorker()],
  // Spotify accepts loopback redirect URIs only as an IP literal, and both of
  // these ports have to be registered. The installed app has a port of its own,
  // so that no other project's dev server is mistaken for it.
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 47123, strictPort: true },
  test: { environment: 'jsdom' },
});
