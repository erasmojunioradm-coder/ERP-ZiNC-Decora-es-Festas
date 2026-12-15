import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {calculateMod11Digit, verifyPixBrCodeCrc} from '@zinc/shared';
import {createZincServer, type ZincServerInstance} from '../app.js';

describe('@zinc/server - ETAPA 13 (Pix BR Code, Maquininhas SumUp, Conciliação MDR e Fiscal NFC-e/NF-e/NFS-e)', () => {
  let tmpDir: string;
  let server: ZincServerInstance | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-etapa13-test-'));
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
          stateRegistration: '123456789',
          taxRegime: 'SIMPLES_NACIONAL',
          zipCode: '01310-100',
          street: 'Av Paulista',
          number: '100',
          neighborhood: 'Bela Vista',
          city: 'São Paulo',
          state: 'SP',
          phone: '11999990000',
          email: 'contato@zincfestas.local',
          pixKeyType: 'CNPJ',
          pixKey: '11222333000181',
          pixReceiverName: 'ZINC DECORACOES',
          pixCity: 'SAO PAULO',
          legalRepName: 'Dono ZiNC',
          legalRepCpf: '52998224725',
          legalRepRole: 'Sócio Administrador',
        },
      },
    });
    expect(setupRes.statusCode).toBe(201);
    const json = setupRes.json();
    return {
      token: json.sessionToken as string,
      userId: json.user.id as string,
    };
  }

  async function createRoleUserToken(
    ownerToken: string,
    roleCode: string,
    email: string,
    name: string,
  ) {
    const rolesRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    const roles = rolesRes.json().roles as Array<{id: string; code: string}>;
    const role = roles.find((r) => r.code === roleCode);
    expect(role).toBeDefined();

    const createRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name,
        email,
        password: 'SenhaForte!123',
        roleId: role!.id,
        mustChangePassword: false,
      },
    });
    expect(createRes.statusCode).toBe(201);

    const loginRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email, password: 'SenhaForte!123'},
    });
    expect(loginRes.statusCode).toBe(200);
    return loginRes.json().sessionToken as string;
  }

  it('protege o hub de pagamentos/fiscal por permissão payments:manage', async () => {
    const owner = await setupOwner();
    const caixaToken = await createRoleUserToken(
      owner.token,
      'CAIXA',
      'caixa@zincfestas.local',
      'Operador Caixa',
    );

    const denied = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/payments/bootstrap',
      headers: {authorization: `Bearer ${atendenteTokenSafe(caixaToken)}`},
    });
    expect(denied.statusCode).toBe(403);

    const allowed = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/payments/bootstrap',
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json().company.pixKey).toBe('11222333000181');
  });

  it('cadastra maquininha SumUp com API Key criptografada, gera/confirma Pix offline, integra venda PDV, concilia MDR (Cat. 2.08) e emite NFC-e + DANFE PDF', async () => {
    const owner = await setupOwner();

    // 1. Conta financeira principal
    const accRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/accounts',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        name: 'Conta Banco + Maquininha',
        accountType: 'BANK',
        isDefault: true,
      },
    });
    expect(accRes.statusCode).toBe(201);
    const accountId = accRes.json().account.id as string;

    // 2. Cadastrar maquininha SumUp com chave API criptografada (AES-256-GCM)
    const termRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/payments/terminals',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        name: 'SumUp Solo Balcão',
        provider: 'SUMUP',
        destinationAccountId: accountId,
        debitFeeBps: 190,
        credit1xFeeBps: 460,
        creditInstallmentFeesBps: {'3': 735},
        settlementDaysDebit: 1,
        settlementDaysCredit: 1,
        passFeeToCustomer: false,
        isDefault: true,
        apiKey: 'sup_sk_live_secreta_9876',
      },
    });
    expect(termRes.statusCode).toBe(201);
    const terminal = termRes.json().terminal;
    expect(terminal.hasApiKey).toBe(true);
    expect(terminal.apiKeyLast4).toBe('9876');
    expect(terminal.apiKeyEncrypted).toBeUndefined();
    expect(JSON.stringify(termRes.json())).not.toContain('sup_sk_live_secreta_9876');

    // Simulador de taxas
    const simRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/payments/simulate-fee',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        terminalId: terminal.id,
        grossAmountCents: 20000,
        cardKind: 'CREDIT',
        installments: 3,
      },
    });
    expect(simRes.statusCode).toBe(200);
    expect(simRes.json().simulation.appliedFeeBps).toBe(735);
    expect(simRes.json().simulation.totalFeeCents).toBe(1470);
    expect(simRes.json().matrix).toHaveLength(13);

    // 3. Cobrança Pix BR Code offline -> PDF -> Confirmação no Financeiro
    const pixRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/payments/pix-charges',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        amountCents: 15000,
        description: 'Sinal Decoração Tema Jardim',
        accountId,
      },
    });
    expect(pixRes.statusCode).toBe(201);
    const pixCharge = pixRes.json().charge;
    expect(verifyPixBrCodeCrc(pixCharge.brCodePayload)).toBe(true);

    const pixPdfRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/payments/pix-charges/${pixCharge.id}/receipt.pdf`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(pixPdfRes.statusCode).toBe(200);
    expect(pixPdfRes.headers['content-type']).toContain('application/pdf');
    expect(pixPdfRes.rawPayload.subarray(0, 8).toString('utf8')).toBe('%PDF-1.4');

    const confirmRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/payments/pix-charges/${pixCharge.id}/confirm`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        accountId,
        registerInFinance: true,
      },
    });
    expect(confirmRes.statusCode).toBe(200);
    expect(confirmRes.json().charge.status).toBe('PAID');

    // 4. Abrir caixa PDV e realizar venda mista (Cartão Crédito 3x na SumUp + Pix)
    const openPosRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sessions/open',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        accountId,
        registerName: 'Caixa 01',
        openingFloatCents: 0,
      },
    });
    expect(openPosRes.statusCode).toBe(201);
    const sessionId = openPosRes.json().session.id as string;

    const saleRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        sessionId,
        customerName: 'Carla Eventos',
        customerDocument: '52998224725',
        items: [
          {
            itemType: 'CUSTOM_VALUE',
            customName: 'Kit Balões Metalizados Festa',
            customUnitPriceCents: 30000,
            quantity: 1,
          },
        ],
        tenders: [
          {
            paymentMethod: 'CARTAO_CREDITO',
            amountCents: 20000,
            installments: 3,
            terminalId: terminal.id,
            cardBrand: 'VISA',
            authorizationCode: 'NSU884411',
          },
          {
            paymentMethod: 'PIX',
            amountCents: 10000,
          },
        ],
      },
    });
    expect(saleRes.statusCode).toBe(201);
    const sale = saleRes.json().sale;

    // Verificar bootstrap listando CardTransactionFeeLog e PixCharge automática da venda
    const bootRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/payments/bootstrap',
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(bootRes.statusCode).toBe(200);
    const boot = bootRes.json();
    expect(boot.cardFeeLogs).toHaveLength(1);
    expect(boot.cardFeeLogs[0].feeCents).toBe(1470);
    expect(boot.cardFeeLogs[0].netAmountCents).toBe(18530);
    expect(boot.cardFeeLogs[0].reconciliationStatus).toBe('PENDING');
    expect(boot.pixCharges.some((p: {posSaleId: string | null; status: string}) => p.posSaleId === sale.id && p.status === 'PAID')).toBe(true);

    // 5. Conciliar transação de cartão lançando despesa de taxas na Categoria 2.08
    const recRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/payments/card-transactions/reconcile',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        ids: [boot.cardFeeLogs[0].id],
        launchFeeExpenseInFinance: true,
        accountId,
      },
    });
    expect(recRes.statusCode).toBe(200);
    expect(recRes.json().reconciledCount).toBe(1);
    expect(recRes.json().totalFeeCents).toBe(1470);
    expect(recRes.json().expenseEntryCode).toMatch(/^FIN-/);

    // 6. Configurar Fiscal (CSC criptografado) e Emitir NFC-e a partir da venda PDV + DANFE PDF + Cancelar
    const cfgRes = await server!.app.inject({
      method: 'PUT',
      url: '/api/v1/fiscal/config',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        environment: 'HOMOLOGATION',
        defaultModel: 'NFCE',
        nfceSeries: 2,
        nfceNextNumber: 15,
        nfeSeries: 1,
        nfeNextNumber: 1,
        nfseSeries: 1,
        nfseNextNumber: 1,
        cscId: '000001',
        cscToken: 'SEGREDO-CSC-SEFAZ-2026',
        certificateStatus: 'NOT_CONFIGURED',
        defaultCfopSale: '5102',
        defaultNcm: '95059000',
        defaultCsosn: '102',
        defaultServiceCode: '14.01',
        natureOfOperation: 'VENDA DE MERCADORIA',
        autoOfferOnPos: true,
      },
    });
    expect(cfgRes.statusCode).toBe(200);
    expect(cfgRes.json().fiscalConfig.hasCscToken).toBe(true);
    expect(cfgRes.json().fiscalConfig.cscTokenLast4).toBe('2026');
    expect(JSON.stringify(cfgRes.json())).not.toContain('SEGREDO-CSC-SEFAZ-2026');

    const docRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/fiscal/documents',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        posSaleId: sale.id,
        model: 'NFCE',
      },
    });
    expect(docRes.statusCode).toBe(201);
    const fiscalDoc = docRes.json().document;
    expect(fiscalDoc.series).toBe(2);
    expect(fiscalDoc.documentNumber).toBe(15);
    expect(fiscalDoc.accessKey).toMatch(/^\d{44}$/);
    expect(fiscalDoc.accessKey.slice(43)).toBe(calculateMod11Digit(fiscalDoc.accessKey.slice(0, 43)));
    expect(fiscalDoc.xmlContent).toContain('Kit Balões Metalizados Festa');

    const danfeRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/fiscal/documents/${fiscalDoc.id}/danfe.pdf`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(danfeRes.statusCode).toBe(200);
    expect(danfeRes.headers['content-type']).toContain('application/pdf');
    expect(danfeRes.rawPayload.subarray(0, 8).toString('utf8')).toBe('%PDF-1.4');

    const cancelDocRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/fiscal/documents/${fiscalDoc.id}/cancel`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {reason: 'Cancelamento para teste de homologação'},
    });
    expect(cancelDocRes.statusCode).toBe(200);
    expect(cancelDocRes.json().document.status).toBe('CANCELLED');
  });
});

function atendenteTokenSafe(token: string) {
  return token;
}
