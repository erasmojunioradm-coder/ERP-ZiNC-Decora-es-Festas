import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {createZincServer, type ZincServerInstance} from '../app.js';

describe('@zinc/server - ETAPA 5 (Clientes, Duplicidade, Fornecedores, Equipe/Comissões, Importação e Anexos)', () => {
  let tmpDir: string;
  let server: ZincServerInstance | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-etapa5-test-'));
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

  it('valida CPF/CNPJ de clientes, detecta duplicidade dentro da mesma loja e permite busca rápida no PDV', async () => {
    const token = await setupOwner();

    // 1. Rejeita CPF inválido
    const invalidCpfRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PF',
        name: 'Cliente Documento Inválido',
        document: '12345678900',
        phones: [{phone: '11999887766', isWhatsapp: true, isPrimary: true}],
      },
    });
    expect(invalidCpfRes.statusCode).toBe(400);
    expect(invalidCpfRes.json().error.code).toBe('INVALID_DOCUMENT');

    // 2. Rejeita CNPJ inválido
    const invalidCnpjRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PJ',
        name: 'Empresa Inválida LTDA',
        document: '11222333000182',
      },
    });
    expect(invalidCnpjRes.statusCode).toBe(400);
    expect(invalidCnpjRes.json().error.code).toBe('INVALID_DOCUMENT');

    // 3. Cadastra cliente PF válido com múltiplos telefones, e-mails e endereços
    const createRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PF',
        name: 'Ana Clara Eventos',
        document: '52998224725',
        rgIe: '12.345.678-9',
        birthDate: '1990-05-20',
        origin: 'Instagram',
        tags: ['VIP', 'Festa Infantil'],
        creditLimitCents: 150000,
        status: 'ACTIVE',
        emails: [{email: 'ana@eventos.local', label: 'Principal', isPrimary: true}],
        phones: [
          {phone: '(11) 98765-4321', label: 'WhatsApp', isWhatsapp: true, isPrimary: true},
          {phone: '(11) 3344-5566', label: 'Recado', isWhatsapp: false, isPrimary: false},
        ],
        addresses: [
          {
            addressType: 'ENTREGA_MONTAGEM',
            zipCode: '01310-100',
            street: 'Rua das Flores',
            number: '250',
            neighborhood: 'Centro',
            city: 'São Paulo',
            state: 'SP',
            referencePoint: 'Salão do térreo',
            isPrimary: true,
          },
        ],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const anaId = createRes.json().customer.id as string;
    expect(createRes.json().customer.phones).toHaveLength(2);
    expect(createRes.json().customer.addresses[0].addressType).toBe('ENTREGA_MONTAGEM');

    // 4. Detecta duplicidade na mesma loja por telefone ou documento e exige confirmação
    const dupRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PF',
        name: 'Ana Clara Segunda Conta',
        document: '529.982.247-25',
        phones: [{phone: '11987654321', isWhatsapp: true, isPrimary: true}],
      },
    });
    expect(dupRes.statusCode).toBe(409);
    expect(dupRes.json().error.details.duplicateMatches).toHaveLength(1);
    expect(dupRes.json().error.details.duplicateMatches[0].matchedByDocument).toBe(true);
    expect(dupRes.json().error.details.duplicateMatches[0].matchedByPhone).toBe(true);

    // Confirmação consciente permite cadastrar mesmo assim
    const forceRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PF',
        name: 'Ana Clara Segunda Conta',
        phones: [{phone: '11987654321', isWhatsapp: true, isPrimary: true}],
        confirmDuplicate: true,
      },
    });
    expect(forceRes.statusCode).toBe(201);

    // 5. Busca rápida PDV por telefone e histórico base do cliente
    const quickSearchRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/customers/quick-search?q=987654321',
      headers: {authorization: `Bearer ${token}`},
    });
    expect(quickSearchRes.statusCode).toBe(200);
    expect(quickSearchRes.json().customers.length).toBeGreaterThanOrEqual(1);

    const historyRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/customers/${anaId}/history`,
      headers: {authorization: `Bearer ${token}`},
    });
    expect(historyRes.statusCode).toBe(200);
    expect(historyRes.json().summary.totalSpentCents).toBe(0);
    expect(historyRes.json().customerId).toBe(anaId);
  });

  it('valida fornecedores, equipe com vínculo CLT/MEI/Diarista e comissões diferenciadas', async () => {
    const token = await setupOwner();

    // Fornecedor com CNPJ inválido -> 400
    const badSupplier = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/suppliers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PJ',
        name: 'Atacadão Balões Fake',
        document: '11222333000100',
      },
    });
    expect(badSupplier.statusCode).toBe(400);

    // Fornecedor válido
    const okSupplier = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/suppliers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PJ',
        name: 'Balões & Magia Atacado LTDA',
        tradeName: 'Balões & Magia',
        document: '11222333000181',
        categories: ['Balões e Gás Hélio', 'Descartáveis e Embalagens'],
        paymentTerms: '28/56 dias no boleto',
        rating: 5,
        leadTimeDays: 3,
        suppliedItemsText: 'Balão 9", cilindro gás hélio, fita arco',
      },
    });
    expect(okSupplier.statusCode).toBe(201);
    expect(okSupplier.json().supplier.rating).toBe(5);
    expect(okSupplier.json().supplier.categories).toContain('Balões e Gás Hélio');

    // Equipe: montador diarista + vendedor com comissões diferenciadas (sem login automático)
    const staffRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/employees',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Lucas Montador e Vendedor',
        cpf: '11144477735',
        phone: '11991234567',
        staffRole: 'MONTADOR_PAINEL_ARCO',
        employmentType: 'MEI',
        dailyRateCents: 22000,
        availabilitySummary: 'Sex/Sáb/Dom integral e feriados',
        isSeller: true,
        commissionSaleBps: 300,
        commissionRentalBps: 500,
        commissionOrderBps: 750,
      },
    });
    expect(staffRes.statusCode).toBe(201);
    const createdStaff = staffRes.json().employee;
    expect(createdStaff.employmentType).toBe('MEI');
    expect(createdStaff.dailyRateCents).toBe(22000);
    expect(createdStaff.isSeller).toBe(true);
    expect(createdStaff.commissionSaleBps).toBe(300);
    expect(createdStaff.commissionRentalBps).toBe(500);
    expect(createdStaff.commissionOrderBps).toBe(750);

    // Verifica que nenhum usuário foi criado automaticamente para o membro da equipe
    const usersRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${token}`},
    });
    expect(usersRes.json().users).toHaveLength(1);
  });

  it('executa importação em lote de clientes e fornecedores com relatório de erros e exportação CSV', async () => {
    const token = await setupOwner();

    const importCustomersRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers/import',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        skipDuplicates: true,
        rows: [
          {
            rowNumber: 1,
            personType: 'PF',
            name: 'Beatriz Importada',
            document: '52998224725',
            phone: '11977771111',
            email: 'beatriz@teste.local',
            creditLimit: '500,00',
          },
          {
            rowNumber: 2,
            personType: 'PF',
            name: 'Cliente CPF Quebrado',
            document: '99999999999',
            phone: '11977772222',
          },
          {
            rowNumber: 3,
            personType: 'PF',
            name: 'Beatriz Duplicada na Planilha',
            document: '52998224725',
            phone: '11977773333',
          },
        ],
      },
    });

    expect(importCustomersRes.statusCode).toBe(200);
    const body = importCustomersRes.json();
    expect(body.importedCount).toBe(1);
    expect(body.errorCount).toBe(2);
    expect(body.skippedDuplicates).toBe(1);
    expect(body.errors[0].reason).toContain('CPF inválido');
    expect(body.errors[1].reason).toContain('Duplicidade detectada nesta empresa');

    const exportRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/customers/export.csv',
      headers: {authorization: `Bearer ${token}`},
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.headers['content-type']).toContain('text/csv');
    expect(exportRes.body).toContain('Beatriz Importada');

    const importSuppliersRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/suppliers/import',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        skipDuplicates: true,
        rows: [
          {
            rowNumber: 1,
            personType: 'PJ',
            name: 'Painéis MDF Real LTDA',
            document: '11222333000181',
            categories: 'Painéis, Estruturas e Móveis',
            rating: 5,
          },
          {
            rowNumber: 2,
            personType: 'PJ',
            name: 'Fornecedor Sem CNPJ Valido',
            document: '11222333000199',
          },
        ],
      },
    });
    expect(importSuppliersRes.statusCode).toBe(200);
    expect(importSuppliersRes.json().importedCount).toBe(1);
    expect(importSuppliersRes.json().errorCount).toBe(1);
  });

  it('armazena anexos genéricos (PNG e PDF) validando magic bytes, miniatura, download e exclusão', async () => {
    const token = await setupOwner();

    // Cria um cliente para vincular o anexo
    const customerRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        personType: 'PF',
        name: 'Cliente Com Anexos',
        phones: [{phone: '11966665555', isWhatsapp: true, isPrimary: true}],
      },
    });
    const customerId = customerRes.json().customer.id as string;

    // 1. Rejeita arquivo falsificado (diz ser PNG mas tem texto puro)
    const spoofedRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        entityType: 'CUSTOMER',
        entityId: customerId,
        category: 'DOCUMENT',
        fileName: 'falso.png',
        mimeType: 'image/png',
        dataBase64: Buffer.from('ISTO_NAO_EH_UM_PNG_VALIDO').toString('base64'),
      },
    });
    expect(spoofedRes.statusCode).toBe(400);

    // 2. Aceita PNG válido com magic bytes corretos + miniatura
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    const uploadPng = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        entityType: 'CUSTOMER',
        entityId: customerId,
        category: 'DELIVERY_RETURN_PHOTO',
        fileName: 'entrega-festa.png',
        mimeType: 'image/png',
        dataBase64: validPng.toString('base64'),
        thumbnailDataUrl: 'data:image/jpeg;base64,thumbdemo',
      },
    });
    expect(uploadPng.statusCode).toBe(201);
    const pngAttachmentId = uploadPng.json().attachment.id as string;

    // 3. Aceita PDF válido
    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
    const uploadPdf = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        entityType: 'CUSTOMER',
        entityId: customerId,
        category: 'RECEIPT',
        fileName: 'comprovante-pix.pdf',
        mimeType: 'application/pdf',
        dataBase64: validPdf.toString('base64'),
      },
    });
    expect(uploadPdf.statusCode).toBe(201);

    // 4. Lista os anexos do cliente
    const listRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/attachments?entityType=CUSTOMER&entityId=${customerId}`,
      headers: {authorization: `Bearer ${token}`},
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().attachments).toHaveLength(2);

    // 5. Baixa conteúdo binário com X-Content-Type-Options: nosniff
    const contentRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/attachments/${pngAttachmentId}/content`,
      headers: {authorization: `Bearer ${token}`},
    });
    expect(contentRes.statusCode).toBe(200);
    expect(contentRes.headers['x-content-type-options']).toBe('nosniff');
    expect(contentRes.headers['content-type']).toContain('image/png');
    expect(contentRes.rawPayload.subarray(0, 4).equals(validPng.subarray(0, 4))).toBe(true);

    // 6. Exclui o anexo e remove o registro
    const delRes = await server!.app.inject({
      method: 'DELETE',
      url: `/api/v1/attachments/${pngAttachmentId}`,
      headers: {authorization: `Bearer ${token}`},
    });
    expect(delRes.statusCode).toBe(200);

    const afterList = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/attachments?entityType=CUSTOMER&entityId=${customerId}`,
      headers: {authorization: `Bearer ${token}`},
    });
    expect(afterList.json().attachments).toHaveLength(1);
  });
});
