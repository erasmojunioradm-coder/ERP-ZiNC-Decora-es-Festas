import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {DIAGNOSTIC_COPY_HEADER} from '@zinc/shared';
import {createZincServer, type ZincServerInstance} from '../app.js';

describe('@zinc/server - ETAPA 4 (Diagnóstico com requestId, logs em arquivo e controle de pilha)', () => {
  let tmpDir: string;
  let server: ZincServerInstance | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-etapa4-test-'));
    server = await createZincServer({dataDir: tmpDir, port: 0, logger: false});

    // Rota controlada de teste para simular exceção inesperada no servidor
    server.app.get('/api/v1/test-boom', async () => {
      throw new Error('Falha inesperada CPF 529.982.247-25 senha=segredo123');
    });
  });

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    fs.rmSync(tmpDir, {recursive: true, force: true});
  });

  async function setupOwnerAndCashier() {
    const setupRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      payload: {
        owner: {
          name: 'Dono ZiNC',
          email: 'dono@zincfestas.local',
          cpf: '52998224725',
          password: 'SenhaForte!123',
        },
        company: {
          legalName: 'ZiNC Decoracoes e Festas LTDA',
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
          legalRepName: 'Dono ZiNC',
          legalRepCpf: '52998224725',
          legalRepRole: 'Sócio Administrador',
        },
      },
    });
    expect(setupRes.statusCode).toBe(201);
    const ownerToken = setupRes.json().sessionToken as string;

    const rolesRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    const caixaRole = (rolesRes.json().roles as Array<{id: string; code: string}>).find(
      (r) => r.code === 'CAIXA',
    )!;

    const createCashierRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: caixaRole.id,
        name: 'Operador Caixa',
        email: 'caixa@zincfestas.local',
        cpf: '11144477735',
        password: 'CaixaSenha!123',
        mustChangePassword: false,
      },
    });
    expect(createCashierRes.statusCode).toBe(201);

    const loginCashierRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'caixa@zincfestas.local', password: 'CaixaSenha!123'},
    });
    expect(loginCashierRes.statusCode).toBe(200);
    const cashierToken = loginCashierRes.json().sessionToken as string;

    return {ownerToken, cashierToken};
  }

  it('gera requestId na resposta e no arquivo de log NDJSON, e oculta pilha sem diagnostics:view', async () => {
    const {ownerToken, cashierToken} = await setupOwnerAndCashier();

    // Disparar erro 500 controlado
    const boomRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/test-boom',
      headers: {authorization: `Bearer ${cashierToken}`},
    });
    expect(boomRes.statusCode).toBe(500);
    const requestId = boomRes.headers['x-request-id'] as string;
    expect(typeof requestId).toBe('string');
    expect(requestId.length).toBeGreaterThan(6);

    const boomBody = boomRes.json() as {error: {code: string; message: string; requestId: string}};
    expect(boomBody.error.code).toBe('INTERNAL_ERROR');
    expect(boomBody.error.requestId).toBe(requestId);

    // Aguardar gravação assíncrona no SQLite e arquivo NDJSON
    await new Promise((r) => setTimeout(r, 80));

    // Conferir arquivo de log NDJSON na pasta de dados
    const logFile = path.join(tmpDir, 'logs', 'zinc-server.log');
    expect(fs.existsSync(logFile)).toBe(true);
    const logContent = fs.readFileSync(logFile, 'utf8');
    expect(logContent).toContain(requestId);
    expect(logContent).not.toContain('529.982.247-25');
    expect(logContent).not.toContain('segredo123');

    // Usuário sem diagnostics:view NÃO recebe a pilha nem logs
    const cashierLookup = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/diagnostics/errors/${requestId}`,
      headers: {authorization: `Bearer ${cashierToken}`},
    });
    expect(cashierLookup.statusCode).toBe(200);
    const cashierData = cashierLookup.json();
    expect(cashierData.stackIncluded).toBe(false);
    expect(cashierData.stack).toBeNull();
    expect(cashierData.recentLogs).toEqual([]);
    expect(cashierData.omittedReason).toContain('diagnostics:view');

    // Usuário sem diagnostics:view recebe 403 ao tentar listar todos os erros
    const cashierList = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/diagnostics/errors',
      headers: {authorization: `Bearer ${cashierToken}`},
    });
    expect(cashierList.statusCode).toBe(403);

    // Dono (com diagnostics:view) recebe a pilha sanitizada e linhas de log ligadas ao requestId
    const ownerLookup = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/diagnostics/errors/${requestId}`,
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(ownerLookup.statusCode).toBe(200);
    const ownerData = ownerLookup.json();
    expect(ownerData.found).toBe(true);
    expect(ownerData.stackIncluded).toBe(true);
    expect(ownerData.stack).toContain('Error: Falha inesperada');
    expect(ownerData.stack).not.toContain('529.982.247-25');
    expect(ownerData.recentLogs.length).toBeGreaterThan(0);
  });

  it('registra erro de cliente, marca como resolvido e gera relatório geral e exportação de logs', async () => {
    const {ownerToken} = await setupOwnerAndCashier();

    const reportRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/diagnostics/client-errors',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        source: 'web',
        code: 'REACT_ERROR_BOUNDARY',
        route: '/pdv',
        screen: 'Caixa PDV',
        userAction: 'Clicou em Receber',
        message: 'Falha ao ler cliente dora@teste.com CPF 529.982.247-25',
        stack: 'TypeError: Cannot read properties of undefined',
      },
    });
    expect(reportRes.statusCode).toBe(201);
    const createdId = reportRes.json().id as string;

    const listRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/diagnostics/errors?resolved=false',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(listRes.statusCode).toBe(200);
    const errors = listRes.json().errors as Array<{id: string; message: string; resolved: boolean}>;
    const found = errors.find((e) => e.id === createdId);
    expect(found).toBeDefined();
    expect(found!.message).not.toContain('529.982.247-25');
    expect(found!.message).not.toContain('dora@teste.com');

    const resolveRes = await server!.app.inject({
      method: 'PATCH',
      url: `/api/v1/diagnostics/errors/${createdId}/resolve`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {resolved: true},
    });
    expect(resolveRes.statusCode).toBe(200);
    expect(resolveRes.json().errorRecord.resolved).toBe(true);

    const overviewRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/diagnostics/overview',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(overviewRes.statusCode).toBe(200);
    expect(overviewRes.json().generalReportMarkdown.startsWith(DIAGNOSTIC_COPY_HEADER)).toBe(true);

    const exportRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/diagnostics/logs/export',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.headers['content-type']).toContain('text/plain');
  });
});
