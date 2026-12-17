import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const serverEntry = path.join(desktopRoot, 'resources', 'server', 'index.js');
const staticDir = path.join(desktopRoot, 'resources', 'web');

if (!fs.existsSync(serverEntry)) {
  console.error(`[smoke-test] Arquivo do servidor empacotado não encontrado: ${serverEntry}`);
  process.exit(1);
}

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-packaged-smoke-'));
const port = Number(process.env.ZINC_SMOKE_PORT || 14329);

const child = spawn(process.execPath, [serverEntry], {
  env: {
    ...process.env,
    NODE_ENV: 'production',
    ZINC_PACKAGED: '1',
    ZINC_HOST: '127.0.0.1',
    ZINC_PORT: String(port),
    ZINC_DATA_DIR: tempDataDir,
    ZINC_STATIC_DIR: staticDir,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let stdoutLog = '';
let stderrLog = '';
child.stdout?.on('data', (chunk) => {
  stdoutLog += String(chunk);
});
child.stderr?.on('data', (chunk) => {
  stderrLog += String(chunk);
});

async function runSmokeCheck() {
  const healthUrl = `http://127.0.0.1:${port}/health`;
  const deadline = Date.now() + 20_000;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Servidor empacotado encerrou prematuramente com código ${child.exitCode}.`);
    }
    try {
      const response = await fetch(healthUrl, {signal: AbortSignal.timeout(2000)});
      if (response.ok) {
        const body = await response.json();
        if (body.ok === true && body.service === 'zinc-server') {
          console.log(
            `[smoke-test] OK: servidor empacotado respondeu em ${healthUrl} (service=${body.service}, schema=${body.schemaVersion}, wal=${body.journalMode}).`,
          );
          return;
        }
        throw new Error(`Resposta inesperada de /health: ${JSON.stringify(body)}`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Resposta inesperada')) {
        throw err;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`Timeout aguardando ${healthUrl} responder com service === 'zinc-server'.`);
}

let exitCode = 0;
try {
  await runSmokeCheck();
} catch (err) {
  exitCode = 1;
  console.error('[smoke-test] FALHA:', err instanceof Error ? err.message : String(err));
  if (stdoutLog.trim()) console.error('[smoke-test] stdout:\n', stdoutLog);
  if (stderrLog.trim()) console.error('[smoke-test] stderr:\n', stderrLog);
} finally {
  if (child.exitCode === null) {
    child.kill();
    await new Promise((resolve) => {
      child.once('exit', resolve);
      setTimeout(resolve, 3000);
    });
  }
  fs.rmSync(tempDataDir, {recursive: true, force: true});
}

process.exit(exitCode);
