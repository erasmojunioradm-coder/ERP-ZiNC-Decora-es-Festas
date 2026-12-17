import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {zipSync} from 'fflate';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {parseNfeXml, parseXlsxBytes, SYSTEM_CONSTANTS} from '@zinc/shared';
import {createZincServer, type ZincServerInstance} from '../app.js';

describe('@zinc/server - Endurecimento REVISAO-INTERNA (Concorrência, RBAC e Validação de Entradas)', () => {
  let tmpDir: string;
  let server: ZincServerInstance | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-hardening-test-'));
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
    expect(res.statusCode).toBe(201);
    const json = res.json();
    return {
      token: json.sessionToken as string,
      userId: json.user.id as string,
    };
  }

  async function createCustomUserToken(
    ownerToken: string,
    code: string,
    name: string,
    email: string,
    permissions: string[],
  ) {
    const roleRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: `Perfil ${code}`,
        description: `Perfil de teste ${code}`,
        permissionKeys: permissions,
      },
    });
    expect(roleRes.statusCode).toBe(201);
    const roleId = roleRes.json().role.id as string;

    const userRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name,
        email,
        password: 'SenhaForte!123',
        roleId,
        mustChangePassword: false,
      },
    });
    expect(userRes.statusCode).toBe(201);

    const loginRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email, password: 'SenhaForte!123'},
    });
    expect(loginRes.statusCode).toBe(200);
    return loginRes.json().sessionToken as string;
  }

  async function seedBase(ownerToken: string) {
    const accRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/accounts',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: 'Conta Principal Teste',
        accountType: 'POS_DRAWER',
        openingBalanceCents: 100000,
        isDefault: true,
      },
    });
    expect(accRes.statusCode).toBe(201);
    const accountId = accRes.json().account.id as string;

    const custRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        personType: 'PF',
        name: 'Cliente Concorrência Teste',
        document: '52998224725',
        creditBalanceCents: 10000,
        phones: [{phone: '11988887777', isWhatsapp: true, isPrimary: true}],
      },
    });
    expect(custRes.statusCode).toBe(201);
    const customerId = custRes.json().customer.id as string;

    const modelRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/rentals',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: 'Arco Romano Teste Único',
        dailyPriceCents: 15000,
        weekendPriceCents: 22000,
        weekPriceCents: 50000,
        replacementValueCents: 80000,
        depositCents: 10000,
        lateFeeDailyCents: 5000,
        prepTurnoverHours: 12,
        initialUnitsCount: 1,
      },
    });
    expect(modelRes.statusCode).toBe(201);
    const rentalModelId = modelRes.json().rentalModel.id as string;

    const prodRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        sku: 'BAL-CONC-01',
        name: 'Balão Teste Estoque',
        unit: 'UNIDADE',
        costCents: 500,
        salePriceCents: 1500,
        currentStockQty: 5,
        minStockQty: 1,
      },
    });
    expect(prodRes.statusCode).toBe(201);
    const productId = prodRes.json().product.id as string;

    return {accountId, customerId, rentalModelId, productId};
  }

  it('garante atomicidade contra concorrência (Pix, Conciliação MDR, NFC-e, Orçamento->Locação, Peça Única, Inventário, Parcelas, Encomenda, Caixa PDV e Produto PUT)', async () => {
    const owner = await setupOwner();
    const base = await seedBase(owner.token);

    // 1. ALT-01: Confirmação concorrente de cobrança Pix
    const pixRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/payments/pix-charges',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        amountCents: 25000,
        description: 'Pix Teste Concorrência',
        accountId: base.accountId,
      },
    });
    expect(pixRes.statusCode).toBe(201);
    const pixId = pixRes.json().charge.id as string;

    const [pixC1, pixC2] = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/payments/pix-charges/${pixId}/confirm`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {accountId: base.accountId, registerInFinance: true},
      }),
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/payments/pix-charges/${pixId}/confirm`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {accountId: base.accountId, registerInFinance: true},
      }),
    ]);
    expect([pixC1.statusCode, pixC2.statusCode].sort()).toEqual([200, 409]);

    const accAfterPix = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/finance/accounts',
      headers: {authorization: `Bearer ${owner.token}`},
    });
    const mainAccPix = accAfterPix
      .json()
      .accounts.find((a: {id: string; balanceCents: number}) => a.id === base.accountId);
    expect(mainAccPix.balanceCents).toBe(25000);

    // 2. ALT-12 & ALT-02 & ALT-03: Abertura concorrente de caixa PDV + duas vendas + conciliação MDR concorrente + emissão fiscal sequencial
    const [open1, open2] = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: '/api/v1/pos/sessions/open',
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {accountId: base.accountId, registerName: 'Caixa A', openingFloatCents: 0},
      }),
      server!.app.inject({
        method: 'POST',
        url: '/api/v1/pos/sessions/open',
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {accountId: base.accountId, registerName: 'Caixa B', openingFloatCents: 0},
      }),
    ]);
    expect([open1.statusCode, open2.statusCode].sort()).toEqual([201, 409]);
    const sessionId = (open1.statusCode === 201 ? open1 : open2).json().session.id as string;

    const termRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/payments/terminals',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        name: 'Maquininha Teste',
        provider: 'SUMUP',
        destinationAccountId: base.accountId,
        debitFeeBps: 190,
        credit1xFeeBps: 460,
        isDefault: true,
      },
    });
    expect(termRes.statusCode).toBe(201);
    const terminalId = termRes.json().terminal.id as string;

    const saleA = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        sessionId,
        customerName: 'Consumidor A',
        items: [{itemType: 'CUSTOM_VALUE', customName: 'Arranjo A', customUnitPriceCents: 10000, quantity: 1}],
        tenders: [{paymentMethod: 'CARTAO_DEBITO', amountCents: 10000, terminalId}],
      },
    });
    const saleB = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        sessionId,
        customerName: 'Consumidor B',
        items: [{itemType: 'CUSTOM_VALUE', customName: 'Arranjo B', customUnitPriceCents: 10000, quantity: 1}],
        tenders: [{paymentMethod: 'PIX', amountCents: 10000}],
      },
    });
    expect(saleA.statusCode).toBe(201);
    expect(saleB.statusCode).toBe(201);

    const payBoot = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/payments/bootstrap',
      headers: {authorization: `Bearer ${owner.token}`},
    });
    const cardFeeLogId = payBoot.json().cardFeeLogs[0].id as string;

    const [rec1, rec2] = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: '/api/v1/payments/card-transactions/reconcile',
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {ids: [cardFeeLogId], launchFeeExpenseInFinance: true, accountId: base.accountId},
      }),
      server!.app.inject({
        method: 'POST',
        url: '/api/v1/payments/card-transactions/reconcile',
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {ids: [cardFeeLogId], launchFeeExpenseInFinance: true, accountId: base.accountId},
      }),
    ]);
    expect([rec1.statusCode, rec2.statusCode].sort()).toEqual([200, 409]);

    const [nf1, nf2] = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: '/api/v1/fiscal/documents',
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {posSaleId: saleA.json().sale.id, model: 'NFCE'},
      }),
      server!.app.inject({
        method: 'POST',
        url: '/api/v1/fiscal/documents',
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {posSaleId: saleB.json().sale.id, model: 'NFCE'},
      }),
    ]);
    expect(nf1.statusCode).toBe(201);
    expect(nf2.statusCode).toBe(201);
    const num1 = nf1.json().document.documentNumber as number;
    const num2 = nf2.json().document.documentNumber as number;
    expect(new Set([num1, num2]).size).toBe(2);

    // 3. ALT-06: Duas locações concorrentes tentando reservar a única unidade disponível no mesmo período
    const [rent1, rent2] = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: '/api/v1/rentals',
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {
          customerId: base.customerId,
          pickupDate: '2026-11-10',
          pickupTime: '09:00',
          returnDate: '2026-11-12',
          returnTime: '18:00',
          confirmWithoutSignal: true,
          items: [{itemType: 'RENTAL_MODEL', rentalModelId: base.rentalModelId, quantity: 1}],
        },
      }),
      server!.app.inject({
        method: 'POST',
        url: '/api/v1/rentals',
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {
          customerId: base.customerId,
          pickupDate: '2026-11-10',
          pickupTime: '09:00',
          returnDate: '2026-11-12',
          returnTime: '18:00',
          confirmWithoutSignal: true,
          items: [{itemType: 'RENTAL_MODEL', rentalModelId: base.rentalModelId, quantity: 1}],
        },
      }),
    ]);
    expect([rent1.statusCode, rent2.statusCode].sort()).toEqual([201, 409]);

    // 4. ALT-05: Conversão concorrente de orçamento em locação
    const quoteRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        kind: 'RENTAL',
        customerId: base.customerId,
        customerName: 'Cliente Concorrência Teste',
        pickupDate: '2026-12-01',
        pickupTime: '09:00',
        returnDate: '2026-12-03',
        returnTime: '18:00',
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: base.rentalModelId, quantity: 1}],
      },
    });
    expect(quoteRes.statusCode).toBe(201);
    const quoteId = quoteRes.json().quote.id as string;

    const [conv1, conv2] = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/quotes/${quoteId}/convert-to-rental`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {confirmWithoutSignal: true, accountId: base.accountId},
      }),
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/quotes/${quoteId}/convert-to-rental`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {confirmWithoutSignal: true, accountId: base.accountId},
      }),
    ]);
    expect([conv1.statusCode, conv2.statusCode].sort()).toEqual([201, 409]);

    // 5. MED-01: PUT /catalog/products/:id preserva currentStockQty e rejeita SKU duplicado antes de apagar variações
    const putProdRes = await server!.app.inject({
      method: 'PUT',
      url: `/api/v1/catalog/products/${base.productId}`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        sku: 'BAL-CONC-01',
        name: 'Balão Teste Estoque Editado',
        unit: 'UNIDADE',
        costCents: 500,
        salePriceCents: 1600,
        currentStockQty: 999,
        minStockQty: 1,
      },
    });
    expect(putProdRes.statusCode).toBe(200);
    expect(putProdRes.json().product.currentStockQty).toBe(5);

    // 6. MED-02: Aprovação concorrente de inventário de estoque e patrimônio
    const invSessRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/inventory/sessions',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {scope: 'PRODUCT', title: 'Inventário Concorrente'},
    });
    expect(invSessRes.statusCode).toBe(201);
    const invSessId = invSessRes.json().session.id as string;
    const invLineId = invSessRes.json().session.lines[0].id as string;
    await server!.app.inject({
      method: 'POST',
      url: `/api/v1/inventory/sessions/${invSessId}/count`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {lineId: invLineId, countedQty: 6},
    });
    await server!.app.inject({
      method: 'POST',
      url: `/api/v1/inventory/sessions/${invSessId}/submit`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {},
    });
    const [invApp1, invApp2] = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/inventory/sessions/${invSessId}/approve`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {justification: 'Aprovação teste concorrência'},
      }),
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/inventory/sessions/${invSessId}/approve`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {justification: 'Aprovação teste concorrência'},
      }),
    ]);
    expect([invApp1.statusCode, invApp2.statusCode].sort()).toEqual([200, 409]);

    const assetRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/fixed-assets',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        description: 'Impressora Balcão Teste',
        category: 'IMPRESSORA_PDV',
        acquisitionCostCents: 120000,
        location: 'Balcão 01',
      },
    });
    expect(assetRes.statusCode).toBe(201);
    const assetSessRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/fixed-assets/inventory-sessions',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {title: 'Conferência Patrimonial Concorrente', responsibleName: 'Dono ZiNC'},
    });
    expect(assetSessRes.statusCode).toBe(201);
    const assetSessId = assetSessRes.json().session.id as string;
    const [fa1, fa2] = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/fixed-assets/inventory-sessions/${assetSessId}/approve`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {justification: 'Aprovação patrimonial concorrência'},
      }),
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/fixed-assets/inventory-sessions/${assetSessId}/approve`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {justification: 'Aprovação patrimonial concorrência'},
      }),
    ]);
    expect([fa1.statusCode, fa2.statusCode].sort()).toEqual([200, 409]);

    // 7. ALT-09: Baixa concorrente de parcela + encomenda no PDV com idempotência e pagamento concorrente
    const finRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/entries',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        kind: 'RECEIVABLE',
        description: 'Título Concorrência',
        customerId: base.customerId,
        totalCents: 10000,
        installmentCount: 1,
        firstDueDate: '2026-12-20',
      },
    });
    expect(finRes.statusCode).toBe(201);
    const instId = finRes.json().entry.installments[0].id as string;
    const [settle1, settle2] = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/finance/installments/${instId}/settle`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {accountId: base.accountId, paymentMethod: 'PIX', principalCents: 10000},
      }),
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/finance/installments/${instId}/settle`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {accountId: base.accountId, paymentMethod: 'PIX', principalCents: 10000},
      }),
    ]);
    expect([settle1.statusCode, settle2.statusCode].sort()).toEqual([201, 409]);

    const coRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/custom-orders',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        orderType: 'BALLOON_ARCH',
        customerId: base.customerId,
        title: 'Arco Encomenda Concorrente',
        description: 'Arco personalizado para teste de concorrência',
        dueDate: '2026-12-15',
        subtotalCents: 20000,
        signalPaidCents: 0,
      },
    });
    expect(coRes.statusCode).toBe(201);
    const customOrderId = coRes.json().customOrder.id as string;

    const idemKey = 'idem-encomenda-0001';
    const posCo1 = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/settle-custom-order',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        sessionId,
        customOrderId,
        clientRequestId: idemKey,
        tenders: [{paymentMethod: 'PIX', amountCents: 10000}],
      },
    });
    const posCo2 = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/settle-custom-order',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        sessionId,
        customOrderId,
        clientRequestId: idemKey,
        tenders: [{paymentMethod: 'PIX', amountCents: 10000}],
      },
    });
    expect(posCo1.statusCode).toBe(201);
    expect(posCo2.statusCode).toBe(200);
    expect(posCo2.json().idempotentReplay).toBe(true);
    expect(posCo2.json().customOrder.remainingCents).toBe(10000);

    const [coPay1, coPay2] = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/custom-orders/${customOrderId}/payments`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {amountCents: 10000, paymentMethod: 'PIX', accountId: base.accountId},
      }),
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/custom-orders/${customOrderId}/payments`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {amountCents: 10000, paymentMethod: 'PIX', accountId: base.accountId},
      }),
    ]);
    expect([coPay1.statusCode, coPay2.statusCode].sort()).toEqual([200, 409]);

    // 8. ALT-12: Fechamento concorrente de caixa PDV
    const [close1, close2] = await Promise.all([
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/pos/sessions/${sessionId}/close`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {countedByMethod: {DINHEIRO: 0, PIX: 20000}},
      }),
      server!.app.inject({
        method: 'POST',
        url: `/api/v1/pos/sessions/${sessionId}/close`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {countedByMethod: {DINHEIRO: 0, PIX: 20000}},
      }),
    ]);
    expect([close1.statusCode, close2.statusCode].sort()).toEqual([200, 409]);
  });

  it('aplica RBAC estrito (fiscal avulsa, inventário somente-leitura, unitPriceCents: 0, aprovação orçamento, summary operacional, verify-supervisor sem email)', async () => {
    const owner = await setupOwner();
    const base = await seedBase(owner.token);

    // Caixa com pos:operate mas sem payments:manage
    const caixaToken = await createCustomUserToken(
      owner.token,
      'CAIXA_TESTE',
      'Caixa Restrito',
      'caixa.restrito@zincfestas.local',
      ['pos:operate'],
    );
    const fiscalAvulsaRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/fiscal/documents',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        model: 'NFCE',
        items: [
          {
            code: 'X1',
            name: 'Item Avulso Sem Venda',
            quantity: 1,
            unitPriceCents: 5000,
            discountCents: 0,
            totalCents: 5000,
          },
        ],
      },
    });
    expect(fiscalAvulsaRes.statusCode).toBe(403);

    // ALT-08: verify-supervisor exige e-mail explícito
    const supNoEmail = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/verify-supervisor',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {pin: '1234', action: 'CANCEL_SALE'},
    });
    expect(supNoEmail.statusCode).toBe(400);

    // ALT-07: inventory:view não pode criar movimentação nem sessão de inventário
    const invViewerToken = await createCustomUserToken(
      owner.token,
      'EST_VIEW',
      'Leitor Estoque',
      'leitor.estoque@zincfestas.local',
      ['inventory:view'],
    );
    const movDenied = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/inventory/movements',
      headers: {authorization: `Bearer ${invViewerToken}`},
      payload: {
        itemScope: 'PRODUCT',
        productId: base.productId,
        movementType: 'ENTRY',
        quantity: 2,
        reason: 'Tentativa entrada sem permissão',
      },
    });
    expect(movDenied.statusCode).toBe(403);

    const sessDenied = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/inventory/sessions',
      headers: {authorization: `Bearer ${invViewerToken}`},
      payload: {scope: 'PRODUCT', title: 'Inventário Indevido'},
    });
    expect(sessDenied.statusCode).toBe(403);

    // ALT-11: usuário sem permissões operacionais recebe 403 em /rentals/operational-summary
    const hrOnlyToken = await createCustomUserToken(
      owner.token,
      'SOMENTE_CLIENTES',
      'Cadastro Pessoas',
      'pessoas@zincfestas.local',
      ['customers:view'],
    );
    const summaryDenied = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/rentals/operational-summary',
      headers: {authorization: `Bearer ${hrOnlyToken}`},
    });
    expect(summaryDenied.statusCode).toBe(403);

    // ALT-10: rentals:edit / quotes:create sem pos:discount não pode zerar unitPriceCents nem aprovar orçamento
    const attendantToken = await createCustomUserToken(
      owner.token,
      'ATEND_SEM_DESC',
      'Atendente Sem Desconto',
      'atendente.semdesc@zincfestas.local',
      ['rentals:edit', 'quotes:create'],
    );
    const zeroPriceRental = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/rentals',
      headers: {authorization: `Bearer ${attendantToken}`},
      payload: {
        customerId: base.customerId,
        pickupDate: '2026-12-05',
        pickupTime: '09:00',
        returnDate: '2026-12-06',
        returnTime: '18:00',
        confirmWithoutSignal: true,
        items: [
          {
            itemType: 'RENTAL_MODEL',
            rentalModelId: base.rentalModelId,
            quantity: 1,
            unitPriceCents: 0,
          },
        ],
      },
    });
    expect(zeroPriceRental.statusCode).toBe(403);

    const quoteOk = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      headers: {authorization: `Bearer ${attendantToken}`},
      payload: {
        kind: 'RENTAL',
        customerId: base.customerId,
        customerName: 'Cliente Orçamento Sem Aprovação',
        pickupDate: '2026-12-08',
        pickupTime: '09:00',
        returnDate: '2026-12-10',
        returnTime: '18:00',
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: base.rentalModelId, quantity: 1}],
      },
    });
    expect(quoteOk.statusCode).toBe(201);
    const approveDenied = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/quotes/${quoteOk.json().quote.id}/status`,
      headers: {authorization: `Bearer ${attendantToken}`},
      payload: {status: 'APPROVED'},
    });
    expect(approveDenied.statusCode).toBe(403);
  });

  it('bloqueia URLs inseguras de assinatura, base64 gigante, zip-bomb .xlsx e XML NF-e acima do limite', async () => {
    const owner = await setupOwner();
    const base = await seedBase(owner.token);

    // MED-10: baseWebUrl com javascript: ou host externo é recusado
    const rentRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/rentals',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        customerId: base.customerId,
        pickupDate: '2026-12-12',
        pickupTime: '09:00',
        returnDate: '2026-12-14',
        returnTime: '18:00',
        confirmWithoutSignal: true,
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: base.rentalModelId, quantity: 1}],
      },
    });
    expect(rentRes.statusCode).toBe(201);
    const rentalOrderId = rentRes.json().rentalOrder.id as string;

    const ctrRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/contracts',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        contractType: 'RENTAL',
        rentalOrderId,
      },
    });
    expect(ctrRes.statusCode).toBe(201);
    const contractId = ctrRes.json().contract.id as string;

    const jsUrlRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/${contractId}/send-for-signature`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {channel: 'WHATSAPP', baseWebUrl: 'javascript:alert(1)'},
    });
    expect(jsUrlRes.statusCode).toBe(400);

    const extUrlRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/${contractId}/send-for-signature`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {channel: 'WHATSAPP', baseWebUrl: 'https://phishing.evil.example'},
    });
    expect(extUrlRes.statusCode).toBe(400);

    // MED-06: upload de anexo excedendo MAX_UPLOAD_BASE64_LENGTH falha no schema
    const hugeBase64 = 'A'.repeat(SYSTEM_CONSTANTS.MAX_UPLOAD_BASE64_LENGTH + 10);
    const hugeAttach = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        entityType: 'CUSTOMER',
        entityId: base.customerId,
        fileName: 'grande.pdf',
        mimeType: 'application/pdf',
        dataBase64: hugeBase64,
      },
    });
    expect(hugeAttach.statusCode).toBe(400);

    // MED-05 & MED-11: proteções unitárias contra XML gigante / zip bomb .xlsx
    const hugeXml = `<nfeProc>${'x'.repeat(2_200_000)}</nfeProc>`;
    expect(() => parseNfeXml(hugeXml)).toThrow();

    // Zip bomb sintético (.xlsx cujo conteúdo descomprimido passa de 10 MB)
    const bombEntry = Buffer.alloc(11 * 1024 * 1024, 65);
    const zipBomb = zipSync({'xl/worksheets/sheet1.xml': bombEntry});
    expect(() => parseXlsxBytes(zipBomb)).toThrow();

    // Garantia adicional de zlib.inflateSync com maxOutputLength (compatível com decodePngForPdf)
    const compressed = zlib.deflateSync(Buffer.alloc(4096, 1));
    expect(() => zlib.inflateSync(compressed, {maxOutputLength: 512})).toThrow();
  });
});
