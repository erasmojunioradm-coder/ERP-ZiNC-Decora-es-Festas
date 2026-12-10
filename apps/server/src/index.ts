import {createZincServer} from './app.js';

async function start(): Promise<void> {
  const server = await createZincServer({
    logger: process.env.NODE_ENV !== 'test',
  });

  await server.app.listen({
    port: server.port,
    host: '0.0.0.0',
  });

  console.log(
    `[zinc-server] Rodando na porta ${server.port} | Dados: ${server.db.paths.rootDir} | SQLite WAL: ${server.db.journalMode}`,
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
