import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {createZincServer, type ZincServerInstance} from '../app.js';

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
      pin: '1234',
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

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-sec-test-'));
    server = await createZincServer({dataDir: tmpDir, port: 0, logger: false});
  });

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    fs.rmSync(tmpDir, {recursive: true, force: true});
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

  it('aplica bloqueio após tentativas incorretas de troca rápida por PIN no PDV', async () => {
    const ownerToken = await setupOwner();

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
        name: 'Operador Caixa',
        email: 'caixa@zincfestas.local',
        password: 'CaixaSenha@2026',
        mustChangePassword: false,
      },
    });

    const caixaLogin = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'caixa@zincfestas.local', password: 'CaixaSenha@2026'},
    });
    const caixaToken = caixaLogin.json().sessionToken as string;

    for (let i = 0; i < 4; i++) {
      const failPin = await server!.app.inject({
        method: 'POST',
        url: '/api/v1/auth/pin-switch',
        headers: {authorization: `Bearer ${caixaToken}`},
        payload: {email: 'dono@zincfestas.local', pin: '0000'},
      });
      expect(failPin.statusCode).toBe(401);
    }

    const fifthFail = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/pin-switch',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {email: 'dono@zincfestas.local', pin: '0000'},
    });
    expect(fifthFail.statusCode).toBe(423);

    // Dono fica bloqueado inclusive usando o PIN correto durante o período de bloqueio
    const lockedAttempt = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/pin-switch',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {email: 'dono@zincfestas.local', pin: '1234'},
    });
    expect(lockedAttempt.statusCode).toBe(423);
  });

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
});
