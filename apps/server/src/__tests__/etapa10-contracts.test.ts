import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {createZincServer, type ZincServerInstance} from '../app.js';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

describe('@zinc/server - ETAPA 10 (Contratos: Modelos, PDF Offline, Assinatura Tela/Link/Física, Aditivos e Distrato)', () => {
  let tmpDir: string;
  let server: ZincServerInstance | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-etapa10-test-'));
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

  async function seedBase(token: string) {
    const catRentalRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: {authorization: `Bearer ${token}`},
      payload: {kind: 'RENTAL', name: 'Arcos e Estruturas', codePrefix: 'ARC'},
    });
    expect(catRentalRes.statusCode).toBe(201);
    const rentalCatId = catRentalRes.json().category.id as string;

    const modelRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/rentals',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Arco Romano Dourado',
        categoryId: rentalCatId,
        costCents: 35000,
        rentalPercentBps: 3000, // R$ 105,00 diária
        replacementValueCents: 42000,
        depositCents: 15000,
        lateFeeDailyCents: 3500,
        prepTurnoverHours: 6,
        initialUnitsCount: 1, // apenas 1 unidade para testar anti-conflito em aditivo
        initialWarehouseLocation: 'Galpão A1',
        photos: [{dataUrl: TINY_PNG_DATA_URL}],
      },
    });
    expect(modelRes.statusCode).toBe(201);
    const rentalModelId = modelRes.json().rentalModel.id as string;

    const custRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PF',
        name: 'Mariana Festa Eventos',
        document: '52998224725',
        phones: [{phone: '11999887766', isWhatsapp: true, isPrimary: true}],
      },
    });
    expect(custRes.statusCode).toBe(201);
    const customerId = custRes.json().customer.id as string;

    const cust2Res = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PF',
        name: 'Lucas Decoração',
        phones: [{phone: '11977776666', isWhatsapp: true, isPrimary: true}],
      },
    });
    expect(cust2Res.statusCode).toBe(201);
    const customer2Id = cust2Res.json().customer.id as string;

    const accRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/accounts',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Conta Pix ZiNC',
        accountType: 'BANK',
        bankName: 'Banco Inter',
        isDefault: true,
      },
    });
    expect(accRes.statusCode).toBe(201);
    const accountId = accRes.json().account.id as string;

    return {rentalModelId, customerId, customer2Id, accountId};
  }

  it('gerencia modelos/cláusulas com aviso jurídico, emite contrato do orçamento, assina na tela ativando locação + financeiro e gera PDF offline', async () => {
    const ownerToken = await setupOwner();
    const sellerToken = await createRoleUserToken(
      ownerToken,
      'VENDEDOR',
      'vendedora@zincfestas.local',
      'Carla Vendedora',
    );
    const stockistToken = await createRoleUserToken(
      ownerToken,
      'ESTOQUISTA',
      'estoquista@zincfestas.local',
      'Pedro Estoquista',
    );
    const seed = await seedBase(ownerToken);

    // RBAC: estoquista sem permissão contracts:view recebe 403
    const forbiddenRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/contracts',
      headers: {authorization: `Bearer ${stockistToken}`},
    });
    expect(forbiddenRes.statusCode).toBe(403);

    // Templates e cláusulas semeadas + aviso jurídico
    const tplRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/contracts/templates',
      headers: {authorization: `Bearer ${sellerToken}`},
    });
    expect(tplRes.statusCode).toBe(200);
    expect(tplRes.json().legalReviewNotice.toLowerCase()).toContain('advogado');
    expect(tplRes.json().templates.length).toBeGreaterThanOrEqual(2);

    const clausesRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/contracts/clauses',
      headers: {authorization: `Bearer ${sellerToken}`},
    });
    expect(clausesRes.statusCode).toBe(200);
    expect(clausesRes.json().clauses.length).toBeGreaterThanOrEqual(7);

    // Criar cláusula personalizada
    const newClauseRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/contracts/clauses',
      headers: {authorization: `Bearer ${sellerToken}`},
      payload: {
        title: 'Cláusula de Montagem em Altura',
        category: 'GENERAL',
        body: 'Locais sem elevador acima do segundo andar devem ser informados previamente.',
      },
    });
    expect(newClauseRes.statusCode).toBe(201);
    const customClauseId = newClauseRes.json().clause.id as string;

    // Emitir orçamento na Central Comercial e gerar contrato sem redigitar nada
    const quoteRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      headers: {authorization: `Bearer ${sellerToken}`},
      payload: {
        kind: 'RENTAL',
        customerId: seed.customerId,
        customerName: 'Mariana Festa Eventos',
        pickupDate: '2099-08-10',
        pickupTime: '09:00',
        returnDate: '2099-08-11',
        returnTime: '18:00',
        validUntil: '2099-08-09',
        items: [
          {
            itemType: 'RENTAL_MODEL',
            rentalModelId: seed.rentalModelId,
            quantity: 1,
          },
        ],
      },
    });
    expect(quoteRes.statusCode).toBe(201);
    const quoteId = quoteRes.json().quote.id as string;

    const createContractRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/contracts',
      headers: {authorization: `Bearer ${sellerToken}`},
      payload: {
        contractType: 'RENTAL',
        quoteId,
        installmentCount: 2,
        firstDueDate: '2099-08-10',
        paymentMethod: 'PIX',
        extraClauseIds: [customClauseId],
      },
    });
    expect(createContractRes.statusCode).toBe(201);
    const contract = createContractRes.json().contract;
    expect(contract.code).toMatch(/^CTR-/);
    expect(contract.status).toBe('DRAFT');
    expect(contract.totalCents).toBe(10500);
    expect(contract.depositCents).toBe(15000);

    // Histórico do cliente já mostra o contrato emitido
    const historyRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/customers/${seed.customerId}/history`,
      headers: {authorization: `Bearer ${sellerToken}`},
    });
    expect(historyRes.statusCode).toBe(200);
    expect(historyRes.json().summary.contractsCount).toBe(1);
    expect(historyRes.json().contracts[0].id).toBe(contract.id);

    // Assinatura presencial na tela (Canvas PNG): ativa contrato, cria RentalOrder + FinanceEntry
    const signRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/${contract.id}/sign-in-person`,
      headers: {authorization: `Bearer ${sellerToken}`},
      payload: {
        signerName: 'Mariana Festa Eventos',
        signerDocument: '52998224725',
        signatureImageDataUrl: TINY_PNG_DATA_URL,
        signalAccountId: seed.accountId,
        signalPaidNowCents: 3500,
      },
    });
    expect(signRes.statusCode).toBe(200);
    const signedContract = signRes.json().contract;
    expect(signedContract.status).toBe('ACTIVE');
    expect(signedContract.signatureMethod).toBe('SCREEN_PAD');
    expect(signedContract.rentalOrderId).toBeTruthy();
    expect(signedContract.financeEntryId).toBeTruthy();
    expect(signedContract.signedDocumentHash).toBeTruthy();

    // Download PDF 100% offline contém código do contrato e selo de assinatura
    const pdfRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/contracts/${contract.id}/pdf`,
      headers: {authorization: `Bearer ${sellerToken}`},
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.rawPayload.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    expect(pdfRes.rawPayload.toString('latin1')).toContain(contract.code);
  });

  it('suporta link remoto com código de confirmação (bloqueando código errado e replay), aditivo com verificação de conflito e distrato', async () => {
    const ownerToken = await setupOwner();
    const seed = await seedBase(ownerToken);

    // Emitir Contrato 1 direto para Mariana (10 a 11/09/2099)
    const c1Res = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/contracts',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        contractType: 'RENTAL',
        customerId: seed.customerId,
        pickupDate: '2099-09-10',
        pickupTime: '09:00',
        returnDate: '2099-09-11',
        returnTime: '18:00',
        installmentCount: 2,
        firstDueDate: '2099-09-10',
        paymentMethod: 'PIX',
        items: [
          {
            itemType: 'RENTAL_MODEL',
            rentalModelId: seed.rentalModelId,
            quantity: 1,
          },
        ],
      },
    });
    expect(c1Res.statusCode).toBe(201);
    const contract1Id = c1Res.json().contract.id as string;

    // Gerar link de assinatura + código de 8 caracteres
    const sendRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/${contract1Id}/send-for-signature`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {channel: 'WHATSAPP', expiresInDays: 5},
    });
    expect(sendRes.statusCode).toBe(200);
    const {signToken, confirmationCode, whatsappUrl, contract: awaitingContract} = sendRes.json();
    expect(confirmationCode).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    expect(awaitingContract.status).toBe('AWAITING_SIGNATURE');
    expect(whatsappUrl).toContain('https://wa.me/5511999887766?text=');

    // Acesso público GET sem autenticação funciona
    const pubGetRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/public/contracts/${signToken}`,
    });
    expect(pubGetRes.statusCode).toBe(200);
    expect(pubGetRes.json().contract.code).toBe(awaitingContract.code);
    expect(pubGetRes.json().legalReviewNotice.toLowerCase()).toContain('advogado');

    // Código de confirmação errado -> 403
    const badSignRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/public/contracts/${signToken}/sign`,
      payload: {
        confirmationCode: 'ZZZZ9999',
        signerName: 'Mariana Festa Eventos',
        acceptTerms: true,
      },
    });
    expect(badSignRes.statusCode).toBe(403);

    // Código correto -> 200 ACTIVE
    const goodSignRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/public/contracts/${signToken}/sign`,
      payload: {
        confirmationCode,
        signerName: 'Mariana Festa Eventos',
        signerDocument: '52998224725',
        acceptTerms: true,
        signatureImageDataUrl: TINY_PNG_DATA_URL,
      },
    });
    expect(goodSignRes.statusCode).toBe(200);
    expect(goodSignRes.json().ok).toBe(true);
    expect(goodSignRes.json().contract.status).toBe('ACTIVE');

    // Replay do mesmo link após assinatura -> 409
    const replayRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/public/contracts/${signToken}/sign`,
      payload: {
        confirmationCode,
        signerName: 'Mariana Festa Eventos',
        acceptTerms: true,
      },
    });
    expect(replayRes.statusCode).toBe(409);

    // PDF público assinado funciona
    const pubPdfRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/public/contracts/${signToken}/pdf`,
    });
    expect(pubPdfRes.statusCode).toBe(200);
    expect(pubPdfRes.rawPayload.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');

    // Criar Contrato 2 para Lucas ocupando dias 15 a 16/09/2099 usando upload físico
    const c2Res = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/contracts',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        contractType: 'RENTAL',
        customerId: seed.customer2Id,
        pickupDate: '2099-09-15',
        pickupTime: '09:00',
        returnDate: '2099-09-16',
        returnTime: '18:00',
        paymentMethod: 'PIX',
        items: [
          {
            itemType: 'RENTAL_MODEL',
            rentalModelId: seed.rentalModelId,
            quantity: 1,
          },
        ],
      },
    });
    expect(c2Res.statusCode).toBe(201);
    const contract2Id = c2Res.json().contract.id as string;

    // Upload com assinatura binária falsa deve ser bloqueado (400)
    const badUploadRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/${contract2Id}/upload-physical`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        fileName: 'falso.pdf',
        mimeType: 'application/pdf',
        dataBase64: Buffer.from('ESTE_NAO_EH_UM_PDF_REAL_123456').toString('base64'),
      },
    });
    expect(badUploadRes.statusCode).toBe(400);

    // Upload físico válido (PNG assinado) -> ativa contrato 2 e reserva dias 15-16/09
    const validUploadRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/${contract2Id}/upload-physical`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        fileName: 'contrato-lucas-assinado.png',
        mimeType: 'image/png',
        dataBase64: TINY_PNG_DATA_URL,
        signerName: 'Lucas Decoração',
      },
    });
    expect(validUploadRes.statusCode).toBe(200);
    expect(validUploadRes.json().contract.status).toBe('ACTIVE');
    expect(validUploadRes.json().contract.signatureMethod).toBe('PHYSICAL_UPLOAD');

    // Aditivo no Contrato 1 tentando estender até 15/09 (colide com Contrato 2!) -> 409 CONFLICT
    const conflictAddendumRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/${contract1Id}/addenda`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        title: 'Tentativa de Prorrogação Conflitante',
        reason: 'Cliente pediu extensão para dia 15',
        newPickupDate: '2099-09-10',
        newReturnDate: '2099-09-15',
      },
    });
    expect(conflictAddendumRes.statusCode).toBe(409);

    // Aditivo válido no Contrato 1 (estende para 12/09 + adiciona item sob medida + recalcula total/parcelas)
    const validAddendumRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/${contract1Id}/addenda`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        title: 'Inclusão de Painel Sob Medida e Extensão até 12/09',
        reason: 'Solicitação adicional da cliente',
        newPickupDate: '2099-09-10',
        newReturnDate: '2099-09-12',
        serviceFeeCents: 4500,
        depositCents: 20000,
        installmentCount: 3,
      },
    });
    expect(validAddendumRes.statusCode).toBe(201);
    const afterAddendum = validAddendumRes.json().contract;
    expect(afterAddendum.addendaCount).toBe(1);
    expect(afterAddendum.returnDate).toBe('2099-09-12');
    expect(afterAddendum.totalCents).toBe(15000);
    expect(afterAddendum.depositCents).toBe(20000);

    // Conferir histórico detalhado e parcelas recalculadas no detalhe do contrato 1
    const detail1Res = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/contracts/${contract1Id}`,
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    expect(detail1Res.statusCode).toBe(200);
    expect(detail1Res.json().contract.addenda).toHaveLength(1);
    expect(detail1Res.json().contract.versions.length).toBeGreaterThanOrEqual(3);
    expect(detail1Res.json().contract.financeEntry.installments).toHaveLength(3);

    // Distrato do Contrato 2 com multa rescisória e liberação do acervo
    const cancelRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/${contract2Id}/cancel`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        reason: 'Evento cancelado pelo cliente antes da retirada',
        cancellationFeeCents: 5000,
        cancelOpenInstallments: true,
        releaseRentalOrder: true,
      },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().contract.status).toBe('CANCELLED');
    expect(cancelRes.json().contract.cancellationFeeCents).toBe(5000);

    // Após distrato liberando reserva do Contrato 2, prorrogar Contrato 1 para dia 15 agora FUNCIONA!
    const afterCancelAddendumRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/${contract1Id}/addenda`,
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        title: 'Prorrogação após liberação do acervo',
        reason: 'Data liberada após distrato de outro cliente',
        newPickupDate: '2099-09-10',
        newReturnDate: '2099-09-15',
      },
    });
    expect(afterCancelAddendumRes.statusCode).toBe(201);
    expect(afterCancelAddendumRes.json().contract.returnDate).toBe('2099-09-15');
  });
});
