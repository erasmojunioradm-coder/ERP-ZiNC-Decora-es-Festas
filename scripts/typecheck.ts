import {execFileSync} from 'node:child_process';
import path from 'node:path';

const projects = [
  'packages/shared/tsconfig.json',
  'apps/server/tsconfig.json',
  'apps/web/tsconfig.json',
  'apps/desktop/tsconfig.json',
];

let hasError = false;

for (const tsconfig of projects) {
  console.log(`[typecheck] Verificando ${tsconfig}...`);
  try {
    execFileSync(
      process.execPath,
      [path.resolve('node_modules/typescript/bin/tsc'), '-p', tsconfig, '--noEmit'],
      {stdio: 'inherit'},
    );
  } catch {
    hasError = true;
  }
}

if (hasError) {
  process.exit(1);
}

console.log('[typecheck] Todos os pacotes passaram sem erros.');
