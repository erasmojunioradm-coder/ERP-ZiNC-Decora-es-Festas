import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {sanitizeDiagnosticText} from '@zinc/shared';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createZincServer, type ZincServerInstance} from '../app.js';
import {sanitizeAuditData} from '../security/audit.js';
import * as securityCrypto from '../security/crypto.js';
import {runDatabaseMaintenanceCleanup} from '../security/maintenance.js';
import {MemoryRateLimiter} from '../security/rate-limit.js';

const VALID_CNPJ = '11.222.333/0001-81';
const VALID_CPF_OWNER = '52998224725';
const VALID_CPF_USER = '11144477735';

function buildSetupPayload() {
  return {
    owner: {
      name: 'Maria Dono',
      email: 'dono@zincfestas.local',
      cpf: VALID_CPF_OWNER,
      password: 'SenhaForte@2026',
      pin: '123456',
    },
    company: {
      legalName: 'ZiNC Decorações & Festas LTDA',
      tradeName: 'ZiNC Decorações & Festas',
      cnpj: VALID_CNPJ,
      taxRegime: 'SIMPLES_NACIONAL',
      zipCode: '01310-100',
      street: 'Av. Paulista',
      number: '100',
      neighborhood: 'Bela Vista',
      city: 'São Paulo',
      state: 'SP',
      phone: '(11) 99999-0000',
      email: 'contato@zincfestas.local',
      legalRepName: 'Maria Dono',
      legalRepCpf: VALID_CPF_OWNER,
      legalRepRole: 'Sócia Administradora',
    },
  };
}

