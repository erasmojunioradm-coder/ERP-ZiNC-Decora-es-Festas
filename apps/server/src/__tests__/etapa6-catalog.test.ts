import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {createZincServer, type ZincServerInstance} from '../app.js';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0XQAAAAASUVORK5CYII=';

describe('@zinc/server - ETAPA 6 (Produtos, Acervo de Locação, Unidades Físicas, Serviços, Kits, Visual e Etiquetas PDF)', () => {
  let tmpDir: string;
  let server: ZincServerInstance | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-etapa6-test-'));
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

  it('cadastra categorias, produtos de venda com variações/barcodes/promoção/fotos, duplica, importa em lote e exporta CSV', async () => {
    const token = await setupOwner();

    // Criar categoria e subcategoria de produto
    const catRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        kind: 'PRODUCT',
        name: 'Balões e Látex',
        codePrefix: 'BAL',
        colorHex: '#7C3AED',
      },
    });
    expect(catRes.statusCode).toBe(201);
    const catId = catRes.json().category.id as string;

    // Cadastrar produto com margem calculada, múltiplos códigos de barras, variação e foto
    const prodRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Balão Metalizado Número 1',
        categoryId: catId,
        unit: 'UNIDADE',
        costCents: 1000,
        marginBps: 5000, // 50% -> R$ 15,00
        promoPriceCents: 1290,
        promoStartAt: '2026-01-01',
        promoEndAt: '2030-12-31',
        minStockQty: 5,
        currentStockQty: 12,
        storeLocation: 'Corredor A - Prateleira 1',
        theme: 'Festa Clássica',
        color: 'Dourado',
        barcodes: ['7891111110001', '7891111110002'],
        variants: [
          {
            sku: 'BAL-NUM1-ROSA',
            color: 'Rosé Gold',
            size: '75cm',
            stockQty: 6,
            minStockQty: 2,
          },
        ],
        photos: [{caption: 'Frente', dataUrl: TINY_PNG_DATA_URL}],
      },
    });
    expect(prodRes.statusCode).toBe(201);
    const createdProduct = prodRes.json().product;
    expect(createdProduct.sku).toBe('PRD-00001');
    expect(createdProduct.salePriceCents).toBe(1500);
    expect(createdProduct.effectivePriceCents).toBe(1290);
    expect(createdProduct.isPromoActive).toBe(true);
    expect(createdProduct.barcodes).toHaveLength(2);
    expect(createdProduct.variants).toHaveLength(1);
    expect(createdProduct.photos).toHaveLength(1);

    // Duplicar produto
    const dupRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/catalog/products/${createdProduct.id}/duplicate`,
      headers: {authorization: `Bearer ${token}`},
    });
    expect(dupRes.statusCode).toBe(201);
    expect(dupRes.json().product.sku).toBe('PRD-00002');
    expect(dupRes.json().product.name).toContain('(Cópia)');

    // Importação em lote
    const importRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products/import',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        rows: [
          {
            rowNumber: 2,
            name: 'Vela Sparkler Dourada',
            barcode: '7892222220001',
            categoryName: 'Velas Especiais',
            cost: '4,00',
            salePrice: '9,90',
            currentStockQty: 25,
            minStockQty: 5,
          },
        ],
      },
    });
    expect(importRes.statusCode).toBe(200);
    expect(importRes.json().importedCount).toBe(1);

    // Exportar CSV
    const exportRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/products/export',
      headers: {authorization: `Bearer ${token}`},
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.body).toContain('Balão Metalizado Número 1');
    expect(exportRes.body).toContain('Vela Sparkler Dourada');

    // Etiquetas PDF de prateleira
    const pdfRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/labels/pdf',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        kind: 'PRODUCT_SHELF',
        productIds: [createdProduct.id],
        copiesPerItem: 2,
      },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.rawPayload.subarray(0, 8).toString('latin1')).toContain('%PDF-1.4');
  });

  it('cadastra acervo de locação com geração sequencial de unidades QR, manutenção, preço por cliente, serviços, kits e reajuste em massa', async () => {
    const token = await setupOwner();

    // Criar categoria de acervo com prefixo ARC
    const catRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: {authorization: `Bearer ${token}`},
      payload: {kind: 'RENTAL', name: 'Arcos e Painéis', codePrefix: 'ARC'},
    });
    expect(catRes.statusCode).toBe(201);
    const rentalCatId = catRes.json().category.id as string;

    // Criar modelo de locação gerando 2 unidades físicas iniciais
    const rentalRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/rentals',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Arco Romano Metal Dourado 2,10m',
        categoryId: rentalCatId,
        dimensions: '2,10m x 1,00m',
        theme: 'Jardim Encantado',
        color: 'Dourado',
        material: 'Ferro',
        costCents: 40000,
        rentalPercentBps: 2500, // 25% -> sugerido 10000 (R$ 100,00)
        replacementValueCents: 45000,
        depositCents: 15000,
        lateFeeDailyCents: 3000,
        prepTurnoverHours: 12,
        initialUnitsCount: 2,
        initialWarehouseLocation: 'Galpão A1',
        photos: [{dataUrl: TINY_PNG_DATA_URL}],
      },
    });
    expect(rentalRes.statusCode).toBe(201);
    const rentalModel = rentalRes.json().rentalModel;
    expect(rentalModel.suggestedDailyPriceCents).toBe(10000);
    expect(rentalModel.dailyPriceCents).toBe(10000);
    expect(rentalModel.units).toHaveLength(2);
    expect(rentalModel.units[0].assetCode).toBe('ARC-0001');
    expect(rentalModel.units[0].qrCodePayload).toBe('ZINC-PAT:ARC-0001');
    expect(rentalModel.units[1].assetCode).toBe('ARC-0002');

    // Colocar ARC-0002 em manutenção com custo de R$ 25,00 e consultar histórico
    const unit2Id = rentalModel.units[1].id as string;
    const patchUnitRes = await server!.app.inject({
      method: 'PATCH',
      url: `/api/v1/catalog/rental-units/${unit2Id}`,
      headers: {authorization: `Bearer ${token}`},
      payload: {
        status: 'MAINTENANCE',
        maintenanceCostCents: 2500,
        notes: 'Retoque de pintura dourada',
      },
    });
    expect(patchUnitRes.statusCode).toBe(200);

    const histRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/catalog/rental-units/${unit2Id}/history`,
      headers: {authorization: `Bearer ${token}`},
    });
    expect(histRes.statusCode).toBe(200);
    expect(histRes.json().totalMaintenanceCostCents).toBe(2500);
    expect(histRes.json().events.length).toBeGreaterThanOrEqual(2);

    // Criar cliente e vincular preço específico para o modelo de locação
    const custRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PF',
        name: 'Decoradora Parceira Ana',
        phones: [{phone: '11988887777', isWhatsapp: true, isPrimary: true}],
      },
    });
    expect(custRes.statusCode).toBe(201);
    const customerId = custRes.json().customer.id as string;

    const custPriceRes = await server!.app.inject({
      method: 'PUT',
      url: `/api/v1/catalog/rentals/${rentalModel.id}/customer-prices`,
      headers: {authorization: `Bearer ${token}`},
      payload: {
        customerId,
        dailyPriceCents: 8000,
        notes: 'Tabela parceira',
      },
    });
    expect(custPriceRes.statusCode).toBe(200);
    expect(custPriceRes.json().customerPrice.dailyPriceCents).toBe(8000);

    // Criar serviço de montagem
    const srvRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/services',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Montagem e Desmontagem no Local',
        serviceType: 'MONTAGEM',
        pricingMode: 'FIXED',
        basePriceCents: 12000,
        estimatedMinutes: 90,
        requiredStaffCount: 2,
      },
    });
    expect(srvRes.statusCode).toBe(201);
    const serviceId = srvRes.json().service.id as string;

    // Criar Kit exigindo 2 unidades do Arco (1 livre e 1 em manutenção -> indisponível)
    const kitRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/kits',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Kit Jardim Encantado Duplo',
        theme: 'Jardim Encantado',
        kitMode: 'COMPLETO',
        promoPriceCents: 28000,
        items: [
          {componentType: 'RENTAL_MODEL', rentalModelId: rentalModel.id, quantity: 2},
          {componentType: 'SERVICE', serviceId, quantity: 1},
        ],
      },
    });
    expect(kitRes.statusCode).toBe(201);
    const kit = kitRes.json().kit;
    expect(kit.regularTotalCents).toBe(32000); // 2 * 10000 + 12000
    expect(kit.promoPriceCents).toBe(28000);
    expect(kit.canAssembleNow).toBe(false);

    // Verificar disponibilidade por data
    const availRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/catalog/kits/${kit.id}/availability?date=2026-08-20`,
      headers: {authorization: `Bearer ${token}`},
    });
    expect(availRes.statusCode).toBe(200);
    expect(availRes.json().allAvailable).toBe(false);
    expect(availRes.json().blockers).toHaveLength(1);

    // Liberar ARC-0002 da manutenção -> kit passa a ficar disponível
    await server!.app.inject({
      method: 'PATCH',
      url: `/api/v1/catalog/rental-units/${unit2Id}`,
      headers: {authorization: `Bearer ${token}`},
      payload: {status: 'AVAILABLE', notes: 'Retoque finalizado'},
    });

    const availAfterRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/catalog/kits/${kit.id}/availability?date=2026-08-20`,
      headers: {authorization: `Bearer ${token}`},
    });
    expect(availAfterRes.statusCode).toBe(200);
    expect(availAfterRes.json().allAvailable).toBe(true);

    // Reajuste em massa (+10%) + Histórico de preços + Catálogo Visual + PDF patrimonial
    const bulkRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/bulk-adjust',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        itemType: 'RENTAL_MODEL',
        ids: [rentalModel.id],
        percentDeltaBps: 1000,
        reason: 'Reajuste anual',
      },
    });
    expect(bulkRes.statusCode).toBe(200);
    expect(bulkRes.json().updatedCount).toBe(1);

    const priceHistRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/price-history',
      headers: {authorization: `Bearer ${token}`},
    });
    expect(priceHistRes.statusCode).toBe(200);
    expect(
      priceHistRes
        .json()
        .items.some((i: {newPriceCents: number}) => i.newPriceCents === 11000),
    ).toBe(true);

    const visualRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/visual?theme=Jardim',
      headers: {authorization: `Bearer ${token}`},
    });
    expect(visualRes.statusCode).toBe(200);
    expect(visualRes.json().total).toBeGreaterThanOrEqual(2);

    const assetPdfRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/labels/pdf',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        kind: 'RENTAL_ASSET',
        rentalUnitIds: rentalModel.units.map((u: {id: string}) => u.id),
      },
    });
    expect(assetPdfRes.statusCode).toBe(200);
    expect(assetPdfRes.rawPayload.subarray(0, 8).toString('latin1')).toContain('%PDF-1.4');
  });

  it('bloqueia criação/edição de catálogo para perfil Vendedor somente leitura (RBAC) e rejeita payload SVG malicioso em fotos', async () => {
    const ownerToken = await setupOwner();

    const sellerRole = await server!.db.prisma.role.findUnique({where: {code: 'VENDEDOR'}});
    expect(sellerRole).toBeTruthy();

    const userRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: 'Vendedora Camila',
        email: 'camila@zincfestas.local',
        password: 'SenhaForte!123',
        roleId: sellerRole!.id,
        mustChangePassword: false,
      },
    });
    expect(userRes.statusCode).toBe(201);

    const loginRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'camila@zincfestas.local',
        password: 'SenhaForte!123',
      },
    });
    expect(loginRes.statusCode).toBe(200);
    const sellerToken = loginRes.json().sessionToken as string;

    // Vendedor pode consultar o catálogo visual
    const readRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/visual',
      headers: {authorization: `Bearer ${sellerToken}`},
    });
    expect(readRes.statusCode).toBe(200);

    // Mas NÃO pode criar ou alterar produtos
    const writeRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: {authorization: `Bearer ${sellerToken}`},
      payload: {name: 'Tentativa não autorizada', salePriceCents: 1000},
    });
    expect(writeRes.statusCode).toBe(403);

    // Dono tentando enviar dataUrl SVG malicioso recebe 400
    const svgRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: 'Produto Foto Inválida',
        salePriceCents: 1000,
        photos: [{dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='}],
      },
    });
    expect(svgRes.statusCode).toBe(400);
  });
});
