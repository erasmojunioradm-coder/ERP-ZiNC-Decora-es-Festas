import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {createZincServer, type ZincServerInstance} from '../app.js';

describe('@zinc/server - ETAPA 11 (Caixa PDV estilo supermercado, vendas, locação no balcão, devolução QR e relatórios X/Z)', () => {
  let tmpDir: string;
  let server: ZincServerInstance | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-etapa11-test-'));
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
    posPin?: string,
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
        pin: posPin ?? '',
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

  async function seedCatalogAndFinance(token: string) {
    const accRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/accounts',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Gaveta Caixa Balcão 01',
        accountType: 'POS_DRAWER',
        isDefault: true,
      },
    });
    expect(accRes.statusCode).toBe(201);
    const accountId = accRes.json().account.id as string;

    const prodCatRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: {authorization: `Bearer ${token}`},
      payload: {kind: 'PRODUCT', name: 'Balões e Descartáveis', codePrefix: 'BAL'},
    });
    expect(prodCatRes.statusCode).toBe(201);
    const prodCatId = prodCatRes.json().category.id as string;

    const prodRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        sku: 'BAL-DOURADO',
        name: 'Balão Látex Dourado pct 50',
        categoryId: prodCatId,
        costCents: 1200,
        salePriceCents: 2500,
        currentStockQty: 20,
        minStockQty: 5,
        barcodes: ['7891234560001'],
      },
    });
    expect(prodRes.statusCode).toBe(201);
    const productId = prodRes.json().product.id as string;

    const rentalCatRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: {authorization: `Bearer ${token}`},
      payload: {kind: 'RENTAL', name: 'Arcos e Estruturas', codePrefix: 'ARC'},
    });
    expect(rentalCatRes.statusCode).toBe(201);
    const rentalCatId = rentalCatRes.json().category.id as string;

    const rentalRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/rentals',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Arco Romano Dourado 2,10m',
        categoryId: rentalCatId,
        costCents: 35000,
        rentalPercentBps: 3000, // R$ 105,00 diária
        replacementValueCents: 45000,
        depositCents: 15000,
        lateFeeDailyCents: 3000,
        prepTurnoverHours: 6,
        initialUnitsCount: 1,
        initialWarehouseLocation: 'Galpão A1',
      },
    });
    expect(rentalRes.statusCode).toBe(201);
    const rentalModelId = rentalRes.json().rentalModel.id as string;

    const custRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PF',
        name: 'Juliana Eventos',
        document: '52998224725',
        creditLimitCents: 50000, // R$ 500,00
        phones: [{phone: '11988887777', isWhatsapp: true, isPrimary: true}],
      },
    });
    expect(custRes.statusCode).toBe(201);
    const customerId = custRes.json().customer.id as string;

    const blockedRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PF',
        name: 'Cliente Inadimplente Teste',
        status: 'BLOCKED_DEFAULT',
        creditLimitCents: 50000,
      },
    });
    expect(blockedRes.statusCode).toBe(201);
    const blockedCustomerId = blockedRes.json().customer.id as string;

    return {accountId, productId, rentalModelId, customerId, blockedCustomerId};
  }

  it('abre caixa vinculado ao financeiro, registra sangria/suprimento, lê 3*EAN, vende com pagamento misto + baixa estoque e gera ESC/POS e PDFs', async () => {
    const owner = await setupOwner();
    const seed = await seedCatalogAndFinance(owner.token);

    // 1. Abrir sessão de caixa com fundo de R$ 100,00
    const openRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sessions/open',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        accountId: seed.accountId,
        registerName: 'Caixa Balcão 01',
        openingFloatCents: 10000,
      },
    });
    expect(openRes.statusCode).toBe(201);
    const sessionId = openRes.json().session.id as string;
    const sessionCode = openRes.json().session.code as string;
    expect(sessionCode).toMatch(/^CX-/);

    // 2. Suprimento R$ 50,00 e Sangria R$ 20,00 sincronizados na conta financeira
    const supRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/pos/sessions/${sessionId}/movements`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        movementType: 'SUPRIMENTO',
        amountCents: 5000,
        description: 'Reforço de notas menores',
      },
    });
    expect(supRes.statusCode).toBe(201);

    const sangRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/pos/sessions/${sessionId}/movements`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        movementType: 'SANGRIA',
        amountCents: 2000,
        description: 'Pagamento motoboy entrega rápida',
      },
    });
    expect(sangRes.statusCode).toBe(201);

    // 3. Leitura omnibox com multiplicador 3*7891234560001
    const searchRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/pos/search?q=3*7891234560001',
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(searchRes.statusCode).toBe(200);
    expect(searchRes.json().parsedScan.quantity).toBe(3);
    expect(searchRes.json().exactMatch.productId).toBe(seed.productId);

    // 4. Finalizar venda de 3x Balão (R$ 75,00) + 1 item valor livre (R$ 25,00) = R$ 100,00
    // Pagamento combinado: Pix R$ 40,00 + Dinheiro R$ 100,00 -> Troco R$ 40,00
    const saleRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        sessionId,
        customerId: seed.customerId,
        items: [
          {itemType: 'PRODUCT', productId: seed.productId, quantity: 3},
          {
            itemType: 'CUSTOM_VALUE',
            customName: 'Enchimento gás hélio avulso',
            customUnitPriceCents: 2500,
            quantity: 1,
          },
        ],
        tenders: [
          {paymentMethod: 'PIX', amountCents: 4000},
          {paymentMethod: 'DINHEIRO', amountCents: 10000},
        ],
      },
    });
    expect(saleRes.statusCode).toBe(201);
    const sale = saleRes.json().sale;
    expect(sale.totalCents).toBe(10000);
    expect(sale.paidCents).toBe(10000);
    expect(sale.changeCents).toBe(4000);
    expect(sale.kind).toBe('SALE');

    // Estoque deve ter caído de 20 para 17
    const prodCheck = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/catalog/products/${seed.productId}`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(prodCheck.json().product.currentStockQty).toBe(17);

    // Histórico do cliente mostra a compra no Caixa PDV
    const histRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/customers/${seed.customerId}/history`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(histRes.statusCode).toBe(200);
    expect(histRes.json().summary.posSalesCount).toBe(1);
    expect(histRes.json().posSales[0].code).toBe(sale.code);

    // Comprovantes ESC/POS (80mm com gaveta) e PDF A4 / 80mm offline
    const escRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/pos/sales/${sale.id}/escpos?paperWidth=80mm&kickDrawer=true`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(escRes.statusCode).toBe(200);
    expect(escRes.json().textPreview).toContain(sale.code);
    expect(Buffer.from(escRes.json().base64, 'base64').subarray(2, 7)).toEqual(
      Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]),
    );

    const pdfA4 = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/pos/sales/${sale.id}/receipt.pdf?format=A4`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(pdfA4.statusCode).toBe(200);
    expect(pdfA4.rawPayload.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');

    const pdf80 = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/pos/sales/${sale.id}/receipt.pdf?format=THERMAL_80MM`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(pdf80.statusCode).toBe(200);
    expect(pdf80.rawPayload.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');

    // Relatório X e Fechamento Cego (Z):
    // Gaveta esperada = 100,00 (fundo) + 50,00 (sup) - 20,00 (sang) + 60,00 (dinheiro líquido após troco) = 190,00
    const xPdf = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/pos/sessions/${sessionId}/x-report?format=pdf`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(xPdf.statusCode).toBe(200);
    expect(xPdf.rawPayload.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');

    const closeRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/pos/sessions/${sessionId}/close`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        countedByMethod: {DINHEIRO: 19000, PIX: 4000},
        closingNotes: 'Caixa batido 100%',
      },
    });
    expect(closeRes.statusCode).toBe(200);
    expect(closeRes.json().zReport.closingSummary.expectedCashCents).toBe(19000);
    expect(closeRes.json().zReport.closingSummary.totalDifferenceCents).toBe(0);

    const zPdf = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/pos/sessions/${sessionId}/z-report.pdf`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(zPdf.statusCode).toBe(200);
    expect(zPdf.rawPayload.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
  });

  it('aplica RBAC com PIN de supervisor em desconto/cancelamento, valida Crediário, gera e consome Vale-Troca', async () => {
    const owner = await setupOwner();
    const seed = await seedCatalogAndFinance(owner.token);

    // Definir PIN gerencial 889900 para o Dono via perfil
    const pinRes = await server!.app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/profile',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {name: 'Dono ZiNC', pin: '889900', currentPassword: 'SenhaForte!123'},
    });
    expect(pinRes.statusCode).toBe(200);
    expect(pinRes.json().user.hasPin).toBe(true);

    const caixaToken = await createRoleUserToken(
      owner.token,
      'CAIXA',
      'operadora@zincfestas.local',
      'Bruna Caixa',
      '123456',
    );

    const openRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sessions/open',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {accountId: seed.accountId, openingFloatCents: 5000},
    });
    expect(openRes.statusCode).toBe(201);
    const sessionId = openRes.json().session.id as string;

    // 1. Suspender carrinho (F5) e listar (F6)
    const suspRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/suspended',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        label: 'Espera balcão Juliana',
        customerId: seed.customerId,
        customerName: 'Juliana Eventos',
        items: [{itemType: 'PRODUCT', productId: seed.productId, quantity: 2}],
      },
    });
    expect(suspRes.statusCode).toBe(201);

    const listSusp = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/pos/suspended',
      headers: {authorization: `Bearer ${caixaToken}`},
    });
    expect(listSusp.json().suspendedCarts).toHaveLength(1);

    // 2. CAIXA tentando dar desconto sem PIN do supervisor -> 403
    const blockedDiscRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        sessionId,
        customerId: seed.customerId,
        globalDiscountCents: 500,
        items: [{itemType: 'PRODUCT', productId: seed.productId, quantity: 2}],
        tenders: [{paymentMethod: 'PIX', amountCents: 4500}],
      },
    });
    expect(blockedDiscRes.statusCode).toBe(403);

    // 3. Validar PIN do supervisor e concluir venda com desconto + Crediário bloqueado vs válido
    const verifyRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/verify-supervisor',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {email: 'dono@zincfestas.local', credential: '889900', action: 'DISCOUNT'},
    });
    expect(verifyRes.statusCode).toBe(200);
    expect(verifyRes.json().verified).toBe(true);

    // Cliente bloqueado tentando Crediário -> bloqueado
    const blockedCredRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        sessionId,
        customerId: seed.blockedCustomerId,
        items: [{itemType: 'PRODUCT', productId: seed.productId, quantity: 1}],
        tenders: [{paymentMethod: 'CREDIARIO', amountCents: 2500, installments: 1}],
      },
    });
    expect(blockedCredRes.statusCode).toBe(409);

    // Venda válida autorizada por PIN do supervisor (2x R$ 25,00 - R$ 5,00 = R$ 45,00 em Dinheiro)
    const sale1Res = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        sessionId,
        customerId: seed.customerId,
        globalDiscountCents: 500,
        supervisorAuth: {email: 'dono@zincfestas.local', credential: '889900'},
        items: [{itemType: 'PRODUCT', productId: seed.productId, quantity: 2}],
        tenders: [{paymentMethod: 'DINHEIRO', amountCents: 4500}],
      },
    });
    expect(sale1Res.statusCode).toBe(201);
    const sale1 = sale1Res.json().sale;

    // 4. Troca / devolução de 1 unidade gerando Vale-Troca (STORE_CREDIT)
    const returnRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/pos/sales/${sale1.id}/return`,
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        customerId: seed.customerId,
        refundMode: 'STORE_CREDIT',
        reason: 'Cliente trocou por outro tema',
        items: [{saleItemId: sale1.items[0].id, quantity: 1}],
      },
    });
    expect(returnRes.statusCode).toBe(201);
    const creditIssued = returnRes.json().saleReturn.totalRefundCents as number;
    expect(creditIssued).toBeGreaterThan(2000);

    const custMid = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/customers/${seed.customerId}/history`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(custMid.statusCode).toBe(200);
    expect(custMid.json().creditBalanceCents).toBe(creditIssued);

    // 5. Nova compra usando Vale-Troca + Crediário no cliente ativo
    const sale2Res = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        sessionId,
        customerId: seed.customerId,
        crediarioInstallments: 2,
        items: [{itemType: 'PRODUCT', productId: seed.productId, quantity: 2}], // R$ 50,00
        tenders: [
          {paymentMethod: 'VALE_TROCA', amountCents: creditIssued},
          {paymentMethod: 'CREDIARIO', amountCents: 5000 - creditIssued, installments: 2},
        ],
      },
    });
    expect(sale2Res.statusCode).toBe(201);
    const sale2 = sale2Res.json().sale;

    // Cancelar venda 2 sem PIN -> 403; com PIN 8899 -> restaura estoque e devolve Vale-Troca!
    const cancelDenied = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/pos/sales/${sale2.id}/cancel`,
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {reason: 'Desistência imediata'},
    });
    expect(cancelDenied.statusCode).toBe(403);

    const cancelOk = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/pos/sales/${sale2.id}/cancel`,
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        reason: 'Desistência imediata',
        supervisorAuth: {email: 'dono@zincfestas.local', credential: '889900'},
      },
    });
    expect(cancelOk.statusCode).toBe(200);
    expect(cancelOk.json().sale.status).toBe('CANCELLED');

    const custAfter = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/customers/${seed.customerId}/history`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(custAfter.json().creditBalanceCents).toBe(creditIssued);
  });

  it('realiza locação rápida no balcão emitindo Contrato automático e processa devolução no balcão por QR Code', async () => {
    const owner = await setupOwner();
    const seed = await seedCatalogAndFinance(owner.token);

    const openRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sessions/open',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {accountId: seed.accountId, openingFloatCents: 10000},
    });
    expect(openRes.statusCode).toBe(201);
    const sessionId = openRes.json().session.id as string;

    // 1. Locação no modo balcão (F7) emitindo Contrato + retirada imediata
    const rentalSaleRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        sessionId,
        customerId: seed.customerId,
        isRentalMode: true,
        pickupDate: '2026-01-10',
        pickupTime: '09:00',
        returnDate: '2026-01-11',
        returnTime: '18:00',
        checkoutImmediately: true,
        emitContract: true,
        depositHeldCents: 15000,
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: seed.rentalModelId, quantity: 1}],
        tenders: [{paymentMethod: 'PIX', amountCents: 10500}],
      },
    });
    expect(rentalSaleRes.statusCode).toBe(201);
    const rSale = rentalSaleRes.json().sale;
    expect(rSale.kind).toBe('RENTAL');
    expect(rSale.rentalOrderId).toBeTruthy();
    expect(rSale.contractId).toBeTruthy();

    // Descobrir QR da unidade alocada para devolução no balcão
    const bootstrapRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/pos/bootstrap',
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(bootstrapRes.statusCode).toBe(200);
    const rentalUnit = bootstrapRes.json().activeRentals[0].allocations[0];
    expect(rentalUnit).toBeDefined();
    const qrText = `ZINC-PAT:${rentalUnit.unitAssetCode}`;

    // 2. Consultar peça por QR Code no balcão (simula atraso calculando diárias excedentes)
    const lookupRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/pos/rentals/lookup-qr?code=${encodeURIComponent(qrText)}`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(lookupRes.statusCode).toBe(200);
    expect(lookupRes.json().unit.assetCode).toBe(rentalUnit.unitAssetCode);
    expect(lookupRes.json().allocation.suggestedLateFeeCents).toBeGreaterThanOrEqual(0);

    // 3. Processar devolução no balcão via QR Code com conferência e avaria leve descontada da caução
    const retRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/rentals/return-by-qr',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        qrOrCode: qrText,
        sessionId,
        actualReturnDate: '2026-01-11',
        itemCondition: 'DAMAGED',
        damageFeeCents: 3000,
        cleaningFeeCents: 0,
        deductFromDeposit: true,
        notes: 'Risco superficial na base',
      },
    });
    expect(retRes.statusCode).toBe(200);
    expect(retRes.json().returnResult.allUnitsReturned).toBe(true);
    expect(retRes.json().returnResult.depositToReturnCents).toBe(12000);
    expect(retRes.json().returnResult.newUnitStatus).toBe('MAINTENANCE');
  });
});
