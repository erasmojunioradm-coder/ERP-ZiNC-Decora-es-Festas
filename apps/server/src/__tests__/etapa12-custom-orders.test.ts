import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {shiftIsoDateDays, todayIsoDateSP} from '@zinc/shared';
import {createZincServer, type ZincServerInstance} from '../app.js';

describe('@zinc/server - ETAPA 12 (Encomendas Sob Medida, Kanban, Insumos, Margem Real, Financeiro, Contratos e PDV)', () => {
  let tmpDir: string;
  let server: ZincServerInstance | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-etapa12-test-'));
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

  async function seedDependencies(token: string) {
    const accRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/accounts',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Conta Principal Loja',
        accountType: 'POS_DRAWER',
        isDefault: true,
      },
    });
    expect(accRes.statusCode).toBe(201);
    const accountId = accRes.json().account.id as string;

    const custRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PF',
        name: 'Marina Silva Festas',
        document: '52998224725',
        phones: [{phone: '11977776666', isWhatsapp: true, isPrimary: true}],
        addresses: [
          {
            addressType: 'ENTREGA_MONTAGEM',
            zipCode: '01310-100',
            street: 'Rua Augusta',
            number: '500',
            neighborhood: 'Consolação',
            city: 'São Paulo',
            state: 'SP',
            isPrimary: true,
          },
        ],
      },
    });
    expect(custRes.statusCode).toBe(201);
    const customerId = custRes.json().customer.id as string;

    const empRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/employees',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Camila Decoradora',
        jobTitle: 'Especialista em Balões',
        staffRole: 'MONTADOR_PAINEL_ARCO',
        isSeller: true,
      },
    });
    expect(empRes.statusCode).toBe(201);
    const employeeId = empRes.json().employee.id as string;

    // Consumível: Pacote com 50 balões a R$ 25,00 -> R$ 0,50 (50 centavos) por unidade
    const consRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/inventory/consumables',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Balão Látex Rose Gold 9"',
        categoryLabel: 'Balões',
        unit: 'PACOTE',
        usageUnit: 'UNIDADE',
        conversionFactor: 50,
        costCents: 2500,
        minStockQty: 20,
        trackLots: true,
      },
    });
    expect(consRes.statusCode).toBe(201);
    const consumableId = consRes.json().consumable.id as string;

    const lotRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/inventory/lots',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        itemScope: 'CONSUMABLE',
        consumableId,
        lotCode: 'LOT-RG-01',
        initialQty: 150,
        addToStock: true,
      },
    });
    expect(lotRes.statusCode).toBe(201);
    const lotId = lotRes.json().lot.id as string;

    return {accountId, customerId, employeeId, consumableId, lotId};
  }

  it('cria encomenda com sinal financeiro, controla Kanban, baixa/estorna insumos com margem real e gera PDFs + contrato', async () => {
    const owner = await setupOwner();
    const seed = await seedDependencies(owner.token);
    const tomorrowIso = shiftIsoDateDays(todayIsoDateSP(), 1);
    const pastIso = shiftIsoDateDays(todayIsoDateSP(), -2);

    // 1. Bootstrap deve listar funcionário, conta e consumível com usageUnitCostCents = 50
    const bootRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/custom-orders/bootstrap',
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(bootRes.statusCode).toBe(200);
    const boot = bootRes.json();
    expect(boot.consumables[0].usageUnitCostCents).toBe(50);

    // 2. Criar encomenda Arco de Balões R$ 400,00 - R$ 20,00 desc + R$ 40,00 taxa = R$ 420,00, sinal R$ 150,00, custo extra R$ 50,00
    const createRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/custom-orders',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        orderType: 'BALLOON_ARCH',
        customerId: seed.customerId,
        assignedEmployeeId: seed.employeeId,
        sellerEmployeeId: seed.employeeId,
        title: 'Arco Desconstruído Rose Gold Jardim',
        description: 'Arco orgânico 3,2m com balões duplos e flores secas',
        colorsPalette: 'Rose Gold, Branco Areia, Dourado',
        theme: 'Jardim Encantado',
        dimensionsText: '3,2m x 2,4m',
        deliveryMode: 'DELIVERY_MOUNT',
        dueDate: tomorrowIso,
        dueTime: '15:30',
        subtotalCents: 40000,
        discountCents: 2000,
        extraFeeCents: 4000,
        signalPaidCents: 15000,
        paymentMethod: 'PIX',
        accountId: seed.accountId,
        installmentCount: 2,
        extraCostCents: 5000,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const order = createRes.json().customOrder;
    expect(order.code).toBe('ENC-000001');
    expect(order.stage).toBe('RECEIVED');
    expect(order.totalCents).toBe(42000);
    expect(order.signalPaidCents).toBe(15000);
    expect(order.remainingCents).toBe(27000);
    expect(order.financeEntryId).toBeTruthy();

    // 3. Criar segunda encomenda atrasada (dueDate no passado) e verificar alerta de atraso
    const lateRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/custom-orders',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        orderType: 'CAKE_TOPPER',
        customerId: seed.customerId,
        title: 'Topo de Bolo Personalizado 3D',
        description: 'Papel lamicote dourado + nome em camadas',
        dueDate: pastIso,
        dueTime: '10:00',
        subtotalCents: 8000,
      },
    });
    expect(lateRes.statusCode).toBe(201);
    expect(lateRes.json().customOrder.delay.isOverdue).toBe(true);

    // Filtro onlyOverdue retorna apenas o pedido em atraso
    const overdueListRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/custom-orders?onlyOverdue=true',
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(overdueListRes.statusCode).toBe(200);
    expect(overdueListRes.json().customOrders).toHaveLength(1);
    expect(overdueListRes.json().summary.overdueCount).toBe(1);

    // 4. Baixar 100 balões (100 * R$ 0,50 = R$ 50,00) + estornar 20 (ou testar estorno completo)
    const mat1Res = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/custom-orders/${order.id}/materials`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        consumableId: seed.consumableId,
        lotId: seed.lotId,
        quantityUsed: 100,
        notes: 'Base e guirlanda principal',
      },
    });
    expect(mat1Res.statusCode).toBe(201);
    expect(mat1Res.json().material.totalCostCents).toBe(5000);
    expect(mat1Res.json().customOrder.materialCostCents).toBe(5000);
    expect(mat1Res.json().customOrder.totalCostCents).toBe(10000); // 5000 insumos + 5000 extra
    expect(mat1Res.json().customOrder.profitCents).toBe(32000); // 42000 - 10000

    // Baixa adicional de 40 balões (R$ 20,00) e depois estorno dela
    const mat2Res = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/custom-orders/${order.id}/materials`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        consumableId: seed.consumableId,
        lotId: seed.lotId,
        quantityUsed: 40,
      },
    });
    expect(mat2Res.statusCode).toBe(201);
    const mat2Id = mat2Res.json().material.id as string;
    expect(mat2Res.json().customOrder.materialCostCents).toBe(7000);

    // Verifica saldo do estoque (150 - 140 = 10)
    const invBeforeReverse = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/inventory/overview',
      headers: {authorization: `Bearer ${owner.token}`},
    });
    const consBefore = invBeforeReverse
      .json()
      .consumables.find((c: {id: string}) => c.id === seed.consumableId);
    expect(consBefore.currentStockQty).toBe(10);

    // Estornar mat2 -> saldo volta para 50 e materialCost volta para R$ 50,00
    const revRes = await server!.app.inject({
      method: 'DELETE',
      url: `/api/v1/custom-orders/${order.id}/materials/${mat2Id}`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(revRes.statusCode).toBe(200);
    expect(revRes.json().customOrder.materialCostCents).toBe(5000);
    expect(revRes.json().customOrder.profitCents).toBe(32000);

    const invAfterReverse = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/inventory/overview',
      headers: {authorization: `Bearer ${owner.token}`},
    });
    const consAfter = invAfterReverse
      .json()
      .consumables.find((c: {id: string}) => c.id === seed.consumableId);
    expect(consAfter.currentStockQty).toBe(50);

    // 5. Movimentar etapas no Kanban até DELIVERED
    for (const stage of ['IN_PRODUCTION', 'READY', 'DELIVERED'] as const) {
      const mvRes = await server!.app.inject({
        method: 'POST',
        url: `/api/v1/custom-orders/${order.id}/move-stage`,
        headers: {authorization: `Bearer ${owner.token}`},
        payload: {
          toStage: stage,
          ...(stage === 'DELIVERED' ? {deliveredToName: 'Marina Silva'} : {}),
        },
      });
      expect(mvRes.statusCode).toBe(200);
      expect(mvRes.json().customOrder.stage).toBe(stage);
    }

    // 6. Emitir Contrato vinculado + PDFs Recibo e Comprovante de Entrega offline
    const ctrRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/custom-orders/${order.id}/generate-contract`,
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {},
    });
    expect(ctrRes.statusCode).toBe(201);
    expect(ctrRes.json().contract.code).toMatch(/^CTR-/);
    expect(ctrRes.json().contract.contractType).toBe('CUSTOM_SALE');

    const receiptPdf = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/custom-orders/${order.id}/receipt.pdf?kind=RECEIPT`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(receiptPdf.statusCode).toBe(200);
    expect(receiptPdf.headers['content-type']).toContain('application/pdf');
    expect(receiptPdf.body.startsWith('%PDF-1.4')).toBe(true);

    const deliveryPdf = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/custom-orders/${order.id}/receipt.pdf?kind=DELIVERY_PROOF`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(deliveryPdf.statusCode).toBe(200);
    expect(deliveryPdf.body.startsWith('%PDF-1.4')).toBe(true);
  });

  it('integra recebimento de encomenda no Caixa PDV, Agenda, Hoje na Loja, Central Comercial, Histórico do Cliente e valida RBAC', async () => {
    const owner = await setupOwner();
    const caixaToken = await createRoleUserToken(
      owner.token,
      'CAIXA',
      'caixa@zincfestas.local',
      'Operador Caixa',
    );
    const seed = await seedDependencies(owner.token);
    const todayIso = todayIsoDateSP();

    // 1. Cria encomenda de Painel Sublimado R$ 300,00 com sinal de R$ 100,00 -> resta R$ 200,00
    const createRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/custom-orders',
      headers: {authorization: `Bearer ${owner.token}`},
      payload: {
        orderType: 'CUSTOM_PANEL',
        customerId: seed.customerId,
        assignedEmployeeId: seed.employeeId,
        title: 'Painel Sublimado Redondo Tema Safari',
        description: 'Tecido helanca 1,50m com elástico reforçado',
        dueDate: todayIso,
        dueTime: '17:00',
        subtotalCents: 30000,
        signalPaidCents: 10000,
        paymentMethod: 'PIX',
        accountId: seed.accountId,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const orderId = createRes.json().customOrder.id as string;

    // 2. RBAC: CAIXA não possui orders:edit -> recebe 403 ao criar pedido ou mover etapa
    const deniedCreate = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/custom-orders',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        orderType: 'OTHER',
        customerId: seed.customerId,
        title: 'Tentativa sem permissão',
        description: 'Teste RBAC',
        dueDate: todayIso,
        subtotalCents: 5000,
      },
    });
    expect(deniedCreate.statusCode).toBe(403);

    const deniedMove = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/custom-orders/${orderId}/move-stage`,
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {toStage: 'IN_PRODUCTION'},
    });
    expect(deniedMove.statusCode).toBe(403);

    // 3. Integração cross-app: Hoje na Loja, Agenda, Central Comercial e Histórico do Cliente
    const [opRes, agendaRes, centralRes, custHistRes] = await Promise.all([
      server!.app.inject({
        method: 'GET',
        url: '/api/v1/rentals/operational-summary',
        headers: {authorization: `Bearer ${owner.token}`},
      }),
      server!.app.inject({
        method: 'GET',
        url: `/api/v1/rentals/agenda?fromDate=${todayIso}&toDate=${todayIso}`,
        headers: {authorization: `Bearer ${owner.token}`},
      }),
      server!.app.inject({
        method: 'GET',
        url: '/api/v1/commercial/central',
        headers: {authorization: `Bearer ${owner.token}`},
      }),
      server!.app.inject({
        method: 'GET',
        url: `/api/v1/customers/${seed.customerId}/history`,
        headers: {authorization: `Bearer ${owner.token}`},
      }),
    ]);

    expect(opRes.statusCode).toBe(200);
    expect(opRes.json().counts.customOrdersInProduction).toBe(1);
    expect(opRes.json().customOrdersList[0].id).toBe(orderId);

    expect(agendaRes.statusCode).toBe(200);
    const encEvent = agendaRes
      .json()
      .scheduleEvents.find((ev: {eventType: string}) => ev.eventType === 'CUSTOM_ORDER');
    expect(encEvent).toBeDefined();
    expect(encEvent.customOrderId).toBe(orderId);

    expect(centralRes.statusCode).toBe(200);
    expect(centralRes.json().kpis.activeCustomOrdersCount).toBe(1);
    expect(centralRes.json().customOrders[0].id).toBe(orderId);

    expect(custHistRes.statusCode).toBe(200);
    expect(custHistRes.json().summary.customOrdersCount).toBe(1);
    expect(custHistRes.json().customOrders[0].id).toBe(orderId);

    // 4. CAIXA abre gaveta do PDV e recebe os R$ 200,00 restantes da encomenda em dinheiro
    const openPosRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/sessions/open',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        accountId: seed.accountId,
        registerName: 'Caixa Balcão 01',
        openingFloatCents: 10000,
      },
    });
    expect(openPosRes.statusCode).toBe(201);
    const sessionId = openPosRes.json().session.id as string;

    const posBootBefore = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/pos/bootstrap',
      headers: {authorization: `Bearer ${caixaToken}`},
    });
    expect(posBootBefore.statusCode).toBe(200);
    expect(posBootBefore.json().pendingCustomOrders).toHaveLength(1);
    expect(posBootBefore.json().pendingCustomOrders[0].remainingCents).toBe(20000);

    const settlePosRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/pos/settle-custom-order',
      headers: {authorization: `Bearer ${caixaToken}`},
      payload: {
        customOrderId: orderId,
        sessionId,
        notes: 'Quitação na retirada do painel',
        tenders: [{paymentMethod: 'DINHEIRO', amountCents: 20000}],
      },
    });
    expect(settlePosRes.statusCode).toBe(201);
    expect(settlePosRes.json().sale.customOrderId).toBe(orderId);
    expect(settlePosRes.json().customOrder.signalPaidCents).toBe(30000);
    expect(settlePosRes.json().customOrder.remainingCents).toBe(0);

    // Após quitar, não aparece mais em pendingCustomOrders e o detalhe confirma quitação
    const posBootAfter = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/pos/bootstrap',
      headers: {authorization: `Bearer ${caixaToken}`},
    });
    expect(posBootAfter.json().pendingCustomOrders).toHaveLength(0);

    const detailAfter = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/custom-orders/${orderId}`,
      headers: {authorization: `Bearer ${owner.token}`},
    });
    expect(detailAfter.statusCode).toBe(200);
    expect(detailAfter.json().customOrder.remainingCents).toBe(0);
    expect(detailAfter.json().customOrder.posSales).toHaveLength(1);
  });
});
