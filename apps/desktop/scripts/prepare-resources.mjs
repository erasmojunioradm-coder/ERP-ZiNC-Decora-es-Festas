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

// Deve permanecer sincronizado com `external` em apps/server/scripts/build.mjs
const REQUIRED_EXTERNAL_PACKAGES = [
  'fastify',
  '@fastify/cors',
  '@fastify/cookie',
  'argon2',
  '@prisma/client',
  'zod',
];

function failBuild(message, details = []) {
  console.error(`[zinc-desktop] ERRO FATAL: ${message}`);
  for (const d of details) {
    console.error(`  - ${d}`);
  }
  process.exit(1);
}

fs.rmSync(resourcesDir, {recursive: true, force: true});
fs.mkdirSync(serverOutDir, {recursive: true});
fs.mkdirSync(webOutDir, {recursive: true});

// 1. Copiar bundle do servidor Fastify
const serverDist = path.join(repoRoot, 'apps/server/dist/index.js');
if (!fs.existsSync(serverDist)) {
  failBuild(`Bundle do servidor ausente: ${serverDist}. Execute o build de @zinc/server antes.`);
}
fs.copyFileSync(serverDist, path.join(serverOutDir, 'index.js'));

// 2. Copiar schema do Prisma
const prismaSrc = path.join(repoRoot, 'apps/server/prisma');
if (!fs.existsSync(prismaSrc)) {
  failBuild(`Pasta prisma ausente: ${prismaSrc}`);
}
fs.cpSync(prismaSrc, path.join(serverOutDir, 'prisma'), {recursive: true});

// 3. Copiar build estático da interface web
const webDist = path.join(repoRoot, 'apps/web/dist');
if (!fs.existsSync(webDist) || !fs.existsSync(path.join(webDist, 'index.html'))) {
  failBuild(`Build da interface web ausente em: ${webDist}. Execute o build de @zinc/web antes.`);
}
fs.cpSync(webDist, webOutDir, {recursive: true});

// 4. Copiar tela de primeira execução (Servidor / Cliente)
const modeChooserSrc = path.join(desktopRoot, 'src/mode-chooser.html');
if (!fs.existsSync(modeChooserSrc)) {
  failBuild(`mode-chooser.html ausente: ${modeChooserSrc}`);
}
fs.copyFileSync(modeChooserSrc, path.join(resourcesDir, 'mode-chooser.html'));

// 5. Copiar dependências de runtime do servidor fora do asar (incluindo motor do Prisma)
const serverNm = path.join(serverOutDir, 'node_modules');
fs.mkdirSync(serverNm, {recursive: true});

const serverPkgRoots = [
  path.join(repoRoot, 'apps/server/node_modules'),
  path.join(repoRoot, 'node_modules'),
];

const copiedPkgs = new Set();
const copyErrors = [];
let resolvedPrismaClientDir = null;

function resolvePkgJsonPath(pkgName, searchPaths) {
  for (const base of searchPaths) {
    if (!fs.existsSync(base)) continue;
    try {
      return require.resolve(`${pkgName}/package.json`, {paths: [base]});
    } catch (err) {
      // Fallback direto para pacotes cujo package.json não esteja em "exports"
      const directPkgJson = path.join(base, ...pkgName.split('/'), 'package.json');
      if (fs.existsSync(directPkgJson)) {
        return directPkgJson;
      }
      void err;
    }
  }
  return null;
}

