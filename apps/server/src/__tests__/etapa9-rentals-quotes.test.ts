import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {createZincServer, type ZincServerInstance} from '../app.js';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

describe('@zinc/server - ETAPA 9 (Orçamentos, Disponibilidade, Locação, Devolução, Avarias e Agenda Gantt)', () => {
  let tmpDir: string;
  let server: ZincServerInstance | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-etapa9-test-'));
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
    return setupRes.json().sessionToken as string;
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
    const roles = rolesRes.json().roles as Array<{id: string; code: string; name: string}>;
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

  async function seedCatalogAndCustomer(token: string) {
    // Categoria de locação
    const catRentalRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: {authorization: `Bearer ${token}`},
      payload: {kind: 'RENTAL', name: 'Arcos e Cilindros', codePrefix: 'ARC'},
    });
    expect(catRentalRes.statusCode).toBe(201);
    const rentalCatId = catRentalRes.json().category.id as string;

    // Modelo de locação com 2 unidades físicas (ARC-0001, ARC-0002)
    const modelRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/rentals',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Arco Romano Dourado 2,10m',
        categoryId: rentalCatId,
        theme: 'Clássico',
        color: 'Dourado',
        costCents: 40000,
        rentalPercentBps: 2500, // R$ 100,00 diária
        replacementValueCents: 45000,
        depositCents: 15000,
        lateFeeDailyCents: 4000,
        prepTurnoverHours: 12,
        initialUnitsCount: 2,
        initialWarehouseLocation: 'Galpão A1',
        photos: [{dataUrl: TINY_PNG_DATA_URL}],
      },
    });
    expect(modelRes.statusCode).toBe(201);
    const rentalModel = modelRes.json().rentalModel as {
      id: string;
      code: string;
      units: Array<{id: string; assetCode: string}>;
    };

    // Produto de venda
    const catProdRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: {authorization: `Bearer ${token}`},
      payload: {kind: 'PRODUCT', name: 'Balões', codePrefix: 'BAL'},
    });
    const prodCatId = catProdRes.json().category.id as string;

    const prodRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Vela Sparkler Festa',
        categoryId: prodCatId,
        unit: 'UNIDADE',
        costCents: 400,
        marginBps: 10000, // R$ 8,00
        minStockQty: 2,
        currentStockQty: 20,
      },
    });
    expect(prodRes.statusCode).toBe(201);
    const productId = prodRes.json().product.id as string;

    // Kit com 1 Arco + 2 Velas
    const kitRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/kits',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Kit Arco + Velas',
        theme: 'Clássico',
        kitMode: 'PEGUE_E_MONTE',
        promoPriceCents: 11000,
        items: [
          {componentType: 'RENTAL_MODEL', rentalModelId: rentalModel.id, quantity: 1},
          {componentType: 'PRODUCT', productId, quantity: 2},
        ],
      },
    });
    expect(kitRes.statusCode).toBe(201);
    const kitId = kitRes.json().kit.id as string;

    // Cliente
    const custRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PF',
        name: 'Juliana Eventos',
        phones: [{phone: '11988887777', isWhatsapp: true, isPrimary: true}],
      },
    });
    expect(custRes.statusCode).toBe(201);
    const customerId = custRes.json().customer.id as string;

    // Criar conta financeira real para recebimento do sinal
    const accRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/accounts',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Conta Pix Loja ZiNC',
        accountType: 'BANK',
        bankName: 'Banco Inter',
        isDefault: true,
      },
    });
    expect(accRes.statusCode).toBe(201);
    const accountId = accRes.json().account.id as string;

    return {
      rentalModel,
      productId,
      kitId,
      customerId,
      accountId,
    };
  }

  it('valida regras, orçamento sem bloqueio padrão, hold provisório, RBAC de desconto, PDF offline e conversão com Financeiro + Estoque', async () => {
    const ownerToken = await setupOwner();
    const sellerToken = await createRoleUserToken(
      ownerToken,
      'VENDEDOR',
      'vendedor@zincfestas.local',
      'Carla Vendedora',
    );
    const seed = await seedCatalogAndCustomer(ownerToken);

    // 1. Ler e atualizar regras de disponibilidade
    const rulesGet = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/rentals/rules',
      headers: {authorization: `Bearer ${sellerToken}`},
    });
    expect(rulesGet.statusCode).toBe(200);
    expect(rulesGet.json().rules.requireDepositConfirmation).toBe(true);

    // 2. Vendedor sem permissão pos:discount NÃO pode conceder desconto (403)
    const forbiddenDiscountRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      headers: {authorization: `Bearer ${sellerToken}`},
      payload: {
        kind: 'MIXED',
        customerId: seed.customerId,
        customerName: 'Juliana Eventos',
        pickupDate: '2099-05-10',
        pickupTime: '09:00',
        returnDate: '2099-05-11',
        returnTime: '18:00',
        validUntil: '2099-05-09',
        discountCents: 1500,
        items: [
          {
            itemType: 'RENTAL_MODEL',
            rentalModelId: seed.rentalModel.id,
            quantity: 2,
          },
        ],
      },
    });
    expect(forbiddenDiscountRes.statusCode).toBe(403);

    // 3. Orçamento SEM hold provisório NÃO bloqueia reserva concomitante
    const quoteNoHoldRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      headers: {authorization: `Bearer ${sellerToken}`},
      payload: {
        kind: 'MIXED',
        customerId: seed.customerId,
        customerName: 'Juliana Eventos',
        customerPhone: '11988887777',
        pickupDate: '2099-05-10',
        pickupTime: '09:00',
        returnDate: '2099-05-11',
        returnTime: '18:00',
        validUntil: '2099-05-09',
        provisionalHoldEnabled: false,
        items: [
          {
            itemType: 'KIT',
            kitId: seed.kitId,
            quantity: 2, // consome ambos os arcos caso convertido
          },
        ],
      },
    });
    expect(quoteNoHoldRes.statusCode).toBe(201);
    const quoteNoHold = quoteNoHoldRes.json().quote as {id: string; code: string; whatsappUrl: string};
    expect(quoteNoHold.code).toMatch(/^ORC-/);
    expect(quoteNoHold.whatsappUrl).toContain('https://wa.me/5511988887777');

    // Checar disponibilidade para as mesmas datas -> ainda 2 arcos disponíveis
    const availBeforeHold = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/rentals/availability/check',
      headers: {authorization: `Bearer ${sellerToken}`},
      payload: {
        pickupDate: '2099-05-10',
        pickupTime: '09:00',
        returnDate: '2099-05-11',
        returnTime: '18:00',
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: seed.rentalModel.id, quantity: 2}],
      },
    });
    expect(availBeforeHold.statusCode).toBe(200);
    expect(availBeforeHold.json().allAvailable).toBe(true);

    // 4. Baixar PDF offline do orçamento (com logo PNG/thumbnail embutido)
    const pdfRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/quotes/${quoteNoHold.id}/pdf`,
      headers: {authorization: `Bearer ${sellerToken}`},
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.rawPayload.subarray(0, 8).toString('latin1')).toContain('%PDF-1.4');

    // 5. Orçamento COM hold provisório bloqueia sobreposição até ser marcado como perdido
    const quoteWithHoldRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        kind: 'RENTAL',
        customerId: seed.customerId,
        customerName: 'Hold Temporário',
        pickupDate: '2099-06-10',
        pickupTime: '09:00',
        returnDate: '2099-06-11',
        returnTime: '18:00',
        validUntil: '2099-06-09',
        provisionalHoldEnabled: true,
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: seed.rentalModel.id, quantity: 2}],
      },
    });
    expect(quoteWithHoldRes.statusCode).toBe(201);
    const holdQuoteId = quoteWithHoldRes.json().quote.id as string;

    const availDuringHold = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/rentals/availability/check',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        pickupDate: '2099-06-10',
        pickupTime: '09:00',
        returnDate: '2099-06-11',
        returnTime: '18:00',
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: seed.rentalModel.id, quantity: 1}],
      },
    });
    expect(availDuringHold.json().allAvailable).toBe(false);

    // Marcar orçamento com hold como LOST libera imediatamente
    const lostRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/quotes/${holdQuoteId}/status`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {status: 'LOST', lostReason: 'Cliente desistiu'},
    });
    expect(lostRes.statusCode).toBe(200);

    const availAfterLost = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/rentals/availability/check',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        pickupDate: '2099-06-10',
        pickupTime: '09:00',
        returnDate: '2099-06-11',
        returnTime: '18:00',
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: seed.rentalModel.id, quantity: 2}],
      },
    });
    expect(availAfterLost.json().allAvailable).toBe(true);

    // 6. Regra exige sinal para converter; sem sinal e sem confirmWithoutSignal bloqueia (400)
    const convertNoSignal = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/quotes/${quoteNoHold.id}/convert-to-rental`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        signalPaidCents: 0,
        confirmWithoutSignal: false,
      },
    });
    expect(convertNoSignal.statusCode).toBe(400);

    // Converter orçamento com sinal em 1 clique -> cria locação, baixa estoque do kit, gera Financeiro + histórico cliente
    const convertRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/quotes/${quoteNoHold.id}/convert-to-rental`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        signalPaidCents: 7000,
        signalPaymentMethod: 'PIX',
        accountId: seed.accountId,
        balancePaymentMethod: 'CARTAO_CREDITO',
        installmentCount: 2,
        depositHeldCents: 15000,
      },
    });
    expect(convertRes.statusCode).toBe(201);
    const rentalOrder = convertRes.json().rentalOrder as {
      id: string;
      code: string;
      allocations: Array<{id: string; rentalUnitId: string; unitAssetCode: string}>;
      financeEntryId: string;
    };
    expect(rentalOrder.code).toMatch(/^LOC-/);
    expect(rentalOrder.allocations).toHaveLength(2);
    expect(rentalOrder.financeEntryId).toBeTruthy();

    // Estoque da Vela caiu de 20 para 16 (2 kits * 2 velas)
    const prodAfterRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/catalog/products/${seed.productId}`,
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(prodAfterRes.json().product.currentStockQty).toBe(16);

    // Tentativa de dupla reserva na mesma data falha (409 Conflict)
    const doubleBookRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/rentals',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        customerId: seed.customerId,
        pickupDate: '2099-05-10',
        pickupTime: '14:00',
        returnDate: '2099-05-11',
        returnTime: '18:00',
        signalPaidCents: 5000,
        accountId: seed.accountId,
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: seed.rentalModel.id, quantity: 1}],
      },
    });
    expect(doubleBookRes.statusCode).toBe(409);

    // Histórico do cliente lista orçamento + locação + recebível financeiro
    const custHistRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/customers/${seed.customerId}/history`,
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(custHistRes.statusCode).toBe(200);
    expect(custHistRes.json().summary.quotesCount).toBe(2);
    expect(custHistRes.json().summary.rentalsActiveCount).toBe(1);
    expect(custHistRes.json().payments.length).toBeGreaterThanOrEqual(1);
  });

  it('executa ciclo completo de locação, mantém item preso após RETURNED até inspeção, processa avaria/atraso/RBAC e reagenda na Agenda Gantt', async () => {
    const ownerToken = await setupOwner();
    const caixaToken = await createRoleUserToken(
      ownerToken,
      'CAIXA',
      'caixa@zincfestas.local',
      'Bruno Balcão',
    );
    const gerenteToken = await createRoleUserToken(
      ownerToken,
      'GERENTE',
      'gerente@zincfestas.local',
      'Mariana Gerente',
    );
    const seed = await seedCatalogAndCustomer(ownerToken);

    // Criar locação direta alocando 1 arco (ARC-0001) para retirada ontem e devolução ontem (simulando atraso ao conferir hoje+dias)
    const createRental = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/rentals',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        customerId: seed.customerId,
        pickupDate: '2025-05-10',
        pickupTime: '09:00',
        returnDate: '2025-05-11',
        returnTime: '18:00',
        signalPaidCents: 5000,
        signalPaymentMethod: 'PIX',
        accountId: seed.accountId,
        depositHeldCents: 10000,
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: seed.rentalModel.id, quantity: 1}],
      },
    });
    expect(createRental.statusCode).toBe(201);
    const order = createRental.json().rentalOrder as {
      id: string;
      allocations: Array<{id: string; rentalUnitId: string; unitAssetCode: string}>;
    };
    const allocId = order.allocations[0]!.id;
    const allocatedUnitId = order.allocations[0]!.rentalUnitId;

    // Checklist de saída + avanço até RETURNED
    const checkOutRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/rentals/${order.id}/allocations/${allocId}/checkout-check`,
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {condition: 'OK', notes: 'Estrutura conferida na saída', photoDataUrl: TINY_PNG_DATA_URL},
    });
    expect(checkOutRes.statusCode).toBe(200);

    for (const targetStatus of ['SEPARATED', 'PICKED_UP', 'IN_RENTAL', 'RETURNED'] as const) {
      const adv = await server!.app.inject({
        method: 'POST',
        url: `/api/v1/rentals/${order.id}/advance-status`,
        headers: {authorization: `Bearer ${caixaToken}`},
        payload: {targetStatus},
      });
      expect(adv.statusCode).toBe(200);
    }

    // CRÍTICO: Em RETURNED (ainda NÃO conferido) e com returnDate no passado (2025-05-11),
    // a unidade alocada NÃO pode ser liberada para reserva hoje/futuro!
    const availWhileUninspected = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/rentals/availability/check',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        pickupDate: '2099-08-01',
        pickupTime: '09:00',
        returnDate: '2099-08-02',
        returnTime: '18:00',
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: seed.rentalModel.id, quantity: 2}],
      },
    });
    expect(availWhileUninspected.json().allAvailable).toBe(false);

    // Conferência física de devolução registrando AVARIA + devolução em 2025-05-13 (2 dias atrasado) + manutenção automática
    const inspectRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/rentals/${order.id}/return-inspect`,
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        actualReturnDate: '2025-05-13',
        autoGenerateLateFee: true,
        inspectionNotes: 'Pintura arranhada na base',
        allocations: [
          {
            allocationId: allocId,
            returnCondition: 'DAMAGED',
            returnNotes: 'Arranhão profundo na coluna esquerda',
            returnPhotoDataUrl: TINY_PNG_DATA_URL,
            repairCostCents: 6000,
            cleaningFeeCents: 2000,
            openMaintenance: true,
            maintenanceKind: 'REPAIR',
            maintenanceDescription: 'Reparo de pintura eletrostática na base',
          },
        ],
      },
    });
    expect(inspectRes.statusCode).toBe(200);
    const inspectedOrder = inspectRes.json().rentalOrder as {
      status: string;
      charges: Array<{id: string; chargeType: string; amountCents: number; status: string}>;
      maintenanceOrders: Array<{id: string; status: string}>;
    };
    expect(inspectedOrder.status).toBe('INSPECTED');
    expect(inspectedOrder.maintenanceOrders).toHaveLength(1);
    // Deve ter gerado multa por atraso (2 * R$ 40 = R$ 80) e avaria+limpeza (R$ 60 + R$ 20 = R$ 80)
    expect(inspectedOrder.charges).toHaveLength(2);
    expect(inspectedOrder.charges.reduce((acc, c) => acc + c.amountCents, 0)).toBe(16000);
    expect(inspectedOrder.charges.every((c) => c.status === 'PENDING_APPROVAL')).toBe(true);

    // Operador de caixa NÃO pode aprovar/isentar cobranças extras (403)
    const chargeToApprove = inspectedOrder.charges[0]!;
    const caixaApprove = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/rentals/${order.id}/charges/${chargeToApprove.id}/decide`,
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {decision: 'APPROVE'},
    });
    expect(caixaApprove.statusCode).toBe(403);

    // Sem aprovar cobranças pendentes, não pode encerrar a locação (409)
    const prematureClose = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/rentals/${order.id}/close`,
      headers: {authorization: `Bearer ${caixaToken}`},
    });
    expect(prematureClose.statusCode).toBe(409);

    // Gerente aprova todas as cobranças -> desconta da caução (R$ 100) primeiro e gera recebível pelo saldo (R$ 60)
    for (const ch of inspectedOrder.charges) {
      const decRes = await server!.app.inject({
        method: 'POST',
        url: `/api/v1/rentals/${order.id}/charges/${ch.id}/decide`,
        headers: {authorization: `Bearer ${gerenteToken}`},
        payload: {decision: 'APPROVE', dueDate: '2099-01-10'},
      });
      expect(decRes.statusCode).toBe(200);
    }

    // Encerrar locação após decisão das cobranças
    const closeRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/rentals/${order.id}/close`,
      headers: {authorization: `Bearer ${caixaToken}`},
    });
    expect(closeRes.statusCode).toBe(200);
    expect(closeRes.json().rentalOrder.status).toBe('CLOSED');

    // Peça continua bloqueada pela Ordem de Manutenção aberta
    const maintListRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/rentals/maintenance?status=OPEN',
      headers: {authorization: `Bearer ${caixaToken}`},
    });
    expect(maintListRes.json().maintenanceOrders).toHaveLength(1);
    const maintId = maintListRes.json().maintenanceOrders[0].id as string;

    const availDuringMaint = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/rentals/availability/check',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        pickupDate: '2099-08-01',
        pickupTime: '09:00',
        returnDate: '2099-08-02',
        returnTime: '18:00',
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: seed.rentalModel.id, quantity: 2}],
      },
    });
    expect(availDuringMaint.json().allAvailable).toBe(false);

    // Concluir manutenção -> libera a 2ª unidade novamente!
    const completeMaintRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/rentals/maintenance/${maintId}/status`,
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {status: 'COMPLETED'},
    });
    expect(completeMaintRes.statusCode).toBe(200);

    // Criar 2 reservas futuras e testar Agenda Gantt + /reschedule
    const rA = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/rentals',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        customerId: seed.customerId,
        pickupDate: '2099-09-10',
        pickupTime: '09:00',
        returnDate: '2099-09-11',
        returnTime: '18:00',
        signalPaidCents: 5000,
        accountId: seed.accountId,
        items: [{itemType: 'RENTAL_MODEL', rentalModelId: seed.rentalModel.id, quantity: 1}],
      },
    });
    expect(rA.statusCode).toBe(201);
    const rAOrder = rA.json().rentalOrder as {
      id: string;
      allocations: Array<{id: string; rentalUnitId: string}>;
    };
    const unitAId = rAOrder.allocations[0]!.rentalUnitId;
    const otherUnitId = seed.rentalModel.units.find((u) => u.id !== unitAId)?.id ?? allocatedUnitId;

    // Segunda reserva ocupando a OUTRA unidade entre 2099-09-14 e 2099-09-15
    const rB = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/rentals',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        customerId: seed.customerId,
        pickupDate: '2099-09-14',
        pickupTime: '09:00',
        returnDate: '2099-09-15',
        returnTime: '18:00',
        signalPaidCents: 5000,
        accountId: seed.accountId,
        items: [
          {
            itemType: 'RENTAL_MODEL',
            rentalModelId: seed.rentalModel.id,
            quantity: 1,
            preferredUnitIds: [otherUnitId],
          },
        ],
      },
    });
    expect(rB.statusCode).toBe(201);

    // Consultar Agenda Gantt
    const agendaRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/rentals/agenda?fromDate=2099-09-08&toDate=2099-09-21',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(agendaRes.statusCode).toBe(200);
    expect(agendaRes.json().units).toHaveLength(2);
    expect(agendaRes.json().scheduleEvents.length).toBeGreaterThanOrEqual(4);

    // Reagendamento válido para 2099-09-17..2099-09-18 funciona
    const validResched = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/rentals/${rAOrder.id}/reschedule`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        pickupDate: '2099-09-17',
        returnDate: '2099-09-18',
      },
    });
    expect(validResched.statusCode).toBe(200);

    // Tentar remanejar rA para a unidade otherUnitId nas datas ocupadas por rB falha com 409!
    const conflictResched = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/rentals/${rAOrder.id}/reschedule`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        pickupDate: '2099-09-14',
        returnDate: '2099-09-15',
        reassignAllocation: {
          allocationId: rAOrder.allocations[0]!.id,
          targetRentalUnitId: otherUnitId,
        },
      },
    });
    expect(conflictResched.statusCode).toBe(409);

    // Central Comercial e Resumo Operacional respondem com dados reais
    const [centralRes, summaryRes] = await Promise.all([
      server!.app.inject({
        method: 'GET',
        url: '/api/v1/commercial/central',
        headers: {authorization: `Bearer ${ownerToken}`},
      }),
      server!.app.inject({
        method: 'GET',
        url: '/api/v1/rentals/operational-summary',
        headers: {authorization: `Bearer ${ownerToken}`},
      }),
    ]);
    expect(centralRes.statusCode).toBe(200);
    expect(centralRes.json().rentals.length).toBeGreaterThanOrEqual(3);
    expect(summaryRes.statusCode).toBe(200);
  });
});