describe('@zinc/server - Blindagem e Regressões de Segurança', () => {
  let tmpDir: string;
  let server: ZincServerInstance | null = null;

  let leakedFindings: string[] = [];

  const forbiddenResponseKeys = new Set([
    'passwordHash',
    'pinHash',
    'tokenHash',
    'signTokenHash',
    'signCodeHash',
    'apiKeyEncrypted',
    'cscTokenEncrypted',
    'failedLoginCount',
    'pinFailedCount',
  ]);

  function scanObjectForLeaks(node: unknown, routePath: string, keyPath = ''): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((item, idx) => scanObjectForLeaks(item, routePath, `${keyPath}[${idx}]`));
      return;
    }
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const nextPath = keyPath ? `${keyPath}.${k}` : k;
      if (forbiddenResponseKeys.has(k)) {
        leakedFindings.push(`${routePath} -> ${nextPath}`);
      }
      scanObjectForLeaks(v, routePath, nextPath);
    }
  }

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-sec-test-'));
    leakedFindings = [];
    server = await createZincServer({dataDir: tmpDir, port: 0, logger: false});
    server.app.addHook('onSend', async (request, reply, payload) => {
      const contentType = String(reply.getHeader('content-type') ?? '');
      if (contentType.includes('application/json') && typeof payload === 'string') {
        try {
          scanObjectForLeaks(JSON.parse(payload), `${request.method} ${request.url}`);
        } catch {
          // ignora respostas não JSON
        }
      }
      return payload;
    });
  });

  afterEach(async () => {
    const capturedLeaks = [...leakedFindings];
    if (server) {
      await server.close();
      server = null;
    }
    fs.rmSync(tmpDir, {recursive: true, force: true});
    expect(capturedLeaks).toEqual([]);
  });

  async function setupOwner() {
    const res = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      payload: buildSetupPayload(),
    });
    expect(res.statusCode).toBe(201);
    return res.json().sessionToken as string;
  }

  it('rejeita origem null e domínios externos no CORS e envia cabeçalhos de proteção', async () => {
    const badNullOrigin = await server!.app.inject({
      method: 'GET',
      url: '/health',
      headers: {origin: 'null'},
    });
    expect(badNullOrigin.statusCode).toBe(200);
    expect(badNullOrigin.headers['access-control-allow-origin']).toBeUndefined();
    expect(badNullOrigin.headers['x-content-type-options']).toBe('nosniff');

    const badRunAppOrigin = await server!.app.inject({
      method: 'GET',
      url: '/health',
      headers: {origin: 'https://atacante-externo.run.app'},
    });
    expect(badRunAppOrigin.headers['access-control-allow-origin']).toBeUndefined();

    const okLocalOrigin = await server!.app.inject({
      method: 'GET',
      url: '/health',
      headers: {origin: 'http://localhost:3000'},
    });
    expect(okLocalOrigin.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  });

  it('bloqueia data URL SVG XSS em logo/avatar e permite remover logotipo e foto enviando null', async () => {
    const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from('<svg onload="alert(1)"/>').toString('base64')}`;

    const badSetup = buildSetupPayload();
    (badSetup.company as Record<string, unknown>).logoDataUrl = svgDataUrl;
    const badSetupRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      payload: badSetup,
    });
    expect(badSetupRes.statusCode).toBe(400);

    const ownerToken = await setupOwner();
    const validPngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    // Sobe logotipo PNG válido e depois remove com null
    const companyBase = buildSetupPayload().company;
    const withLogoRes = await server!.app.inject({
      method: 'PUT',
      url: '/api/v1/company',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {...companyBase, logoDataUrl: validPngDataUrl},
    });
    expect(withLogoRes.statusCode).toBe(200);
    expect(withLogoRes.json().company.logoDataUrl).toBe(validPngDataUrl);

    const badSvgCompanyRes = await server!.app.inject({
      method: 'PUT',
      url: '/api/v1/company',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {...companyBase, logoDataUrl: svgDataUrl},
    });
    expect(badSvgCompanyRes.statusCode).toBe(400);

    const removeLogoRes = await server!.app.inject({
      method: 'PUT',
      url: '/api/v1/company',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {...companyBase, logoDataUrl: null},
    });
    expect(removeLogoRes.statusCode).toBe(200);
    expect(removeLogoRes.json().company.logoDataUrl).toBeNull();

    // Foto de perfil: rejeita SVG, salva PNG e remove com null
    const badAvatarRes = await server!.app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/profile',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {name: 'Maria Dono', cpf: VALID_CPF_OWNER, avatarDataUrl: svgDataUrl},
    });
    expect(badAvatarRes.statusCode).toBe(400);

    const okAvatarRes = await server!.app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/profile',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {name: 'Maria Dono', cpf: VALID_CPF_OWNER, avatarDataUrl: validPngDataUrl},
    });
    expect(okAvatarRes.statusCode).toBe(200);
    expect(okAvatarRes.json().user.avatarDataUrl).toBe(validPngDataUrl);

    const clearAvatarRes = await server!.app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/profile',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {name: 'Maria Dono', cpf: VALID_CPF_OWNER, avatarDataUrl: null},
    });
    expect(clearAvatarRes.statusCode).toBe(200);
    expect(clearAvatarRes.json().user.avatarDataUrl).toBeNull();
  });

  it('aplica bloqueio separado de PIN sem travar login por senha, recusa Dono/Admin no pin-switch e limita por sessão', async () => {
    const ownerToken = await setupOwner();

    const rolesRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    const roles = rolesRes.json().roles as Array<{id: string; code: string}>;
    const caixaRole = roles.find((r) => r.code === 'CAIXA')!;
    const vendedorRole = roles.find((r) => r.code === 'VENDEDOR')!;

    // Cria perfil administrativo para garantir recusa via PIN
    const adminRoleRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: 'Supervisor Admin Teste',
        isAdminAreaAllowed: true,
        permissionKeys: ['dashboard:view', 'admin:users'],
      },
    });
    const adminRoleId = adminRoleRes.json().role.id as string;

    // PIN novo com 4 dígitos deve ser recusado ao criar usuário
    const shortPinRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: caixaRole.id,
        name: 'Pin Curto',
        email: 'pincurto@zincfestas.local',
        password: 'CaixaSenha@2026',
        pin: '1234',
        mustChangePassword: false,
      },
    });
    expect(shortPinRes.statusCode).toBe(400);

    await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: caixaRole.id,
        name: 'Operador Caixa',
        email: 'caixa@zincfestas.local',
        password: 'CaixaSenha@2026',
        pin: '112233',
        mustChangePassword: false,
      },
    });

    await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: vendedorRole.id,
        name: 'Operador Vendedor',
        email: 'vendedor@zincfestas.local',
        password: 'VendedorSenha@2026',
        pin: '445566',
        mustChangePassword: false,
      },
    });

    await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: adminRoleId,
        name: 'Gerente Admin',
        email: 'gerente@zincfestas.local',
        password: 'GerenteSenha@2026',
        pin: '778899',
        mustChangePassword: false,
      },
    });

    const caixaLogin = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'caixa@zincfestas.local', password: 'CaixaSenha@2026'},
    });
    const caixaToken = caixaLogin.json().sessionToken as string;

    // 1. pin-switch para o Dono e para perfil administrativo são recusados com 403
    const switchOwner = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/pin-switch',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {email: 'dono@zincfestas.local', pin: '123456'},
    });
    expect(switchOwner.statusCode).toBe(403);

    const switchAdmin = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/pin-switch',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {email: 'gerente@zincfestas.local', pin: '778899'},
    });
    expect(switchAdmin.statusCode).toBe(403);

    // 2. Errar PIN 5 vezes bloqueia apenas o PIN do vendedor alvo, sem bloquear seu login por senha
    for (let i = 0; i < 4; i++) {
      const failPin = await server!.app.inject({
        method: 'POST',
        url: '/api/v1/auth/pin-switch',
        headers: {authorization: `Bearer ${caixaToken}`},
        payload: {email: 'vendedor@zincfestas.local', pin: '000000'},
      });
      expect(failPin.statusCode).toBe(401);
    }

    const fifthFail = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/pin-switch',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {email: 'vendedor@zincfestas.local', pin: '000000'},
    });
    expect(fifthFail.statusCode).toBe(423);

    const lockedPinAttempt = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/pin-switch',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {email: 'vendedor@zincfestas.local', pin: '445566'},
    });
    expect(lockedPinAttempt.statusCode).toBe(423);

    // Login por senha do vendedor continua funcionando normalmente!
    const passwordStillWorks = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'vendedor@zincfestas.local', password: 'VendedorSenha@2026'},
    });
    expect(passwordStillWorks.statusCode).toBe(200);

    // 3. Limite de tentativas de PIN por sessão (10/hora) recusa excedente com 429
    // Já consumimos 8 chamadas na sessão caixaToken (2 forbidden + 6 pin fails); 9 e 10 passam para 401/423 e 11 dá 429
    let hitPinSessionLimit = false;
    for (let i = 0; i < 6; i++) {
      const extraAttempt = await server!.app.inject({
        method: 'POST',
        url: '/api/v1/auth/pin-switch',
        headers: {authorization: `Bearer ${caixaToken}`},
        payload: {email: 'vendedor@zincfestas.local', pin: '000000'},
      });
      if (extraAttempt.statusCode === 429) {
        hitPinSessionLimit = true;
        break;
      }
    }
    expect(hitPinSessionLimit).toBe(true);
  }, 20_000);

  it('impede acesso indevido a anexos entre módulos, sanitiza thumbnail SVG e envia CSP sandbox', async () => {
    const ownerToken = await setupOwner();

    // Cria cliente e anexa PNG com miniatura SVG maliciosa (deve descartar miniatura SVG)
    const custRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        personType: 'PF',
        name: 'Cliente Protegido',
        phones: [{phone: '11988887777', isWhatsapp: true, isPrimary: true}],
      },
    });
    const custId = custRes.json().customer.id as string;

    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    const uploadRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        entityType: 'CUSTOMER',
        entityId: custId,
        category: 'DOCUMENT',
        fileName: 'rg-cliente.png',
        mimeType: 'image/png',
        dataBase64: validPng.toString('base64'),
        thumbnailDataUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
      },
    });
    expect(uploadRes.statusCode).toBe(201);
    expect(uploadRes.json().attachment.thumbnailDataUrl).toBeNull();
    const attachmentId = uploadRes.json().attachment.id as string;

    // Cria perfil restrito apenas com catalog:view (sem permissão em CUSTOMER, CONTRACT, PAYMENT ou OTHER)
    const limitedRoleRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: 'Apenas Acervo',
        isAdminAreaAllowed: false,
        permissionKeys: ['dashboard:view', 'catalog:view'],
      },
    });
    expect(limitedRoleRes.statusCode).toBe(201);
    const limitedRoleId = limitedRoleRes.json().role.id as string;

    await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: limitedRoleId,
        name: 'Estoquista Restrito',
        email: 'estoque@zincfestas.local',
        password: 'EstoqueSenha@2026',
        mustChangePassword: false,
      },
    });

    const loginLimited = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'estoque@zincfestas.local', password: 'EstoqueSenha@2026'},
    });
    const limitedToken = loginLimited.json().sessionToken as string;

    const listDenied = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/attachments?entityType=CUSTOMER&entityId=${custId}`,
      headers: {authorization: `Bearer ${limitedToken}`},
    });
    expect(listDenied.statusCode).toBe(403);

    const contentDenied = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/attachments/${attachmentId}/content`,
      headers: {authorization: `Bearer ${limitedToken}`},
    });
    expect(contentDenied.statusCode).toBe(403);

    const paymentUploadDenied = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: {authorization: `Bearer ${limitedToken}`},
      payload: {
        entityType: 'PAYMENT',
        entityId: 'pag-1',
        category: 'RECEIPT',
        fileName: 'recibo.png',
        mimeType: 'image/png',
        dataBase64: validPng.toString('base64'),
      },
    });
    expect(paymentUploadDenied.statusCode).toBe(403);

    const deleteDenied = await server!.app.inject({
      method: 'DELETE',
      url: `/api/v1/attachments/${attachmentId}`,
      headers: {authorization: `Bearer ${limitedToken}`},
    });
    expect(deleteDenied.statusCode).toBe(403);

    // Dono baixa conteúdo com Content-Security-Policy: sandbox
    const ownerContent = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/attachments/${attachmentId}/content`,
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(ownerContent.statusCode).toBe(200);
    expect(ownerContent.headers['content-security-policy']).toBe('sandbox');
  });

  it('bloqueia escalonamento de privilégios em usuários/perfis, valida limites de segurança e aplica rate limit em diagnóstico', async () => {
    const ownerToken = await setupOwner();

    // Cria perfil Gerente Delegado com admin:users e admin:roles (sem admin:company_sensitive)
    const managerRoleRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: 'Gerente Usuários',
        isAdminAreaAllowed: true,
        permissionKeys: ['dashboard:view', 'admin:users', 'admin:roles'],
      },
    });
    expect(managerRoleRes.statusCode).toBe(201);
    const managerRoleId = managerRoleRes.json().role.id as string;

    const mgrCreate = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: managerRoleId,
        name: 'Gerente Paula',
        email: 'paula@zincfestas.local',
        cpf: VALID_CPF_USER,
        password: 'PaulaSenha@2026',
        mustChangePassword: false,
      },
    });
    const mgrId = mgrCreate.json().user.id as string;

    const rolesRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    const caixaRole = (rolesRes.json().roles as Array<{id: string; code: string}>).find(
      (r) => r.code === 'CAIXA',
    )!;

    const otherCreate = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: caixaRole.id,
        name: 'Outro Usuário',
        email: 'outro@zincfestas.local',
        password: 'OutroSenha@2026',
        mustChangePassword: false,
      },
    });
    const otherId = otherCreate.json().user.id as string;

    const mgrLogin = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'paula@zincfestas.local', password: 'PaulaSenha@2026'},
    });
    const mgrToken = mgrLogin.json().sessionToken as string;

    // 1. Não pode alterar próprias permissões individuais
    const selfPermEsc = await server!.app.inject({
      method: 'PUT',
      url: `/api/v1/users/${mgrId}/permissions`,
      headers: {authorization: `Bearer ${mgrToken}`},
      payload: {overrides: [{permissionKey: 'admin:company_sensitive', granted: true}]},
    });
    expect(selfPermEsc.statusCode).toBe(403);

    // 2. Não pode conceder permissão que não possui para outro usuário
    const otherPermEsc = await server!.app.inject({
      method: 'PUT',
      url: `/api/v1/users/${otherId}/permissions`,
      headers: {authorization: `Bearer ${mgrToken}`},
      payload: {overrides: [{permissionKey: 'admin:company_sensitive', granted: true}]},
    });
    expect(otherPermEsc.statusCode).toBe(403);

    // 3. Não pode criar perfil concedendo admin:company_sensitive ou admin:settings sem possuir
    const roleEsc = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${mgrToken}`},
      payload: {
        name: 'Perfil Escalonado',
        isAdminAreaAllowed: true,
        permissionKeys: ['admin:company_sensitive', 'admin:settings'],
      },
    });
    expect(roleEsc.statusCode).toBe(403);

    // 4. Conflito de e-mail duplicado em PUT /api/v1/users/:id retorna 409 em vez de 500
    const dupEmailUpdate = await server!.app.inject({
      method: 'PUT',
      url: `/api/v1/users/${otherId}`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: caixaRole.id,
        name: 'Outro Usuário',
        email: 'paula@zincfestas.local',
        active: true,
      },
    });
    expect(dupEmailUpdate.statusCode).toBe(409);

    // 5. Parâmetros de segurança inválidos em /api/v1/settings são rejeitados com 400
    const badSettings = await server!.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {entries: [{key: 'auth.maxFailedAttempts', value: '9999'}]},
    });
    expect(badSettings.statusCode).toBe(400);

    // 6. Rate limit em POST /api/v1/diagnostics/client-errors para chamadas anônimas em excesso
    let hit429 = false;
    for (let i = 0; i < 30; i++) {
      const r = await server!.app.inject({
        method: 'POST',
        url: '/api/v1/diagnostics/client-errors',
        payload: {
          source: 'web',
          code: 'CLIENT_RUNTIME_ERROR',
          message: `Erro teste ${i}`,
        },
      });
      if (r.statusCode === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);
  });

  it('bloqueia domínios que simulam prefixo IP no CORS, aceita faixas privadas válidas e protege POST com cookie contra CSRF', async () => {
    const spoofedOrigins = [
      'https://10.evil.com',
      'https://192.168.atacante.com.br',
      'https://172.16.malicioso.net',
      'file://',
    ];
    for (const badOrigin of spoofedOrigins) {
      const res = await server!.app.inject({
        method: 'GET',
        url: '/health',
        headers: {origin: badOrigin},
      });
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    }

    const allowedOrigins = [
      'http://192.168.1.20:4320',
      'http://10.0.0.5:4320',
      'http://172.20.1.1:4320',
      'http://127.0.0.1:4320',
      'http://localhost:3000',
    ];
    for (const okOrigin of allowedOrigins) {
      const res = await server!.app.inject({
        method: 'GET',
        url: '/health',
        headers: {origin: okOrigin},
      });
      expect(res.headers['access-control-allow-origin']).toBe(okOrigin);
    }

    // Configura loja e obtém cookie de sessão
    await setupOwner();
    const loginRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'dono@zincfestas.local', password: 'SenhaForte@2026'},
    });
    expect(loginRes.statusCode).toBe(200);
    const setCookieHeader = loginRes.headers['set-cookie'];
    const rawCookie = Array.isArray(setCookieHeader) ? setCookieHeader[0]! : (setCookieHeader as string);
    const sessionCookie = rawCookie.split(';')[0]!;

    // POST autenticado por cookie com Origin externo + X-Requested-With deve ser recusado com 403
    const csrfBlocked = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {
        cookie: sessionCookie,
        origin: 'https://10.evil.com',
        'x-requested-with': 'ZiNC-Web',
      },
      payload: {
        personType: 'PF',
        name: 'Teste CSRF',
        phones: [{phone: '11999990000', isPrimary: true, isWhatsapp: true}],
      },
    });
    expect(csrfBlocked.statusCode).toBe(403);

    // POST autenticado por cookie sem Origin também é recusado
    const missingOriginBlocked = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {
        cookie: sessionCookie,
        'x-requested-with': 'ZiNC-Web',
      },
      payload: {
        personType: 'PF',
        name: 'Teste Sem Origin',
        phones: [{phone: '11999990000', isPrimary: true, isWhatsapp: true}],
      },
    });
    expect(missingOriginBlocked.statusCode).toBe(403);

    // POST autenticado por cookie com Origin válido do servidor funciona
    const csrfAllowed = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {
        cookie: sessionCookie,
        origin: 'http://127.0.0.1:4320',
        'x-requested-with': 'ZiNC-Web',
      },
      payload: {
        personType: 'PF',
        name: 'Cliente Legítimo Cookie',
        phones: [{phone: '11999990001', isPrimary: true, isWhatsapp: true}],
      },
    });
    expect(csrfAllowed.statusCode).toBe(201);
  });

  it('ignora X-Forwarded-For por padrão e exige loopback ou token em POST /api/v1/setup/complete', async () => {
    // 1. Setup a partir de IP remoto sem token e com X-Forwarded-For forjado -> 403
    const remoteNoToken = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      remoteAddress: '203.0.113.10',
      headers: {
        'x-forwarded-for': '127.0.0.1',
      },
      payload: buildSetupPayload(),
    });
    expect(remoteNoToken.statusCode).toBe(403);

    // 2. Setup a partir de IP remoto com token errado -> 403
    const remoteWrongToken = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      remoteAddress: '203.0.113.10',
      headers: {
        'x-zinc-setup-token': 'token-invalido-000',
      },
      payload: buildSetupPayload(),
    });
    expect(remoteWrongToken.statusCode).toBe(403);

    // 3. Setup a partir de IP remoto com o token gravado no disco -> 201
    const tokenOnDisk = fs.readFileSync(path.join(tmpDir, '.zinc-setup.token'), 'utf8').trim();
    expect(tokenOnDisk.length).toBeGreaterThanOrEqual(32);

    const remoteWithValidToken = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      remoteAddress: '203.0.113.10',
      headers: {
        'x-zinc-setup-token': tokenOnDisk,
      },
      payload: buildSetupPayload(),
    });
    expect(remoteWithValidToken.statusCode).toBe(201);
    expect(fs.existsSync(path.join(tmpDir, '.zinc-setup.token'))).toBe(false);

    // 4. Depois de concluído, qualquer tentativa (remota ou loopback) retorna 409
    const afterRemote = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      remoteAddress: '203.0.113.10',
      headers: {'x-zinc-setup-token': tokenOnDisk},
      payload: buildSetupPayload(),
    });
    expect(afterRemote.statusCode).toBe(409);

    const afterLoopback = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/setup/complete',
      payload: buildSetupPayload(),
    });
    expect(afterLoopback.statusCode).toBe(409);
  });

  it('garante contador atômico em login simultâneo, tempo equivalente contra enumeração, desbloqueio loopback e limite em verify-supervisor', async () => {
    const ownerToken = await setupOwner();

    // 1. Medir tempo médio de e-mail inexistente vs senha errada (mesma ordem de grandeza graças ao Argon2 dummy)
    const startUnknown = performance.now();
    const unknownRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: '10.0.0.51',
      payload: {email: 'nao-existe@zincfestas.local', password: 'Errada!123'},
    });
    const unknownDurationMs = performance.now() - startUnknown;
    expect(unknownRes.statusCode).toBe(401);

    const startWrong = performance.now();
    const wrongRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: '10.0.0.52',
      payload: {email: 'dono@zincfestas.local', password: 'Errada!123'},
    });
    const wrongDurationMs = performance.now() - startWrong;
    expect(wrongRes.statusCode).toBe(401);
    expect(unknownDurationMs).toBeGreaterThan(wrongDurationMs * 0.25);

    // Desbloqueia e zera antes do teste de concorrência
    const resetBefore = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/unlock-account-local',
      payload: {email: 'dono@zincfestas.local'},
    });
    expect(resetBefore.statusCode).toBe(200);

    // 2. 20 tentativas de login simultâneas: bloqueia no limite (máximo 4 respostas 401; a partir da 5ª, 423/429)
    const concurrentResponses = await Promise.all(
      Array.from({length: 20}, (_, idx) =>
        server!.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          remoteAddress: `10.0.1.${idx + 1}`,
          payload: {email: 'dono@zincfestas.local', password: 'Errada!123'},
        }),
      ),
    );
    const status401Count = concurrentResponses.filter((r) => r.statusCode === 401).length;
    const status423Count = concurrentResponses.filter((r) => r.statusCode === 423).length;
    expect(status401Count).toBeLessThanOrEqual(4);
    expect(status423Count).toBeGreaterThanOrEqual(16);

    // Mesmo com a senha correta agora, a conta está bloqueada (423)
    const blockedGoodPass = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: '10.0.0.99',
      payload: {email: 'dono@zincfestas.local', password: 'SenhaForte@2026'},
    });
    expect(blockedGoodPass.statusCode).toBe(423);

    // 3. Desbloqueio local é recusado de IP remoto (403) e aceito em loopback (200)
    const remoteUnlock = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/unlock-account-local',
      remoteAddress: '203.0.113.55',
      payload: {email: 'dono@zincfestas.local'},
    });
    expect(remoteUnlock.statusCode).toBe(403);

    const localUnlock = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/unlock-account-local',
      payload: {email: 'dono@zincfestas.local'},
    });
    expect(localUnlock.statusCode).toBe(200);

    const afterUnlockLogin = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: '10.0.0.99',
      payload: {email: 'dono@zincfestas.local', password: 'SenhaForte@2026'},
    });
    expect(afterUnlockLogin.statusCode).toBe(200);

    // 4. POST /api/v1/pos/verify-supervisor também aplica bloqueio de PIN do supervisor por e-mail
    const rolesRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    const caixaRole = (rolesRes.json().roles as Array<{id: string; code: string}>).find(
      (r) => r.code === 'CAIXA',
    )!;
    await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: caixaRole.id,
        name: 'Caixa PDV',
        email: 'caixapdv@zincfestas.local',
        password: 'CaixaSenha@2026',
        pin: '998877',
        mustChangePassword: false,
      },
    });
    const caixaLogin = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'caixapdv@zincfestas.local', password: 'CaixaSenha@2026'},
    });
    const caixaToken = caixaLogin.json().sessionToken as string;

    for (let i = 0; i < 4; i++) {
      const supFail = await server!.app.inject({
        method: 'POST',
        url: '/api/v1/pos/verify-supervisor',
        headers: {authorization: `Bearer ${caixaToken}`},
        payload: {email: 'dono@zincfestas.local', credential: '000000', action: 'DISCOUNT'},
      });
      expect(supFail.statusCode).toBe(401);
    }
    const supFifthFail = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/verify-supervisor',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {email: 'dono@zincfestas.local', credential: '000000', action: 'DISCOUNT'},
    });
    expect(supFifthFail.statusCode).toBe(423);
  }, 20_000);

  it('impede escalonamento via atribuição de perfis superiores, protege reset-password/edição de usuário mais privilegiado e bloqueia vazamento de hashes em respostas HTTP', async () => {
    const ownerToken = await setupOwner();

    // Cria perfil Gestor de RH limitado (admin:users e admin:roles, SEM finance:view nem admin:settings)
    const hrRoleRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: 'Gestor RH Limitado',
        isAdminAreaAllowed: true,
        permissionKeys: ['dashboard:view', 'admin:users', 'admin:roles'],
      },
    });
    expect(hrRoleRes.statusCode).toBe(201);
    const hrRoleId = hrRoleRes.json().role.id as string;

    // Cria perfil Diretor Financeiro superior (tem finance:view e admin:settings que o RH não possui)
    const finRoleRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: 'Diretor Financeiro',
        isAdminAreaAllowed: true,
        permissionKeys: ['dashboard:view', 'finance:view', 'admin:settings'],
      },
    });
    expect(finRoleRes.statusCode).toBe(201);
    const finRoleId = finRoleRes.json().role.id as string;

    const rolesRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    const caixaRole = (rolesRes.json().roles as Array<{id: string; code: string}>).find(
      (r) => r.code === 'CAIXA',
    )!;

    // Cria operador RH, Diretor Financeiro e Caixa comum
    await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: hrRoleId,
        name: 'Operador RH',
        email: 'rh@zincfestas.local',
        password: 'RhSenha@2026',
        mustChangePassword: false,
      },
    });

    const finUserRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: finRoleId,
        name: 'Diretor Fin',
        email: 'diretor@zincfestas.local',
        password: 'FinSenha@2026',
        mustChangePassword: false,
      },
    });
    const finUserId = finUserRes.json().user.id as string;

    const caixaUserRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: caixaRole.id,
        name: 'Operador Caixa Subconjunto',
        email: 'caixasub@zincfestas.local',
        password: 'CaixaSub@2026',
        mustChangePassword: false,
      },
    });
    const caixaUserId = caixaUserRes.json().user.id as string;

    // Login como Operador RH (não-Dono)
    const hrLogin = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'rh@zincfestas.local', password: 'RhSenha@2026'},
    });
    const hrToken = hrLogin.json().sessionToken as string;

    // 1. RH NÃO pode criar usuário no perfil Diretor Financeiro (permissões que RH não possui)
    const createSuperior = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${hrToken}`},
      payload: {
        roleId: finRoleId,
        name: 'Tentativa Escalonada',
        email: 'escalado@zincfestas.local',
        password: 'EscSenha@2026',
        mustChangePassword: false,
      },
    });
    expect(createSuperior.statusCode).toBe(403);

    // 2. RH NÃO pode editar o Diretor Financeiro nem rebaixar/alterar seus dados
    const editSuperior = await server!.app.inject({
      method: 'PUT',
      url: `/api/v1/users/${finUserId}`,
      headers: {authorization: `Bearer ${hrToken}`},
      payload: {
        roleId: hrRoleId,
        name: 'Diretor Alterado',
        email: 'diretor@zincfestas.local',
        active: true,
      },
    });
    expect(editSuperior.statusCode).toBe(403);

    // 3. RH NÃO pode redefinir a senha do Diretor Financeiro
    const resetSuperior = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/users/${finUserId}/reset-password`,
      headers: {authorization: `Bearer ${hrToken}`},
      payload: {mode: 'provisional', provisionalPassword: 'NovaProvisoria@2026'},
    });
    expect(resetSuperior.statusCode).toBe(403);

    // 4. RH NÃO pode alterar permissões individuais do Diretor Financeiro
    const overrideSuperior = await server!.app.inject({
      method: 'PUT',
      url: `/api/v1/users/${finUserId}/permissions`,
      headers: {authorization: `Bearer ${hrToken}`},
      payload: {overrides: []},
    });
    expect(overrideSuperior.statusCode).toBe(403);

    // 5. RH NÃO pode editar o perfil Diretor Financeiro em PUT /api/v1/roles/:id
    const editSuperiorRole = await server!.app.inject({
      method: 'PUT',
      url: `/api/v1/roles/${finRoleId}`,
      headers: {authorization: `Bearer ${hrToken}`},
      payload: {
        name: 'Diretor Financeiro Editado',
        isAdminAreaAllowed: true,
        permissionKeys: ['dashboard:view'],
      },
    });
    expect(editSuperiorRole.statusCode).toBe(403);

    // 6. RH PODE criar um perfil com subconjunto das suas permissões, mas NÃO promover o Caixa para um perfil superior
    const subsetRoleRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${hrToken}`},
      payload: {
        name: 'Auxiliar Painel',
        isAdminAreaAllowed: false,
        permissionKeys: ['dashboard:view'],
      },
    });
    expect(subsetRoleRes.statusCode).toBe(201);

    // Dono consegue editar qualquer usuário (incluindo Diretor Financeiro) e PUT /users/:id não vaza hashes
    const ownerUpdateFin = await server!.app.inject({
      method: 'PUT',
      url: `/api/v1/users/${finUserId}`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        roleId: finRoleId,
        name: 'Diretor Fin Atualizado',
        email: 'diretor@zincfestas.local',
        active: true,
      },
    });
    expect(ownerUpdateFin.statusCode).toBe(200);
    const updatedUserJson = ownerUpdateFin.json().user as Record<string, unknown>;
    expect(updatedUserJson.name).toBe('Diretor Fin Atualizado');
    expect(updatedUserJson.passwordHash).toBeUndefined();
    expect(updatedUserJson.pinHash).toBeUndefined();
    expect(updatedUserJson.failedLoginCount).toBeUndefined();
    expect(updatedUserJson.pinFailedCount).toBeUndefined();

    // RH ainda não pode promover um usuário que gerencia para o perfil superior Diretor Financeiro
    const caixaEditDeniedPromote = await server!.app.inject({
      method: 'PUT',
      url: `/api/v1/users/${caixaUserId}`,
      headers: {authorization: `Bearer ${hrToken}`},
      payload: {
        roleId: finRoleId,
        name: 'Caixa Promovido',
        email: 'caixasub@zincfestas.local',
        active: true,
      },
    });
    expect(caixaEditDeniedPromote.statusCode).toBe(403);

    // Varredura adicional nas principais rotas GET (usuarios, funcionarios, empresa, contratos, pagamentos)
    const auditRoutes = [
      '/api/v1/auth/me',
      '/api/v1/users',
      '/api/v1/employees',
      '/api/v1/roles',
      '/api/v1/company',
      '/api/v1/contracts',
      '/api/v1/payments/bootstrap',
    ];
    for (const url of auditRoutes) {
      const r = await server!.app.inject({
        method: 'GET',
        url,
        headers: {authorization: `Bearer ${ownerToken}`},
      });
      expect(r.statusCode).toBe(200);
    }

    expect(leakedFindings).toEqual([]);
  }, 20_000);

  it('revoga outras sessões ao trocar senha, preserva cpf/phone em PATCH parcial, exige senha atual no PIN e executa limpeza em lotes + poda do MemoryRateLimiter', async () => {
    const ownerToken1 = await setupOwner();

    // Atualiza telefone inicial via PATCH completo
    const initPatch = await server!.app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/profile',
      headers: {authorization: `Bearer ${ownerToken1}`},
      payload: {
        name: 'Maria Dono',
        cpf: VALID_CPF_OWNER,
        phone: '(11) 98888-7777',
      },
    });
    expect(initPatch.statusCode).toBe(200);
    expect(initPatch.json().user.cpf).toContain('529');
    expect(initPatch.json().user.phone).toBe('(11) 98888-7777');

    // PATCH parcial sem cpf nem phone NÃO deve apagá-los
    const partialPatch = await server!.app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/profile',
      headers: {authorization: `Bearer ${ownerToken1}`},
      payload: {
        name: 'Maria Dono Atualizada',
      },
    });
    expect(partialPatch.statusCode).toBe(200);
    expect(partialPatch.json().user.cpf).toContain('529');
    expect(partialPatch.json().user.phone).toBe('(11) 98888-7777');

    // PIN sem senha atual é recusado (422) e com senha errada é recusado (401)
    const pinNoPass = await server!.app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/profile',
      headers: {authorization: `Bearer ${ownerToken1}`},
      payload: {name: 'Maria Dono Atualizada', pin: '654321'},
    });
    expect(pinNoPass.statusCode).toBe(422);

    const pinWrongPass = await server!.app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/profile',
      headers: {authorization: `Bearer ${ownerToken1}`},
      payload: {name: 'Maria Dono Atualizada', pin: '654321', currentPassword: 'Errada@2026'},
    });
    expect(pinWrongPass.statusCode).toBe(401);

    const pinRightPass = await server!.app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/profile',
      headers: {authorization: `Bearer ${ownerToken1}`},
      payload: {name: 'Maria Dono Atualizada', pin: '654321', currentPassword: 'SenhaForte@2026'},
    });
    expect(pinRightPass.statusCode).toBe(200);
    expect(pinRightPass.json().user.hasPin).toBe(true);

    // Cria segunda sessão para o mesmo usuário e troca a senha usando a sessão 2
    const secondLogin = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'dono@zincfestas.local', password: 'SenhaForte@2026'},
    });
    const ownerToken2 = secondLogin.json().sessionToken as string;

    const changePassRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: {authorization: `Bearer ${ownerToken2}`},
      payload: {currentPassword: 'SenhaForte@2026', newPassword: 'NovaSenhaForte@2026'},
    });
    expect(changePassRes.statusCode).toBe(200);

    // Sessão atual (ownerToken2) continua funcionando; sessão 1 foi revogada
    const me2 = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: {authorization: `Bearer ${ownerToken2}`},
    });
    expect(me2.statusCode).toBe(200);

    const me1 = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: {authorization: `Bearer ${ownerToken1}`},
    });
    expect(me1.statusCode).toBe(401);

    // Rotina de limpeza remove apenas dados vencidos/antigos e preserva ativos/recentes + AuditLog padrão
    const ownerRow = await server!.db.prisma.user.findFirstOrThrow({where: {isOwner: true}});
    const now = new Date();
    const tenDaysAgo = new Date(now.getTime() - 10 * 86_400_000);
    const hundredDaysAgo = new Date(now.getTime() - 100 * 86_400_000);

    await server!.db.prisma.session.create({
      data: {
        userId: ownerRow.id,
        tokenHash: 'old-expired-session-hash-1',
        expiresAt: tenDaysAgo,
      },
    });
    await server!.db.prisma.passwordResetToken.create({
      data: {
        userId: ownerRow.id,
        tokenHash: 'old-reset-token-hash-1',
        expiresAt: tenDaysAgo,
      },
    });
    const validFutureReset = await server!.db.prisma.passwordResetToken.create({
      data: {
        userId: ownerRow.id,
        tokenHash: 'fresh-reset-token-hash-1',
        expiresAt: new Date(now.getTime() + 60_000),
      },
    });
    await server!.db.prisma.diagnosticError.create({
      data: {
        requestId: 'old-diag-1',
        source: 'server',
        code: 'INTERNAL_ERROR',
        message: 'Erro antigo',
        createdAt: hundredDaysAgo,
      },
    });
    const recentDiag = await server!.db.prisma.diagnosticError.create({
      data: {
        requestId: 'fresh-diag-1',
        source: 'server',
        code: 'INTERNAL_ERROR',
        message: 'Erro recente',
      },
    });
    const oldAuditRecent = await server!.db.prisma.auditLog.create({
      data: {
        action: 'TEST_RECENT_AUDIT',
        entityType: 'system',
        summary: 'Registro de auditoria de 100 dias atrás (dentro de 730d)',
        createdAt: hundredDaysAgo,
      },
    });

    const cleanupRes = await runDatabaseMaintenanceCleanup(server!.db.prisma, {now, batchSize: 2});
    expect(cleanupRes.sessionsDeleted).toBeGreaterThanOrEqual(1);
    expect(cleanupRes.resetTokensDeleted).toBeGreaterThanOrEqual(1);
    expect(cleanupRes.diagnosticErrorsDeleted).toBeGreaterThanOrEqual(1);
    expect(cleanupRes.auditLogsDeleted).toBe(0);

    expect(
      await server!.db.prisma.passwordResetToken.findUnique({where: {id: validFutureReset.id}}),
    ).not.toBeNull();
    expect(
      await server!.db.prisma.diagnosticError.findUnique({where: {id: recentDiag.id}}),
    ).not.toBeNull();
    expect(await server!.db.prisma.auditLog.findUnique({where: {id: oldAuditRecent.id}})).not.toBeNull();

    // Limiter remove entradas vencidas e respeita maxEntries
    const limiter = new MemoryRateLimiter({maxAttempts: 3, windowMs: 1000, maxEntries: 100});
    limiter.consume('ip-a', 1000);
    limiter.consume('ip-b', 1000);
    limiter.consume('ip-c', 5000);
    expect(limiter.size).toBe(3);
    const pruned = limiter.pruneExpired(2500);
    expect(pruned).toBe(2);
    expect(limiter.size).toBe(1);
  });

  it('bloqueia mail.configured=true, aplica rate limit em forgot/reset-password e não calcula Argon2 para token inválido', async () => {
    const ownerToken = await setupOwner();

    // 1. Não é possível ativar mail.configured=true sem SMTP implementado
    const enableMailRes = await server!.app.inject({
      method: 'PUT',
      url: '/api/v1/settings',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {entries: [{key: 'mail.configured', value: 'true'}]},
    });
    expect(enableMailRes.statusCode).toBe(422);

    // 2. reset-password com token inválido não chama hashSecret (Argon2)
    const hashSpy = vi.spyOn(securityCrypto, 'hashSecret');
    const badResetRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/reset-password',
      remoteAddress: '10.10.0.1',
      payload: {token: 'TOKEN-INEXISTENTE-1234', newPassword: 'NovaSenhaForte@2026'},
    });
    expect(badResetRes.statusCode).toBe(401);
    expect(hashSpy).not.toHaveBeenCalled();
    hashSpy.mockRestore();

    // 3. Rate limit em forgot-password (por e-mail e por IP -> 429) e reset-password (429)
    let forgot429 = false;
    for (let i = 0; i < 8; i++) {
      const r = await server!.app.inject({
        method: 'POST',
        url: '/api/v1/auth/forgot-password',
        remoteAddress: `10.11.0.${i + 1}`,
        payload: {email: 'alguem@zincfestas.local'},
      });
      if (r.statusCode === 429) {
        forgot429 = true;
        break;
      }
    }
    expect(forgot429).toBe(true);

    let reset429 = false;
    for (let i = 0; i < 20; i++) {
      const r = await server!.app.inject({
        method: 'POST',
        url: '/api/v1/auth/reset-password',
        remoteAddress: '10.12.0.50',
        payload: {token: 'INVALIDO-999', newPassword: 'NovaSenhaForte@2026'},
      });
      if (r.statusCode === 429) {
        reset429 = true;
        break;
      }
    }
    expect(reset429).toBe(true);
  });

  it('invalida código de assinatura pública após 5 erros, garante exclusão mútua em assinatura paralela e mascara token em logs', async () => {
    const ownerToken = await setupOwner();

    // Cria cliente e contrato
    const custRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        personType: 'PF',
        name: 'Cliente Assinatura Segura',
        cpfCnpj: VALID_CPF_USER,
        phones: [{phone: '11988881111', isPrimary: true, isWhatsapp: true}],
      },
    });
    expect(custRes.statusCode).toBe(201);
    const customerId = custRes.json().customer.id as string;

    const ctrRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/contracts',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        contractType: 'CUSTOM_SALE',
        customerId,
        pickupDate: '2099-10-10',
        returnDate: '2099-10-11',
        paymentMethod: 'PIX',
        installmentCount: 1,
        items: [
          {
            itemType: 'CUSTOM',
            code: 'CUST-1',
            name: 'Painel Personalizado',
            quantity: 1,
            unitPriceCents: 25000,
          },
        ],
      },
    });
    expect(ctrRes.statusCode).toBe(201);
    const contractId = ctrRes.json().contract.id as string;

    // Gera primeiro link e código de 8 caracteres sem ambiguidades
    const sendRes1 = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/${contractId}/send-for-signature`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {channel: 'WHATSAPP', expiresInDays: 5},
    });
    expect(sendRes1.statusCode).toBe(200);
    const {signToken: token1, confirmationCode: code1} = sendRes1.json() as {
      signToken: string;
      confirmationCode: string;
    };
    expect(code1).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);

    // 4 códigos errados -> 403; 5º código errado -> 409 (código invalidado)
    for (let i = 1; i <= 5; i++) {
      const res = await server!.app.inject({
        method: 'POST',
        url: `/api/v1/public/contracts/${token1}/sign`,
        remoteAddress: `10.20.0.${i}`,
        payload: {
          confirmationCode: 'ERRADO99',
          signerName: 'Cliente Teste',
          acceptTerms: true,
        },
      });
      expect(res.statusCode).toBe(i < 5 ? 403 : 409);
    }

    // Mesmo o código correto agora é recusado até gerar novo envio
    const rightAfter5Fails = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/public/contracts/${token1}/sign`,
      remoteAddress: '10.20.0.99',
      payload: {
        confirmationCode: code1,
        signerName: 'Cliente Teste',
        acceptTerms: true,
      },
    });
    expect(rightAfter5Fails.statusCode).toBe(409);

    // Loja gera novo link e código (zera contador) e envia 2 assinaturas em paralelo
    const sendRes2 = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/${contractId}/send-for-signature`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {channel: 'WHATSAPP', expiresInDays: 5},
    });
    expect(sendRes2.statusCode).toBe(200);
    const {signToken: token2, confirmationCode: code2} = sendRes2.json() as {
      signToken: string;
      confirmationCode: string;
    };

    const parallelResults = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/public/contracts/${token2}/sign`,
        remoteAddress: '10.21.0.1',
        payload: {confirmationCode: code2, signerName: 'Cliente Paralelo', acceptTerms: true},
      }),
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/public/contracts/${token2}/sign`,
        remoteAddress: '10.21.0.2',
        payload: {confirmationCode: code2, signerName: 'Cliente Paralelo', acceptTerms: true},
      }),
    ]);

    const statuses = parallelResults.map((r) => r.statusCode).sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    // Apenas UM FinanceEntry criado para o contrato
    const finalContract = await server!.db.prisma.contract.findUniqueOrThrow({
      where: {id: contractId},
    });
    expect(finalContract.status).toBe('ACTIVE');
    const signedVersions = await server!.db.prisma.contractVersion.count({
      where: {contractId, changeType: 'SIGNED'},
    });
    expect(signedVersions).toBe(1);
    const finEntriesCount = await server!.db.prisma.financeEntry.count({
      where: {originRefId: contractId},
    });
    expect(finEntriesCount).toBe(1);

    // Verifica que os logs em disco e sanitizeDiagnosticText não gravam tokens de URL
    const logPath = path.join(tmpDir, 'logs', 'zinc-server.log');
    if (fs.existsSync(logPath)) {
      const logContent = fs.readFileSync(logPath, 'utf8');
      expect(logContent).not.toContain(token1);
      expect(logContent).not.toContain(token2);
    }
    const sanitizedReportText = sanitizeDiagnosticText(
      `GET /api/v1/public/contracts/${token2}/sign hash #/assinar-contrato/${token2} confirmationCode=${code2}`,
    );
    expect(sanitizedReportText).not.toContain(token2);
    expect(sanitizedReportText).not.toContain(code2);
  }, 20_000);

  it('PDV: impede venda concorrente do último item, valida linhas repetidas e componentes de kit, garante idempotência e consistência de StockMovement', async () => {
    const ownerToken = await setupOwner();
    const prisma = server!.db.prisma;

    // 1. Criar conta financeira e abrir caixa
    const accRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/accounts',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {name: 'Caixa Principal PDV', accountType: 'POS_DRAWER', initialBalanceCents: 10_000},
    });
    expect(accRes.statusCode).toBe(201);
    const accountId = accRes.json().account.id as string;

    const openPosRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sessions/open',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {accountId, openingFloatCents: 10_000, registerName: 'Caixa 01'},
    });
    expect(openPosRes.statusCode).toBe(201);
    const sessionId = openPosRes.json().session.id as string;

    // 2. Criar produto com estoque inicial 1, produto com estoque 3 e kit que exige 2 unidades do produto de estoque 3
    const prodSingle = await prisma.product.create({
      data: {
        sku: 'PRD-LAST-01',
        name: 'Vela Numeral Dourada',
        unit: 'UN',
        costCents: 500,
        salePriceCents: 2000,
        currentStockQty: 1,
        active: true,
      },
    });
    await prisma.stockMovement.create({
      data: {
        itemScope: 'PRODUCT',
        productId: prodSingle.id,
        movementType: 'OPENING_BALANCE',
        quantityDelta: 1,
        balanceAfter: 1,
        unitCostCents: 500,
        reason: 'Saldo inicial teste',
        originType: 'MANUAL',
      },
    });

    const prodMulti = await prisma.product.create({
      data: {
        sku: 'PRD-MULTI-02',
        name: 'Balão Metalizado',
        unit: 'UN',
        costCents: 400,
        salePriceCents: 1500,
        currentStockQty: 3,
        active: true,
        variants: {
          create: {
            sku: 'PRD-MULTI-02-AZ',
            color: 'Azul',
            size: 'M',
            stockQty: 2,
            active: true,
          },
        },
      },
      include: {variants: true},
    });
    await prisma.stockMovement.create({
      data: {
        itemScope: 'PRODUCT',
        productId: prodMulti.id,
        movementType: 'OPENING_BALANCE',
        quantityDelta: 3,
        balanceAfter: 3,
        unitCostCents: 400,
        reason: 'Saldo inicial teste multi',
        originType: 'MANUAL',
      },
    });

    const kitSale = await prisma.kit.create({
      data: {
        code: 'KIT-PDV-01',
        name: 'Kit Balões Festa (4un)',
        kitMode: 'SALE',
        promoPriceCents: 5000,
        regularTotalCents: 6000,
        active: true,
        items: {
          create: [
            {
              componentType: 'PRODUCT',
              productId: prodMulti.id,
              quantity: 4, // exige 4 unidades, mas prodMulti só tem 3!
              unitPriceCents: 1500,
              sortOrder: 0,
            },
          ],
        },
      },
    });

    // 3. Mesmo produto em duas linhas somando > estoque deve retornar 409
    const dupLineRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        sessionId,
        items: [
          {itemType: 'PRODUCT', productId: prodMulti.id, productVariantId: prodMulti.variants[0]!.id, quantity: 2},
          {itemType: 'PRODUCT', productId: prodMulti.id, productVariantId: prodMulti.variants[0]!.id, quantity: 1},
        ],
        tenders: [{paymentMethod: 'DINHEIRO', amountCents: 4500}],
      },
    });
    expect(dupLineRes.statusCode).toBe(409);

    // 4. Venda de kit com componente sem estoque deve retornar 409 e não baixar estoque
    const kitOosRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        sessionId,
        items: [{itemType: 'KIT', kitId: kitSale.id, quantity: 1}],
        tenders: [{paymentMethod: 'DINHEIRO', amountCents: 5000}],
      },
    });
    expect(kitOosRes.statusCode).toBe(409);

    // 5. Duas vendas simultâneas do último item (prodSingle = 1): apenas 1 conclui (201), a outra falha (409)
    const concurrentResults = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: '/api/v1/pos/sales',
        headers: {authorization: `Bearer ${ownerToken}`},
        payload: {
          clientRequestId: 'req-concurrent-1',
          sessionId,
          items: [{itemType: 'PRODUCT', productId: prodSingle.id, quantity: 1}],
          tenders: [{paymentMethod: 'DINHEIRO', amountCents: 2000}],
        },
      }),
      server!.app.inject({
        method: 'POST',
        url: '/api/v1/pos/sales',
        headers: {authorization: `Bearer ${ownerToken}`},
        payload: {
          clientRequestId: 'req-concurrent-2',
          sessionId,
          items: [{itemType: 'PRODUCT', productId: prodSingle.id, quantity: 1}],
          tenders: [{paymentMethod: 'DINHEIRO', amountCents: 2000}],
        },
      }),
    ]);
    const concStatuses = concurrentResults.map((r) => r.statusCode).sort((a, b) => a - b);
    expect(concStatuses).toEqual([201, 409]);

    const afterConcProd = await prisma.product.findUniqueOrThrow({where: {id: prodSingle.id}});
    expect(afterConcProd.currentStockQty).toBe(0);

    // 6. Reenvio idempotente com o mesmo clientRequestId devolve a mesma venda e não altera estoque nem saldo
    const idemKey = 'req-idem-venda-multi-001';
    const firstIdem = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        clientRequestId: idemKey,
        sessionId,
        items: [{itemType: 'PRODUCT', productId: prodMulti.id, productVariantId: prodMulti.variants[0]!.id, quantity: 2}],
        tenders: [{paymentMethod: 'PIX', amountCents: 3000}],
      },
    });
    expect(firstIdem.statusCode).toBe(201);
    const firstSaleId = firstIdem.json().sale.id as string;
    const accAfterFirst = await prisma.financeAccount.findUniqueOrThrow({where: {id: accountId}});

    const replayIdem = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        clientRequestId: idemKey,
        sessionId,
        items: [{itemType: 'PRODUCT', productId: prodMulti.id, productVariantId: prodMulti.variants[0]!.id, quantity: 2}],
        tenders: [{paymentMethod: 'PIX', amountCents: 3000}],
      },
    });
    expect(replayIdem.statusCode).toBe(200);
    expect(replayIdem.json().sale.id).toBe(firstSaleId);
    expect(replayIdem.json().idempotentReplay).toBe(true);

    const accAfterReplay = await prisma.financeAccount.findUniqueOrThrow({where: {id: accountId}});
    expect(accAfterReplay.balanceCents).toBe(accAfterFirst.balanceCents);

    // Devolução parcial de 1 unidade e verificação de reconciliação StockMovement
    const returnRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/pos/sales/${firstSaleId}/return`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        sessionId,
        refundMode: 'CASH_REFUND',
        reason: 'Cliente trocou 1 unidade',
        items: [{saleItemId: firstIdem.json().sale.items[0].id as string, quantity: 1}],
      },
    });
    expect(returnRes.statusCode).toBe(201);

    // Soma dos quantityDelta em StockMovement bate exatamente com currentStockQty de cada produto
    for (const prodId of [prodSingle.id, prodMulti.id]) {
      const prodRow = await prisma.product.findUniqueOrThrow({where: {id: prodId}});
      const movs = await prisma.stockMovement.findMany({
        where: {productId: prodId},
        orderBy: {createdAt: 'asc'},
      });
      const sumDelta = movs.reduce((acc, m) => acc + m.quantityDelta, 0);
      expect(sumDelta).toBe(prodRow.currentStockQty);
    }
  }, 20_000);

  it('preserva .zinc-secrets.key inválido sem sobrescrever, cacheia chave em memória e distingue decrypt sem valor vs falha', () => {
    securityCrypto.clearLocalEncryptionKeyCacheForTests();
    const isolatedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-key-test-'));
    try {
      const keyFile = path.join(isolatedDir, '.zinc-secrets.key');
      fs.writeFileSync(keyFile, 'CHAVE-CORROMPIDA-NAO-HEX', 'utf8');

      expect(() => securityCrypto.resolveLocalEncryptionKey(isolatedDir)).toThrow(
        /Arquivo de chave local inválido/,
      );
      expect(fs.readFileSync(keyFile, 'utf8')).toBe('CHAVE-CORROMPIDA-NAO-HEX');

      // Diretório limpo gera arquivo válido com flag wx e mantém em cache após removido em disco
      const cleanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-key-clean-'));
      try {
        const cipher = securityCrypto.encryptIntegrationSecret('segredo-maquininha-123', cleanDir);
        const cleanKeyPath = path.join(cleanDir, '.zinc-secrets.key');
        expect(fs.readFileSync(cleanKeyPath, 'utf8')).toMatch(/^[0-9a-f]{64}$/i);

        // Chave está em memória; descriptografia funciona e retorna exatamente o valor
        expect(securityCrypto.decryptIntegrationSecret(cipher, cleanDir)).toBe(
          'segredo-maquininha-123',
        );
        // Sem valor armazenado -> null sem erro
        expect(securityCrypto.decryptIntegrationSecret(null, cleanDir)).toBeNull();
        expect(securityCrypto.decryptIntegrationSecret('', cleanDir)).toBeNull();
        // Falha ao descriptografar -> registra erro e lança exceção em vez de null silencioso
        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        expect(() =>
          securityCrypto.decryptIntegrationSecret('v1:AAAA:BBBB:CCCC', cleanDir),
        ).toThrow(/Falha ao descriptografar/);
        expect(errSpy).toHaveBeenCalled();
        errSpy.mockRestore();
      } finally {
        fs.rmSync(cleanDir, {recursive: true, force: true});
      }
    } finally {
      fs.rmSync(isolatedDir, {recursive: true, force: true});
      securityCrypto.clearLocalEncryptionKeyCacheForTests();
    }
  });

  it('sanitizeAuditData protege accessToken, apiKey, resetCode, clientSecret e preserva name, code de produto e mapping', () => {
    const sanitized = sanitizeAuditData({
      name: 'Arco Romano Dourado',
      code: 'PRD-001',
      productCode: 'PRD-001',
      mapping: {column: 'sku', target: 'code'},
      accessToken: 'tok-abc-123',
      apiKey: 'sk-live-999',
      resetCode: 'ZINC-AB12-CD34',
      clientSecret: 'sec-001',
      confirmationCode: 'XYZ98765',
      cardNumber: '4532111122229876',
      'x-api-key': 'header-secret',
      user_pin: '123456',
      nested: {
        secret_key: 's3cr3t',
        shipping: 'entrega',
      },
    }) as Record<string, unknown>;

    expect(sanitized.name).toBe('Arco Romano Dourado');
    expect(sanitized.code).toBe('PRD-001');
    expect(sanitized.productCode).toBe('PRD-001');
    expect(sanitized.mapping).toEqual({column: 'sku', target: 'code'});
    expect(sanitized.accessToken).toBe('[PROTEGIDO]');
    expect(sanitized.apiKey).toBe('[PROTEGIDO]');
    expect(sanitized.resetCode).toBe('[PROTEGIDO]');
    expect(sanitized.clientSecret).toBe('[PROTEGIDO]');
    expect(sanitized.confirmationCode).toBe('[PROTEGIDO]');
    expect(sanitized.cardNumber).toBe('[PROTEGIDO]');
    expect(sanitized['x-api-key']).toBe('[PROTEGIDO]');
    expect(sanitized.user_pin).toBe('[PROTEGIDO]');
    expect(sanitized.nested).toEqual({
      secret_key: '[PROTEGIDO]',
      shipping: 'entrega',
    });
  });
});


