import {createZincServer} from './app.js';

async function start(): Promise<void> {
  const server = await createZincServer({
    logger: process.env.NODE_ENV !== 'test',
  });

  const host = process.env.ZINC_HOST?.trim() || '127.0.0.1';

  await server.app.listen({
    port: server.port,
    host,
  });

  console.log(
    `[zinc-server] Rodando em http://${host}:${server.port} | Dados: ${server.db.paths.rootDir} | SQLite WAL: ${server.db.journalMode}`,
  );

  const shutdown = async () => {
    await server.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((error) => {
  console.error('[zinc-server] Falha ao iniciar servidor:', error);
  process.exit(1);
});
