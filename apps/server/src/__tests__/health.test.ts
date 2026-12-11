import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {createZincServer, type ZincServerInstance} from '../app.js';

describe('@zinc/server - /health e SQLite WAL', () => {
  const tempDirs: string[] = [];
  let server: ZincServerInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    for (const dir of tempDirs) {
      fs.rmSync(dir, {recursive: true, force: true});
    }
    tempDirs.length = 0;
  });

  it('inicia banco SQLite em modo WAL na pasta isolada e responde /health', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-server-test-'));
    tempDirs.push(tmpDir);

    server = await createZincServer({
      dataDir: tmpDir,
      port: 4329,
      logger: false,
    });

    const response = await server.app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.companyName).toBe('ZiNC Decorações & Festas');
    expect(body.version).toBe('0.1.0');
    expect(body.schemaVersion).toBe('0005_etapa6_catalog_rentals_kits_services');
    expect(body.dbStatus).toBe('ok');
    expect(body.journalMode).toBe('wal');
    expect(body.hasCompany).toBe(false);

    expect(fs.existsSync(path.join(tmpDir, 'db', 'zinc.db'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'attachments'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'logs'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'backups'))).toBe(true);
  });

  it('retorna status do sistema em /api/v1/system/status', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-status-test-'));
    tempDirs.push(tmpDir);

    server = await createZincServer({
      dataDir: tmpDir,
      port: 4330,
      logger: false,
    });

    const response = await server.app.inject({
      method: 'GET',
      url: '/api/v1/system/status',
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.dataDir).toBe(tmpDir);
    expect(body.port).toBe(4330);
  });
});
