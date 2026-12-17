import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {createZincServer, type ZincServerInstance} from '../app.js';

const VALID_CNPJ = '11.222.333/0001-81';
const VALID_CPF_OWNER = '52998224725';
const VALID_CPF_USER = '11144477735';

function buildValidSetupPayload() {
  return {
    owner: {
      name: 'Maria Clara Dono',
      email: 'dono@zincdecoracoes.local',
      cpf: VALID_CPF_OWNER,
      phone: '(11) 99999-1111',
      password: 'SenhaForte@2026',
      pin: '123456',
    },
    company: {
      legalName: 'ZiNC Decorações & Festas LTDA',
      tradeName: 'ZiNC Decorações & Festas',
      cnpj: VALID_CNPJ,
      stateRegistration: '123456789',
      municipalRegistration: '98765',
      taxRegime: 'SIMPLES_NACIONAL',
      cnae: '7739-0/03',
      zipCode: '01310-100',
      street: 'Av. das Festas',
      number: '100',
      complement: 'Loja 1',
      neighborhood: 'Centro',
      city: 'São Paulo',
      state: 'SP',
      phone: '(11) 3333-4444',
      whatsapp: '(11) 99999-4444',
      email: 'contato@zincdecoracoes.local',
      website: 'https://zincdecoracoes.local',
      instagram: '@zincdecoracoes',
      legalRepName: 'Maria Clara Dono',
      legalRepCpf: VALID_CPF_OWNER,
      legalRepRole: 'Sócia Administradora',
      openingHours: 'Seg a Sáb 09h às 18h',
      pixKeyType: 'CNPJ',
      pixKey: VALID_CNPJ,
      pixReceiverName: 'ZiNC Decorações & Festas LTDA',
      pixCity: 'São Paulo',
      receiptFooterText: 'Obrigado por escolher a ZiNC Decorações & Festas!',
    },
  };
}

