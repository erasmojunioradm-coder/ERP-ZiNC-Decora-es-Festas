import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {createZincServer, type ZincServerInstance} from '../app.js';
import {CURRENT_SCHEMA_VERSION} from '../db.js';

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
    expect(body.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(body.dbStatus).toBe('ok');
    expect(body.journalMode).toBe('wal');
    expect(body.hasCompany).toBe(false);

    expect(fs.existsSync(path.join(tmpDir, 'db', 'zinc.db'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'attachments'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'logs'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'backups'))).toBe(true);
  });

  it('exige login em /api/v1/system/status (sem expor dataDir) e omite isDevPreview em /api/v1/setup/status', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-status-test-'));
    tempDirs.push(tmpDir);

    server = await createZincServer({
      dataDir: tmpDir,
      port: 4330,
      logger: false,
    });

    const setupStatusRes = await server.app.inject({
      method: 'GET',
      url: '/api/v1/setup/status',
    });
    expect(setupStatusRes.statusCode).toBe(200);
    const setupStatus = setupStatusRes.json();
    expect(setupStatus).toEqual({
      needsSetup: true,
      hasCompany: false,
      hasOwner: false,
    });
    expect('isDevPreview' in setupStatus).toBe(false);

    const unauthRes = await server.app.inject({
      method: 'GET',
      url: '/api/v1/system/status',
    });
    expect(unauthRes.statusCode).toBe(401);
    expect(unauthRes.body).not.toContain(tmpDir);

    const setupRes = await server.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      payload: {
        owner: {
          name: 'Dono Status',
          email: 'dono-status@zincfestas.local',
          cpf: '52998224725',
          password: 'SenhaForte!123',
        },
        company: {
          legalName: 'ZiNC Decorações LTDA',
          tradeName: 'ZiNC Decorações & Festas',
          cnpj: '11222333000181',
          taxRegime: 'SIMPLES_NACIONAL',
          zipCode: '01310-100',
          street: 'Av Paulista',
          number: '100',
          neighborhood: 'Bela Vista',
          city: 'São Paulo',
          state: 'SP',
          phone: '11999990000',
          email: 'contato@zincfestas.local',
          legalRepName: 'Dono Status',
          legalRepCpf: '52998224725',
          legalRepRole: 'Sócio Administrador',
        },
      },
    });
    expect(setupRes.statusCode).toBe(201);
    const token = setupRes.json().sessionToken as string;

    const authRes = await server.app.inject({
      method: 'GET',
      url: '/api/v1/system/status',
      headers: {authorization: `Bearer ${token}`},
    });

    expect(authRes.statusCode).toBe(200);
    const body = authRes.json();
    expect(body.ok).toBe(true);
    expect(body.dataDir).toBe(tmpDir);
    expect(body.port).toBe(4330);
  });
});
