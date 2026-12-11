import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {createZincServer, type ZincServerInstance} from '../app.js';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0XQAAAAASUVORK5CYII=';

describe('@zinc/server - ETAPA 7 (Financeiro base: contas, saldos iniciais, parcelas exatas, juros, baixas, estorno, anexos e transferências)', () => {
  let tmpDir: string;
  let server: ZincServerInstance | null = null;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zinc-etapa7-test-'));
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

  it('mantém centros de custo e plano de contas estruturais sem saldos fictícios e aplica saldos iniciais + importação CSV', async () => {
    const token = await setupOwner();

    const metaRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/finance/metadata',
      headers: {authorization: `Bearer ${token}`},
    });
    expect(metaRes.statusCode).toBe(200);
    const meta = metaRes.json();
    expect(meta.costCenters.map((c: {name: string}) => c.name)).toEqual(
      expect.arrayContaining(['Vendas Loja', 'Locações', 'Encomendas', 'Despesas Administrativas']),
    );
    expect(meta.categories.length).toBeGreaterThanOrEqual(10);
    // Sem saldos ou contas fictícias pré-criadas em produção
    expect(meta.accounts).toEqual([]);

    // Aplicar saldos iniciais (implantação) com 2 contas + 1 título em aberto
    const openRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/opening-balances',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        openingBalanceDate: '2026-06-01',
        accounts: [
          {
            name: 'Gaveta Caixa PDV 01',
            accountType: 'POS_DRAWER',
            initialBalanceCents: 35000,
            isDefault: true,
          },
          {
            name: 'Conta Banco Itaú',
            accountType: 'BANK',
            bankName: 'Itaú',
            initialBalanceCents: 200000,
            isDefault: false,
          },
        ],
        openEntries: [
          {
            kind: 'RECEIVABLE',
            description: 'Contrato antigo Festa 15 anos (saldo)',
            dueDate: '2026-06-15',
            amountCents: 45000,
            paymentMethod: 'BOLETO',
          },
        ],
      },
    });
    expect(openRes.statusCode).toBe(200);
    expect(openRes.json().accounts).toHaveLength(2);
    expect(openRes.json().createdEntries).toHaveLength(1);

    // Importar títulos em aberto via CSV de implantação
    const csvImport = [
      'Tipo;Descricao;Vencimento;Valor;Centro de Custo',
      'PAGAR;Boleto Atacado Balões;20/06/2026;180,50;Vendas Loja',
      'RECEBER;Sinal Decoração Júlia;25/06/2026;320,00;Encomendas',
    ].join('\n');

    const importRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/installments/import',
      headers: {authorization: `Bearer ${token}`},
      payload: {rawText: csvImport, defaultKind: 'RECEIVABLE'},
    });
    expect(importRes.statusCode).toBe(200);
    expect(importRes.json().createdCount).toBe(2);
  });

  it('gera parcelas com rateio exato de centavos, calcula juros/multa, permite baixa parcial, anexo de comprovante, estorno e transferência entre contas', async () => {
    const token = await setupOwner();

    // 1. Criar duas contas da empresa
    const drawerRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/accounts',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Caixa Balcão Principal',
        accountType: 'POS_DRAWER',
        initialBalanceCents: 50000, // R$ 500,00
        openingBalanceDate: '2026-06-01',
        isDefault: true,
      },
    });
    expect(drawerRes.statusCode).toBe(201);
    const drawerId = drawerRes.json().account.id as string;

    const bankRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/accounts',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        name: 'Banco Sicredi ZiNC',
        accountType: 'BANK',
        bankName: 'Sicredi',
        pixKey: 'financeiro@zincfestas.com.br',
        initialBalanceCents: 100000, // R$ 1.000,00
        openingBalanceDate: '2026-06-01',
      },
    });
    expect(bankRes.statusCode).toBe(201);
    const bankId = bankRes.json().account.id as string;

    // 2. Lançar conta a receber em 3x de R$ 100,00 (10.000 centavos) -> [3334, 3333, 3333]
    const entryRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/entries',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        kind: 'RECEIVABLE',
        origin: 'MANUAL',
        description: 'Kit Pegue e Monte Jardim Encantado',
        paymentMethod: 'PIX',
        totalCents: 10000,
        installmentCount: 3,
        recurrence: 'MONTHLY',
        issueDate: '2026-06-01',
        firstDueDate: '2026-06-10',
        lateFeeBps: 200, // 2% multa
        interestRateBpsMonthly: 300, // 3% ao mês (0,1% ao dia)
      },
    });
    expect(entryRes.statusCode).toBe(201);
    const installments = entryRes.json().entry.installments as Array<{
      id: string;
      amountCents: number;
      dueDate: string;
    }>;
    expect(installments.map((i) => i.amountCents)).toEqual([3334, 3333, 3333]);
    const firstInstallmentId = installments[0]!.id;

    // 3. Consultar parcela em atraso (10 dias após 2026-06-10 = 2026-06-20)
    const detailOverdue = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/finance/installments/${firstInstallmentId}?referenceDate=2026-06-20`,
      headers: {authorization: `Bearer ${token}`},
    });
    expect(detailOverdue.statusCode).toBe(200);
    expect(detailOverdue.json().installment.status).toBe('OVERDUE');
    expect(detailOverdue.json().installment.lateCharges.overdueDays).toBe(10);
    expect(detailOverdue.json().installment.lateCharges.lateFeeCents).toBe(67); // 2% de 3334 = 66.68 -> 67
    expect(detailOverdue.json().installment.lateCharges.interestCents).toBe(33); // 1% de 3334 = 33.34 -> 33

    // 4. Registrar baixa PARCIAL de R$ 15,00 (1500 centavos) em 2026-06-20 com cálculo automático de juros/multa
    const partialRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/finance/installments/${firstInstallmentId}/settle`,
      headers: {authorization: `Bearer ${token}`},
      payload: {
        accountId: bankId,
        paymentMethod: 'PIX',
        settledDate: '2026-06-20',
        principalCents: 1500,
        autoCalculateCharges: true,
        notes: 'Entrada parcial via Pix',
      },
    });
    expect(partialRes.statusCode).toBe(201);
    const s1 = partialRes.json().settlement;
    expect(partialRes.json().installment.status).toBe('PARTIAL');
    expect(partialRes.json().installment.paidCents).toBe(1500);
    expect(s1.lateFeeCents).toBe(30); // 2% de 1500
    expect(s1.interestCents).toBe(15); // 1% de 1500
    expect(s1.totalCents).toBe(1545);
    expect(partialRes.json().account.balanceCents).toBe(101545);

    // 5. Anexar comprovante na parcela via /api/v1/attachments
    const attachRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        entityType: 'FINANCE_INSTALLMENT',
        entityId: firstInstallmentId,
        category: 'RECEIPT',
        fileName: 'comprovante-pix-parcial.png',
        mimeType: 'image/png',
        dataBase64: TINY_PNG_DATA_URL,
      },
    });
    expect(attachRes.statusCode).toBe(201);

    const listAttachRes = await server!.app.inject({
      method: 'GET',
      url: `/api/v1/attachments?entityType=FINANCE_INSTALLMENT&entityId=${firstInstallmentId}`,
      headers: {authorization: `Bearer ${token}`},
    });
    expect(listAttachRes.statusCode).toBe(200);
    expect(listAttachRes.json().attachments).toHaveLength(1);

    // 6. Quitar saldo restante (1834 centavos) em data posterior
    const finalSettleRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/finance/installments/${firstInstallmentId}/settle`,
      headers: {authorization: `Bearer ${token}`},
      payload: {
        accountId: bankId,
        paymentMethod: 'PIX',
        settledDate: '2026-06-22',
        principalCents: 1834,
        interestCents: 0,
        lateFeeCents: 0,
        discountCents: 0,
        autoCalculateCharges: false,
      },
    });
    expect(finalSettleRes.statusCode).toBe(201);
    expect(finalSettleRes.json().installment.status).toBe('PAID');
    expect(finalSettleRes.json().account.balanceCents).toBe(103379);

    // 7. Estornar a segunda baixa e conferir restauração exata do saldo bancário e da parcela
    const reverseRes = await server!.app.inject({
      method: 'POST',
      url: `/api/v1/finance/settlements/${finalSettleRes.json().settlement.id}/reverse`,
      headers: {authorization: `Bearer ${token}`},
      payload: {reason: 'Pix duplicado pelo cliente'},
    });
    expect(reverseRes.statusCode).toBe(200);
    expect(reverseRes.json().installment.status).toBe('PARTIAL');
    expect(reverseRes.json().installment.paidCents).toBe(1500);
    expect(reverseRes.json().account.balanceCents).toBe(101545);

    // 8. Lançar Despesa Avulsa já quitada no caixa
    const expenseRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/entries',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        kind: 'PAYABLE',
        origin: 'DESPESA_AVULSA',
        description: 'Compra de sacolas kraft e fitas',
        paymentMethod: 'DINHEIRO',
        totalCents: 8000, // R$ 80,00
        installmentCount: 1,
        recurrence: 'MONTHLY',
        issueDate: '2026-06-20',
        firstDueDate: '2026-06-20',
        settleImmediately: {
          accountId: drawerId,
          settledDate: '2026-06-20',
        },
      },
    });
    expect(expenseRes.statusCode).toBe(201);
    expect(expenseRes.json().entry.installments[0].status).toBe('PAID');

    // 9. Transferência entre contas internas (Gaveta PDV -> Banco Sicredi: R$ 200,00)
    const transferRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/transfers',
      headers: {authorization: `Bearer ${token}`},
      payload: {
        fromAccountId: drawerId,
        toAccountId: bankId,
        amountCents: 20000,
        movementDate: '2026-06-20',
        description: 'Depósito de fechamento do caixa',
      },
    });
    expect(transferRes.statusCode).toBe(201);
    // Gaveta iniciou 50000 - 8000 (despesa) - 20000 (transfer) = 22000
    expect(transferRes.json().fromAccount.balanceCents).toBe(22000);
    // Banco estava 101545 + 20000 = 121545
    expect(transferRes.json().toAccount.balanceCents).toBe(121545);

    // 10. Fluxo de caixa por período (mensal, semanal, anual) exclui transferências e estornos do resultado líquido
    for (const p of ['weekly', 'monthly', 'annual'] as const) {
      const cfRes = await server!.app.inject({
        method: 'GET',
        url: `/api/v1/finance/cash-flow?period=${p}&referenceDate=2026-06-20`,
        headers: {authorization: `Bearer ${token}`},
      });
      expect(cfRes.statusCode).toBe(200);
      const cf = cfRes.json();
      expect(cf.kpis.receivedInflowsCents).toBe(1545);
      expect(cf.kpis.paidOutflowsCents).toBe(8000);
      expect(cf.kpis.netCashResultCents).toBe(1545 - 8000);
      expect(cf.kpis.consolidatedBalanceCents).toBe(22000 + 121545);
      expect(cf.series.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('bloqueia acesso financeiro para usuário sem permissão finance:view / finance:settle (RBAC)', async () => {
    const ownerToken = await setupOwner();

    const rolesRes = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/roles',
      headers: {authorization: `Bearer ${ownerToken}`},
    });
    const estoquista = rolesRes.json().roles.find((r: {code: string}) => r.code === 'ESTOQUISTA');
    expect(estoquista).toBeDefined();

    const createUserRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: {authorization: `Bearer ${ownerToken}`},
      payload: {
        name: 'Estoquista Teste',
        email: 'estoquista@zincfestas.local',
        roleId: estoquista.id,
        password: 'SenhaForte!123',
        mustChangePassword: false,
      },
    });
    expect(createUserRes.statusCode).toBe(201);

    const loginRes = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {email: 'estoquista@zincfestas.local', password: 'SenhaForte!123'},
    });
    expect(loginRes.statusCode).toBe(200);
    const estToken = loginRes.json().sessionToken as string;

    const deniedFlow = await server!.app.inject({
      method: 'GET',
      url: '/api/v1/finance/cash-flow',
      headers: {authorization: `Bearer ${estToken}`},
    });
    expect(deniedFlow.statusCode).toBe(403);

    const deniedCreate = await server!.app.inject({
      method: 'POST',
      url: '/api/v1/finance/entries',
      headers: {authorization: `Bearer ${estToken}`},
      payload: {
        kind: 'PAYABLE',
        description: 'Teste não autorizado',
        totalCents: 1000,
        firstDueDate: '2026-06-20',
      },
    });
    expect(deniedCreate.statusCode).toBe(403);
  });
});
