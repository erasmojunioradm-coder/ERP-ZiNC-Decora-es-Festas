import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {createZincServer, type ZincServerInstance} from '../app.js';

describe('@zinc/server - ETAPA 8 (Patrimônio próprio, Estoque separado, Lotes, Contagem, Compras e NF-e)', () => {
  let tmpDir: string;
  let server: ZincServerInstance | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-etapa8-test-'));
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

  async function createEstoquistaToken(ownerToken: string) {
    const rolesRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(rolesRes.statusCode).toBe(200);
    const roles = rolesRes.json().roles as Array<{id: string; name: string}>;
    const estoquistaRole = roles.find((r) => r.name.toUpperCase().includes('ESTOQUISTA'));
    expect(estoquistaRole).toBeDefined();

    const createUser = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: 'Operador Estoque',
        email: 'estoque@zincfestas.local',
        password: 'SenhaForte!123',
        roleId: estoquistaRole!.id,
        mustChangePassword: false,
      },
    });
    expect(createUser.statusCode).toBe(201);

    const loginRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'estoque@zincfestas.local',
        password: 'SenhaForte!123',
      },
    });
    expect(loginRes.statusCode).toBe(200);
    return loginRes.json().sessionToken as string;
  }

  it('controla patrimônio próprio com depreciação, etiquetas QR, inventário físico e bloqueio RBAC de baixa', async () => {
    const ownerToken = await setupOwner();
    const estToken = await createEstoquistaToken(ownerToken);

    // 1. Cadastrar bem patrimonial
    const createRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/fixed-assets',
      headers: {authorization: `Bearer ${estToken}`},
      payload: {
        description: 'Impressora Térmica Elgin i9',
        category: 'IMPRESSORA_PDV',
        brand: 'Elgin',
        modelName: 'i9',
        serialNumber: 'SN-ELGIN-001',
        acquiredAt: '2026-01-01',
        acquisitionCostCents: 120000,
        residualValueCents: 0,
        usefulLifeMonths: 60,
        depreciationMethod: 'LINEAR',
        location: 'Caixa 1',
        conservationState: 'NOVO',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const asset = createRes.json().asset as {id: string; assetCode: string; qrCodePayload: string};
    expect(asset.assetCode).toBe('BEM-0001');
    expect(asset.qrCodePayload).toBe('ZINC-BEM:BEM-0001');

    // 2. Regra anti-duplicação: não permite cadastrar consumível ou produto com código do patrimônio
    const conflictConsumable = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/inventory/consumables',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        sku: 'BEM-0001',
        name: 'Item duplicado proibido',
      },
    });
    expect(conflictConsumable.statusCode).toBe(409);

    // 3. Estoquista não pode fazer baixa/ajuste patrimonial crítico (exige assets:adjust / approvals:manage / Dono)
    const deniedAdjust = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/fixed-assets/${asset.id}/adjust`,
      headers: {authorization: `Bearer ${estToken}`},
      payload: {
        status: 'RETIRED',
        justification: 'Tentativa sem autorização de baixa',
      },
    });
    expect(deniedAdjust.statusCode).toBe(403);

    // 4. Etiquetas PDF e Exportação XLSX/PDF para contador
    const labelsRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/fixed-assets/labels-pdf',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {assetIds: [asset.id]},
    });
    expect(labelsRes.statusCode).toBe(200);
    expect(labelsRes.body.startsWith('%PDF-1.4')).toBe(true);

    const exportPdf = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/fixed-assets/export?format=pdf',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(exportPdf.statusCode).toBe(200);
    expect(exportPdf.body.startsWith('%PDF-1.4')).toBe(true);

    // 5. Inventário físico patrimonial detecta local divergente e bem sem cadastro
    const sessRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/fixed-assets/inventory-sessions',
      headers: {authorization: `Bearer ${estToken}`},
      payload: {
        title: 'Conferência Patrimonial Loja',
        responsibleName: 'Operador Estoque',
      },
    });
    expect(sessRes.statusCode).toBe(201);
    const sessId = sessRes.json().session.id as string;

    // Bipa bem em outro setor -> LOCATION_DIVERGENCE
    const scan1 = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/fixed-assets/inventory-sessions/${sessId}/scan`,
      headers: {authorization: `Bearer ${estToken}`},
      payload: {
        scannedCode: 'ZINC-BEM:BEM-0001',
        foundLocation: 'Balcão 2',
        foundConservation: 'BOM',
      },
    });
    expect(scan1.statusCode).toBe(200);
    expect(scan1.json().item.divergenceType).toBe('LOCATION_DIVERGENCE');

    // Bipa etiqueta não cadastrada -> UNREGISTERED_FOUND
    const scan2 = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/fixed-assets/inventory-sessions/${sessId}/scan`,
      headers: {authorization: `Bearer ${estToken}`},
      payload: {
        scannedCode: 'BEM-DESCONHECIDO',
        foundLocation: 'Depósito',
        foundConservation: 'REGULAR',
      },
    });
    expect(scan2.statusCode).toBe(200);
    expect(scan2.json().item.divergenceType).toBe('UNREGISTERED_FOUND');

    // Aprovação exigida do Dono atualiza localização e estado no cadastro
    const approveRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/fixed-assets/inventory-sessions/${sessId}/approve`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        justification: 'Aprovado ajuste de setor encontrado durante conferência física.',
        applyDivergences: true,
      },
    });
    expect(approveRes.statusCode).toBe(200);

    const detailAfter = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/fixed-assets/${asset.id}`,
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(detailAfter.json().asset.location).toBe('Balcão 2');
  });

  it('separa mercadorias, acervo QR de locação (sem liberar peça alugada) e consumíveis com conversão + lotes', async () => {
    const token = await setupOwner();

    // 1. Produto para venda
    const prodRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        sku: 'BAL-50-ROSA',
        name: 'Balão Rosa Bebê 9 pol',
        unit: 'PACOTE',
        costCents: 1500,
        salePriceCents: 2800,
        minStockQty: 10,
        currentStockQty: 5,
        storeLocation: 'Corredor A',
      },
    });
    expect(prodRes.statusCode).toBe(201);
    const productId = prodRes.json().product.id as string;

    // 2. Consumível com conversão (1 PACOTE = 50 UNIDADE)
    const consRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/inventory/consumables',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Fitilho Branco Rolo',
        unit: 'PACOTE',
        usageUnit: 'UNIDADE',
        conversionFactor: 50,
        costCents: 2000,
        minStockQty: 40,
        reorderPointQty: 60,
        trackLots: true,
        location: 'Bancada Produção',
      },
    });
    expect(consRes.statusCode).toBe(201);
    const consId = consRes.json().consumable.id as string;

    // Entrada de 2 PACOTES no consumível = +100 UNIDADES no saldo de uso
    const movCons = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/inventory/movements',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        itemScope: 'CONSUMABLE',
        consumableId: consId,
        movementType: 'ENTRY',
        quantity: 2,
        consumableInputMode: 'PURCHASE_UNIT',
        reason: 'Entrada inicial de fitilhos',
      },
    });
    expect(movCons.statusCode).toBe(201);
    expect(movCons.json().movement.balanceAfter).toBe(100);

    // 3. Lote vencendo no consumível gera alerta na rota consolidada
    const lotRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/inventory/lots',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        itemScope: 'CONSUMABLE',
        consumableId: consId,
        lotCode: 'LOTE-VENC-01',
        expiresAt: '2026-01-15',
        initialQty: 10,
        addToStock: true,
      },
    });
    expect(lotRes.statusCode).toBe(201);

    const alertsRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/inventory/alerts',
      headers: {authorization: `Bearer ${token}`},
    });
    expect(alertsRes.statusCode).toBe(200);
    expect(alertsRes.json().totals.lowStockCount).toBeGreaterThanOrEqual(1);
    expect(alertsRes.json().totals.lotAlertsCount).toBeGreaterThanOrEqual(1);

    // 4. Inventário cego de mercadorias e acervo com peça RENTED travada
    const modelRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/rentals',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Painel Cilindro Dourado',
        costCents: 35000,
        dailyPriceCents: 12000,
        replacementValueCents: 40000,
        initialUnitsCount: 1,
      },
    });
    expect(modelRes.statusCode).toBe(201);
    const rentalUnit = modelRes.json().rentalModel.units[0] as {id: string; assetCode: string; status: string};

    // Simula peça marcada como RENTED no banco
    await server!.db.prisma.rentalUnit.update({
      where: {id: rentalUnit.id},
      data: {status: 'RENTED'},
    });

    const rentalSess = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/inventory/sessions',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        scope: 'RENTAL_ACERVO',
        title: 'Conferência Acervo Sábado',
        isBlindCount: true,
      },
    });
    expect(rentalSess.statusCode).toBe(201);
    const rSessId = rentalSess.json().session.id as string;

    // Mesmo contando 1 na prateleira, a aprovação NÃO pode mudar RENTED para AVAILABLE
    await server!.app.inject({
      method: 'POST',
      url: `/api/v1/inventory/sessions/${rSessId}/count`,
      headers: {authorization: `Bearer ${token}`},
      payload: {
        itemCode: rentalUnit.assetCode,
        countedQty: 1,
      },
    });

    const appRental = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/inventory/sessions/${rSessId}/approve`,
      headers: {authorization: `Bearer ${token}`},
      payload: {justification: 'Conferência física finalizada'},
    });
    expect(appRental.statusCode).toBe(200);
    expect(appRental.json().session.lines[0].rentalBlockReason).toContain('Bloqueio de segurança');

    const unitReloaded = await server!.db.prisma.rentalUnit.findUnique({where: {id: rentalUnit.id}});
    expect(unitReloaded?.status).toBe('RENTED');

    // E visão separada preserva estoque do produto
    const ovRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/inventory/overview',
      headers: {authorization: `Bearer ${token}`},
    });
    expect(ovRes.statusCode).toBe(200);
    expect(ovRes.json().products.find((p: {id: string}) => p.id === productId)?.currentStockQty).toBe(5);
  });

  it('recebe compras parciais/totais por classificação gerando estoque, peças QR, patrimônio e conta a pagar no Financeiro', async () => {
    const token = await setupOwner();

    // 1. Compra de acervo de locação recebida parcialmente -> gera peças QR + título a pagar
    const orderRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/purchases',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        supplierName: 'Metalúrgica Arcos LTDA',
        classification: 'RENTAL_ASSET_ACQUISITION',
        paymentMethod: 'BOLETO',
        installmentCount: 2,
        items: [
          {
            classification: 'RENTAL_ASSET_ACQUISITION',
            description: 'Suporte Arco Romano 2,20m',
            orderedQty: 3,
            unitCostCents: 20000,
          },
        ],
      },
    });
    expect(orderRes.statusCode).toBe(201);
    const order = orderRes.json().order as {
      id: string;
      code: string;
      items: Array<{id: string}>;
    };

    // Recebimento parcial (2 de 3)
    const partialRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/purchases/${order.id}/receive`,
      headers: {authorization: `Bearer ${token}`},
      payload: {
        invoiceNumber: 'NF-9901',
        generatePayable: true,
        items: [
          {
            purchaseOrderItemId: order.items[0]!.id,
            qtyToReceive: 2,
            targetLocation: 'Galpão B',
          },
        ],
      },
    });
    expect(partialRes.statusCode).toBe(200);
    expect(partialRes.json().order.status).toBe('PARTIALLY_RECEIVED');
    expect(partialRes.json().generatedFinanceEntryId).toBeTruthy();

    const rentalUnits = await server!.db.prisma.rentalUnit.findMany();
    expect(rentalUnits).toHaveLength(2);
    expect(rentalUnits[0]!.qrCodePayload.startsWith('ZINC-PAT:')).toBe(true);

    // 2. Compra direta de patrimônio próprio gera FixedAsset automaticamente
    const fixedPurchaseRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/purchases',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        supplierName: 'Loja de Informática Centro',
        classification: 'FIXED_ASSET',
        receiveImmediately: true,
        items: [
          {
            classification: 'FIXED_ASSET',
            fixedAssetCategory: 'COMPUTADOR_TI',
            description: 'Notebook Caixa ZiNC',
            orderedQty: 1,
            unitCostCents: 350000,
            targetLocation: 'Balcão 1',
          },
        ],
      },
    });
    expect(fixedPurchaseRes.statusCode).toBe(201);
    expect(fixedPurchaseRes.json().order.status).toBe('RECEIVED');

    const assets = await server!.db.prisma.fixedAsset.findMany();
    expect(assets).toHaveLength(1);
    expect(assets[0]!.description).toBe('Notebook Caixa ZiNC');

    // Confirma lançamentos PAYABLE gerados no Financeiro (2 compras = 2 títulos a pagar)
    const payRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/finance/entries?kind=PAYABLE',
      headers: {authorization: `Bearer ${token}`},
    });
    expect(payRes.statusCode).toBe(200);
    expect(payRes.json().entries).toHaveLength(2);
  });
});
