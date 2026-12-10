import {build} from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(serverRoot, '../..');
const distDir = path.join(serverRoot, 'dist');

fs.mkdirSync(distDir, {recursive: true});

await build({
  entryPoints: [path.join(serverRoot, 'src/index.ts')],
  outfile: path.join(distDir, 'index.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  alias: {
    '@zinc/shared': path.join(repoRoot, 'packages/shared/src/index.ts'),
  },
  external: ['fastify', '@fastify/cors', '@fastify/cookie', 'argon2', '@prisma/client', 'zod'],
});

console.log('[zinc-server] Build concluído em apps/server/dist/index.js');
