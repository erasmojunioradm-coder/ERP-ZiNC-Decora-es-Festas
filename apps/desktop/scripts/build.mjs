import {build} from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopRoot, '../..');
const distDir = path.join(desktopRoot, 'dist');

fs.mkdirSync(distDir, {recursive: true});

await build({
  entryPoints: [path.join(desktopRoot, 'src/main.ts')],
  outfile: path.join(distDir, 'main.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  alias: {
    '@zinc/shared': path.join(repoRoot, 'packages/shared/src/index.ts'),
  },
  external: ['electron'],
});

await build({
  entryPoints: [path.join(desktopRoot, 'src/preload.ts')],
  outfile: path.join(distDir, 'preload.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: true,
  external: ['electron'],
});

console.log('[zinc-desktop] Build de main.js e preload.cjs concluído.');
