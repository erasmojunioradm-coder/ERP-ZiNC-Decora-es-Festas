import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopRoot, '../..');
const resourcesDir = path.join(desktopRoot, 'resources');
const serverOutDir = path.join(resourcesDir, 'server');
const webOutDir = path.join(resourcesDir, 'web');

const require = createRequire(import.meta.url);

fs.rmSync(resourcesDir, {recursive: true, force: true});
fs.mkdirSync(serverOutDir, {recursive: true});
fs.mkdirSync(webOutDir, {recursive: true});

// 1. Copiar bundle do servidor Fastify
const serverDist = path.join(repoRoot, 'apps/server/dist/index.js');
if (fs.existsSync(serverDist)) {
  fs.copyFileSync(serverDist, path.join(serverOutDir, 'index.js'));
}

// 2. Copiar schema e migrações do Prisma
const prismaSrc = path.join(repoRoot, 'apps/server/prisma');
if (fs.existsSync(prismaSrc)) {
  fs.cpSync(prismaSrc, path.join(serverOutDir, 'prisma'), {recursive: true});
}

// 3. Copiar build estático da interface web
const webDist = path.join(repoRoot, 'apps/web/dist');
if (fs.existsSync(webDist)) {
  fs.cpSync(webDist, webOutDir, {recursive: true});
}

// 4. Copiar tela de primeira execução (Servidor / Cliente)
fs.copyFileSync(
  path.join(desktopRoot, 'src/mode-chooser.html'),
  path.join(resourcesDir, 'mode-chooser.html'),
);

// 5. Copiar dependências de runtime do servidor fora do asar (incluindo motor do Prisma)
const serverNm = path.join(serverOutDir, 'node_modules');
fs.mkdirSync(serverNm, {recursive: true});

const serverPkgRoots = [
  path.join(repoRoot, 'apps/server/node_modules'),
  path.join(repoRoot, 'node_modules'),
];

const copiedPkgs = new Set();

function copyDepTree(pkgName) {
  if (copiedPkgs.has(pkgName)) return;
  for (const base of serverPkgRoots) {
    try {
      const resolved = require.resolve(`${pkgName}/package.json`, {paths: [base]});
      const pkgDir = path.dirname(resolved);
      const destDir = path.join(serverNm, pkgName);
      fs.mkdirSync(path.dirname(destDir), {recursive: true});
      fs.cpSync(pkgDir, destDir, {recursive: true, dereference: true});
      copiedPkgs.add(pkgName);

      const pkgJson = JSON.parse(fs.readFileSync(resolved, 'utf8'));
      const deps = Object.keys(pkgJson.dependencies ?? {});
      for (const dep of deps) {
        copyDepTree(dep);
      }
      return;
    } catch {
      // Tentar próximo diretório
    }
  }
}

for (const pkg of [
  'fastify',
  '@fastify/cors',
  '@fastify/cookie',
  'argon2',
  '@prisma/client',
  'zod',
]) {
  copyDepTree(pkg);
}

// Copiar .prisma/client (com os binários windows e debian-openssl-3.0.x fora do asar)
for (const base of serverPkgRoots) {
  const prismaClientDotDir = path.join(base, '.prisma');
  if (fs.existsSync(prismaClientDotDir)) {
    fs.cpSync(prismaClientDotDir, path.join(serverNm, '.prisma'), {
      recursive: true,
      dereference: true,
    });
    break;
  }
}

console.log('[zinc-desktop] Recursos do servidor, web e Prisma preparados fora do asar.');