function copyDepTree(pkgName, searchPaths = serverPkgRoots, optional = false) {
  if (copiedPkgs.has(pkgName)) return;

  const resolved = resolvePkgJsonPath(pkgName, searchPaths);
  if (!resolved) {
    if (!optional) {
      copyErrors.push(
        `Dependência obrigatória "${pkgName}" não encontrada nos diretórios: ${searchPaths.join(', ')}`,
      );
    }
    return;
  }

  const pkgDir = path.dirname(resolved);
  const destDir = path.join(serverNm, ...pkgName.split('/'));

  try {
    fs.mkdirSync(path.dirname(destDir), {recursive: true});
    fs.cpSync(pkgDir, destDir, {recursive: true, dereference: true});
    copiedPkgs.add(pkgName);
    if (pkgName === '@prisma/client') {
      resolvedPrismaClientDir = pkgDir;
    }
  } catch (err) {
    copyErrors.push(
      `Falha ao copiar "${pkgName}" (${pkgDir} -> ${destDir}): ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }

  let pkgJson;
  try {
    pkgJson = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch (err) {
    copyErrors.push(
      `Falha ao ler ${resolved}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }

  // No layout pnpm, dependências irmãs ficam em path.resolve(pkgDir, '../..') (ex: .../.pnpm/pkg/node_modules)
  const pnpmSiblingNm = pkgName.startsWith('@')
    ? path.resolve(pkgDir, '../..')
    : path.resolve(pkgDir, '..');
  const nextSearchPaths = Array.from(
    new Set([path.join(pkgDir, 'node_modules'), pnpmSiblingNm, ...searchPaths]),
  );

  for (const dep of Object.keys(pkgJson.dependencies ?? {})) {
    copyDepTree(dep, nextSearchPaths, false);
  }

  for (const optDep of Object.keys(pkgJson.optionalDependencies ?? {})) {
    copyDepTree(optDep, nextSearchPaths, true);
  }

  const peerMeta = pkgJson.peerDependenciesMeta ?? {};
  for (const peerDep of Object.keys(pkgJson.peerDependencies ?? {})) {
    const isPeerOptional = Boolean(peerMeta[peerDep]?.optional);
    copyDepTree(peerDep, nextSearchPaths, isPeerOptional);
  }
}

for (const pkg of REQUIRED_EXTERNAL_PACKAGES) {
  copyDepTree(pkg, serverPkgRoots, false);
}

// Copiar .prisma/client (com os binários windows e debian-openssl-3.0.x fora do asar)
const prismaDotSearchRoots = [
  ...(resolvedPrismaClientDir ? [path.resolve(resolvedPrismaClientDir, '../..')] : []),
  ...serverPkgRoots,
];
let copiedPrismaDot = false;
for (const base of prismaDotSearchRoots) {
  const prismaClientDotDir = path.join(base, '.prisma');
  if (fs.existsSync(prismaClientDotDir)) {
    try {
      fs.cpSync(prismaClientDotDir, path.join(serverNm, '.prisma'), {
        recursive: true,
        dereference: true,
      });
      copiedPrismaDot = true;
      break;
    } catch (err) {
      copyErrors.push(
        `Falha ao copiar .prisma (${prismaClientDotDir}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

if (!copiedPrismaDot) {
  copyErrors.push('Diretório .prisma/client não encontrado após prisma generate.');
}

function hasFileWithExtension(dirPath, ext) {
  if (!fs.existsSync(dirPath)) return false;
  for (const entry of fs.readdirSync(dirPath, {withFileTypes: true})) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (hasFileWithExtension(full, ext)) return true;
    } else if (entry.name.endsWith(ext)) {
      return true;
    }
  }
  return false;
}

// Verificação obrigatória de integridade dos módulos externos e binários nativos
for (const pkg of REQUIRED_EXTERNAL_PACKAGES) {
  const targetDir = path.join(serverNm, ...pkg.split('/'));
  if (!fs.existsSync(path.join(targetDir, 'package.json'))) {
    copyErrors.push(`Verificação final falhou: "${pkg}" ausente em ${targetDir}.`);
  }
}

const argon2Dir = path.join(serverNm, 'argon2');
if (!hasFileWithExtension(argon2Dir, '.node')) {
  copyErrors.push(`Binário nativo (.node) de argon2 ausente em ${argon2Dir}.`);
}

const prismaClientOut = path.join(serverNm, '.prisma/client');
const requiredEngines = [
  'query_engine-windows.dll.node',
  'libquery_engine-debian-openssl-3.0.x.so.node',
];
for (const engineFile of requiredEngines) {
  const enginePath = path.join(prismaClientOut, engineFile);
  if (!fs.existsSync(enginePath)) {
    copyErrors.push(`Motor Prisma ausente em ${enginePath}. Execute prisma generate antes.`);
  }
}

if (copyErrors.length > 0) {
  failBuild(
    `${copyErrors.length} falha(s) encontrada(s) ao preparar recursos do servidor desktop.`,
    copyErrors,
  );
}

console.log(
  `[zinc-desktop] Recursos verificados e copiados (${copiedPkgs.size} pacotes + .prisma/client com motores Windows e Linux fora do asar).`,
);
