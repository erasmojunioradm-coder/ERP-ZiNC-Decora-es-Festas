import {createServer as createViteServer} from 'vite';
import {createZincServer} from '../apps/server/src/app.js';

async function startDev(): Promise<void> {
  const port = Number(process.env.ZINC_PORT || 4320);
  const zincServer = await createZincServer({
    port,
    logger: false,
  });

  const host = process.env.ZINC_HOST?.trim() || '127.0.0.1';
  await zincServer.app.listen({
    port: zincServer.port,
    host,
  });

  console.log(
    `[zinc-dev] Servidor Fastify ativo em http://127.0.0.1:${zincServer.port} (dados: ${zincServer.db.paths.rootDir})`,
  );

  const vite = await createViteServer({
    server: {
      port: 3000,
      host: '0.0.0.0',
    },
  });

  await vite.listen(3000);
  console.log('[zinc-dev] Interface web Vite pronta em http://0.0.0.0:3000');

  const shutdown = async () => {
    await vite.close();
    await zincServer.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startDev().catch((error) => {
  console.error('[zinc-dev] Erro ao iniciar ambiente de desenvolvimento:', error);
  process.exit(1);
});