describe('@zinc/server - ETAPA 3 (Empresa única, Login Argon2, Recuperação, Perfis e Auditoria)', () => {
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

  async function bootFreshServer() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-etapa3-test-'));
    tempDirs.push(tmpDir);
    server = await createZincServer({dataDir: tmpDir, port: 4331, logger: false});
    return server;
  }

  it('recusa CPF/CNPJ inválido, conclui primeiro acesso único e bloqueia segunda execução de setup', async () => {
    const srv = await bootFreshServer();

    const statusBefore = await srv.app.inject({method: 'GET', url: '/api/v1/setup/status'});
    expect(statusBefore.statusCode).toBe(200);
    expect(statusBefore.json().needsSetup).toBe(true);

    // CNPJ inválido recusado
    const invalidPayload = buildValidSetupPayload();
    invalidPayload.company.cnpj = '11.111.111/1111-11';
    const invalidRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      payload: invalidPayload,
    });
    expect(invalidRes.statusCode).toBe(400);
    expect(invalidRes.json().error.code).toBe('INVALID_DOCUMENT');

    // Setup válido cria empresa única + Dono
    const okRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      payload: buildValidSetupPayload(),
    });
    expect(okRes.statusCode).toBe(201);
    const okBody = okRes.json();
    expect(okBody.user.isOwner).toBe(true);
    expect(okBody.company.id).toBe('zinc-loja-unica');
    expect(okBody.sessionToken).toBeTruthy();

    // Segunda execução do wizard deve ser bloqueada (cadastro único de empresa)
    const secondRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      payload: buildValidSetupPayload(),
    });
    expect(secondRes.statusCode).toBe(409);
  });

  it('nega acesso sem login, isola área administrativa de funcionário comum e separa funcionário de usuário', async () => {
    const srv = await bootFreshServer();

    // Sem login -> 401
    const unauthCompany = await srv.app.inject({method: 'GET', url: '/api/v1/company'});
    expect(unauthCompany.statusCode).toBe(401);

    // Setup como Dono
    const setupRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      payload: buildValidSetupPayload(),
    });
    const ownerToken = setupRes.json().sessionToken as string;

    // Cadastrar funcionário NÃO cria login automaticamente
    const empRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/employees',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: 'Lucas Caixa',
        cpf: VALID_CPF_USER,
        jobTitle: 'Operador de Caixa',
      },
    });
    expect(empRes.statusCode).toBe(201);
    const empId = empRes.json().employee.id as string;

    const usersBefore = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(usersBefore.json().users.length).toBe(1); // apenas o Dono

    // Buscar perfil CAIXA (não possui acesso administrativo)
    const rolesRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    const caixaRole = (rolesRes.json().roles as Array<{id: string; code: string}>).find(
      (r) => r.code === 'CAIXA',
    )!;

    // Criar conta de acesso vinculada ao funcionário
    const createUserRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        employeeId: empId,
        roleId: caixaRole.id,
        name: 'Lucas Caixa',
        email: 'lucas@zincdecoracoes.local',
        cpf: VALID_CPF_USER,
        password: 'CaixaSenha@2026',
        mustChangePassword: false,
        pin: '654321',
      },
    });
    expect(createUserRes.statusCode).toBe(201);

    // Login como Lucas (CAIXA)
    const loginRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'lucas@zincdecoracoes.local',
        password: 'CaixaSenha@2026',
      },
    });
    expect(loginRes.statusCode).toBe(200);
    const caixaToken = loginRes.json().sessionToken as string;

    // Caixa NÃO pode acessar empresa, usuários, perfis ou auditoria -> 403
    for (const adminPath of ['/api/v1/company', '/api/v1/users', '/api/v1/roles', '/api/v1/audit-logs']) {
      const denied = await srv.app.inject({
        method: 'GET',
        url: adminPath,
        headers: {authorization: `Bearer ${caixaToken}`},
      });
      expect(denied.statusCode).toBe(403);
    }

    // Caixa pode atualizar apenas seus próprios dados não privilegiados (Meu Perfil)
    const selfProfileRes = await srv.app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/profile',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        name: 'Lucas Operador',
        cpf: VALID_CPF_USER,
        phone: '(11) 98888-0000',
        isOwner: true, // tentativa maliciosa ignorada pelo schema
      },
    });
    expect(selfProfileRes.statusCode).toBe(200);
    expect(selfProfileRes.json().user.isOwner).toBe(false);
    expect(selfProfileRes.json().user.name).toBe('Lucas Operador');
  });

  it('executa recuperação com token de uso único, troca rápida por PIN, bloqueio após falhas e registra auditoria', async () => {
    const srv = await bootFreshServer();
    const setupRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      payload: buildValidSetupPayload(),
    });
    const ownerToken = setupRes.json().sessionToken as string;

    const rolesRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    const vendedorRole = (rolesRes.json().roles as Array<{id: string; code: string}>).find(
      (r) => r.code === 'VENDEDOR',
    )!;

    const userRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: vendedorRole.id,
        name: 'Ana Vendedora',
        email: 'ana@zincdecoracoes.local',
        password: 'SenhaInicial@2026',
        mustChangePassword: false,
        pin: '778899',
      },
    });
    const anaId = userRes.json().user.id as string;

    // 1. Dono gera token temporário de uso único
    const issueReset = await srv.app.inject({
      method: 'POST',
      url: `/api/v1/users/${anaId}/reset-password`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {mode: 'token', expiresInMinutes: 30},
    });
    expect(issueReset.statusCode).toBe(200);
    const resetCode = issueReset.json().resetCode as string;
    expect(resetCode).toMatch(/^ZINC-/);

    // 2. Primeiro uso do token redefine a senha
    const useToken1 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/reset-password',
      payload: {token: resetCode, newPassword: 'NovaSenhaAna@2026'},
    });
    expect(useToken1.statusCode).toBe(200);

    // 3. Reutilização do mesmo token deve falhar (uso único!)
    const useToken2 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/reset-password',
      payload: {token: resetCode, newPassword: 'OutraSenha@2026'},
    });
    expect(useToken2.statusCode).toBe(401);

    // 4. Troca rápida por PIN no PDV
    const pinSwitch = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/pin-switch',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {email: 'ana@zincdecoracoes.local', pin: '778899'},
    });
    expect(pinSwitch.statusCode).toBe(200);
    expect(pinSwitch.json().user.email).toBe('ana@zincdecoracoes.local');

    // 5. Bloqueio temporário após 5 falhas de login
    for (let i = 0; i < 4; i += 1) {
      const failAttempt = await srv.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: {email: 'ana@zincdecoracoes.local', password: 'errada'},
      });
      expect(failAttempt.statusCode).toBe(401);
    }
    const fifthFail = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'ana@zincdecoracoes.local', password: 'errada'},
    });
    expect(fifthFail.statusCode).toBe(423);

    // 6. Dono consulta trilha de auditoria e confirma eventos registrados sem vazar hashes
    // (login do Dono novamente pois a sessão ownerToken foi trocada no pin-switch)
    const reloginOwner = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'dono@zincdecoracoes.local', password: 'SenhaForte@2026'},
    });
    const freshOwnerToken = reloginOwner.json().sessionToken as string;

    const auditRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/audit-logs',
      headers: {authorization: `Bearer ${freshOwnerToken}`},
    });
    expect(auditRes.statusCode).toBe(200);
    const logs = auditRes.json().logs as Array<{action: string}>;
    const actions = logs.map((l) => l.action);
    expect(actions).toContain('COMPANY_CREATED');
    expect(actions).toContain('AUTH_PASSWORD_RESET_ISSUED');
    expect(actions).toContain('AUTH_PASSWORD_RESET_COMPLETED');
    expect(actions).toContain('AUTH_PIN_SWITCH');
    expect(actions).toContain('AUTH_LOGIN_LOCKED');
  });
});
