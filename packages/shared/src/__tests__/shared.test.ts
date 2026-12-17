import {describe, expect, it} from 'vitest';
import {
  allocateCents,
  AppError,
  applyPercentAdjustmentCents,
  buildDeterministicFiscalAccessKey,
  buildEscPosCashDrawerKickBytes,
  buildEscPosReceiptCommands,
  buildFiscalXmlPreview,
  buildPixBrCodePayload,
  buildRentalQrPayload,
  buildWhatsAppContractSignUrl,
  buildWhatsAppPosReceiptUrl,
  buildWhatsAppQuoteUrl,
  calculateAssetDepreciation,
  calculateCardTerminalFee,
  calculateCashClosingDiffs,
  calculateFiscalDocumentTotals,
  calculateLateChargesCents,
  calculateLateReturnFeeCents,
  calculateMarginBpsFromPrices,
  calculateMod11Digit,
  calculateOverdueDays,
  calculatePosCartTotals,
  calculatePosPaymentSummary,
  calculateRentalPeriodDays,
  calculateRentalPeriodUnitPriceCents,
  calculateReorderSuggestion,
  calculateServiceEstimateCents,
  calculateSuggestedRentalPriceCents,
  calculateSuggestedSalePriceCents,
  computeAbcClassification,
  computeRentalWindowMs,
  CONTRACT_LEGAL_REVIEW_NOTICE,
  DIAGNOSTIC_COPY_HEADER,
  doRentalWindowsOverlap,
  encodeCode128Pattern,
  ERROR_CATALOG,
  ErrorCode,
  evaluateFixedAssetAlerts,
  evaluateLotExpiration,
  formatBRL,
  formatBpsPercent,
  formatCNPJ,
  formatCPF,
  formatDateBR,
  formatDateTimeBR,
  formatDiagnosticReportMarkdown,
  formatPhoneBR,
  formatRentalAssetCode,
  formatContractItemsBlock,
  generateContractPdfBytes,
  generateCsvText,
  generateFiscalDanfeAuxPdfBytes,
  generateInstallmentDueDates,
  generateInstallmentSchedule,
  generateLabelsPdfBytes,
  generatePixChargeReceiptPdfBytes,
  generatePosReceiptPdfBytes,
  generatePosReportPdfBytes,
  generateQrMatrix,
  generateQuotePdfBytes,
  generateTabularReportPdfBytes,
  generateXlsxBytes,
  getEffectiveProductPriceCents,
  INITIAL_CONTRACT_CLAUSES,
  INITIAL_CONTRACT_TEMPLATES,
  INITIAL_COST_CENTERS,
  INITIAL_FINANCE_CATEGORIES,
  interpolateContractTemplate,
  isValidCNPJ,
  isValidCPF,
  isValidCpfOrCnpj,
  ManualPaymentProvider,
  normalizeCategoryPrefix,
  normalizePhoneDigits,
  parseBRLToCents,
  parseCsvText,
  parseNfeXml,
  parsePercentToBps,
  parsePosScanInput,
  parseXlsxBytes,
  isSensitiveKeyName,
  sanitizeDiagnosticData,
  sanitizeDiagnosticText,
  sanitizeRequestBodyForDiagnostic,
  shiftIsoDateDays,
  splitInstallmentsCents,
  sumCents,
  TERMINAL_PROVIDER_PRESETS,
  toUTCISO,
  verifyPixBrCodeCrc,
} from '../index.js';

describe('@zinc/shared - dinheiro em centavos', () => {
  it('formata e converte valores BRL em centavos inteiros', () => {
    expect(formatBRL(0)).toContain('0,00');
    expect(formatBRL(123456)).toContain('1.234,56');
    expect(parseBRLToCents('R$ 1.234,56')).toBe(123456);
    expect(parseBRLToCents('49,90')).toBe(4990);
    expect(parseBRLToCents(19.99)).toBe(1999);
    expect(sumCents([100, 250, 50])).toBe(400);
  });

  it('rateia centavos com soma exata mesmo em divisões inexatas', () => {
    const parts = allocateCents(100, [1, 1, 1]);
    expect(parts).toEqual([34, 33, 33]);
    expect(sumCents(parts)).toBe(100);

    const weighted = allocateCents(1000, [10, 20, 70]);
    expect(weighted).toEqual([100, 200, 700]);
    expect(sumCents(weighted)).toBe(1000);

    const installments = splitInstallmentsCents(10000, 3);
    expect(installments).toEqual([3334, 3333, 3333]);
    expect(sumCents(installments)).toBe(10000);
  });

  it('rejeita valores não inteiros ou inválidos', () => {
    expect(() => formatBRL(10.5)).toThrow(RangeError);
    expect(() => allocateCents(100, [0, 0])).toThrow(RangeError);
  });
});

describe('@zinc/shared - CPF e CNPJ', () => {
  it('valida e formata CPFs válidos e rejeita inválidos', () => {
    expect(isValidCPF('52998224725')).toBe(true);
    expect(isValidCPF('529.982.247-25')).toBe(true);
    expect(isValidCPF('11111111111')).toBe(false);
    expect(isValidCPF('52998224726')).toBe(false);
    expect(formatCPF('52998224725')).toBe('529.982.247-25');
  });

  it('valida e formata CNPJs válidos e rejeita inválidos', () => {
    expect(isValidCNPJ('11222333000181')).toBe(true);
    expect(isValidCNPJ('11.222.333/0001-81')).toBe(true);
    expect(isValidCNPJ('00000000000000')).toBe(false);
    expect(isValidCNPJ('11222333000182')).toBe(false);
    expect(formatCNPJ('11222333000181')).toBe('11.222.333/0001-81');
    expect(isValidCpfOrCnpj('11.222.333/0001-81')).toBe(true);
    expect(isValidCpfOrCnpj('12345')).toBe(false);
  });
});

describe('@zinc/shared - datas e erros padrão', () => {
  it('converte UTC e formata em America/Sao_Paulo', () => {
    const iso = toUTCISO('2026-06-15T15:30:00.000Z');
    expect(iso).toBe('2026-06-15T15:30:00.000Z');
    expect(formatDateBR(iso)).toBe('15/06/2026');
    expect(formatDateTimeBR(iso)).toBe('15/06/2026 12:30');
  });

  it('serializa AppError no formato padrão da API e possui catálogo completo de códigos', () => {
    const err = new AppError({
      code: ErrorCode.INVALID_DOCUMENT,
      message: 'CNPJ inválido.',
      details: {field: 'cnpj'},
    });
    expect(err.statusCode).toBe(400);
    expect(err.toJSON('req-123')).toEqual({
      error: {
        code: ErrorCode.INVALID_DOCUMENT,
        message: 'CNPJ inválido.',
        requestId: 'req-123',
        details: {field: 'cnpj'},
      },
    });

    for (const code of Object.values(ErrorCode)) {
      expect(ERROR_CATALOG[code]).toBeDefined();
      expect(ERROR_CATALOG[code].userMessage.length).toBeGreaterThan(5);
    }
  });
});

describe('@zinc/shared - ETAPA 4 sanitização e formato do relatório de IA', () => {
  it('mascara CPF, CNPJ, e-mail, telefone, senha, token, cookie, autorização e número de cartão', () => {
    const raw = [
      'Cliente CPF 529.982.247-25 CNPJ 11.222.333/0001-81',
      'Email maria.silva@zincfestas.com.br fone (11) 98765-4321',
      'Authorization: Bearer segredoSuperSecreto123',
      'Cookie: zinc_session=tokensecretoabc',
      '{"password":"MinhaSenha123","pin":"4321"}',
      'Cartão 4532 1111 2222 9876 código ZINC-AB12-CD34',
    ].join(' | ');

    const clean = sanitizeDiagnosticText(raw);

    expect(clean).not.toContain('529.982.247-25');
    expect(clean).toContain('***.***.***-25');
    expect(clean).not.toContain('11.222.333/0001-81');
    expect(clean).toContain('**.***.***/****-81');
    expect(clean).not.toContain('maria.silva@zincfestas.com.br');
    expect(clean).toContain('m***@zincfestas.com.br');
    expect(clean).not.toContain('98765-4321');
    expect(clean).toContain('(**) *****-4321');
    expect(clean).not.toContain('segredoSuperSecreto123');
    expect(clean).not.toContain('tokensecretoabc');
    expect(clean).not.toContain('MinhaSenha123');
    expect(clean).not.toContain('"4321"');
    expect(clean).not.toContain('4532 1111 2222 9876');
    expect(clean).toContain('**** **** **** 9876');
    expect(clean).not.toContain('ZINC-AB12-CD34');
  });

  it('filtra campos permitidos no corpo da requisição e formata relatório Markdown completo', () => {
    const sanitizedBody = sanitizeRequestBodyForDiagnostic({
      name: 'Caixa Central',
      password: 'segredo-nao-pode-vazar',
      cpf: '529.982.247-25',
      campoDesconhecido: 'omitir-isto',
    });

    expect(sanitizedBody).toEqual({
      name: 'Caixa Central',
      password: '[PROTEGIDO]',
      cpf: '[PROTEGIDO]',
      campoDesconhecido: '[OMITIDO]',
    });

    const report = formatDiagnosticReportMarkdown({
      appVersion: '0.1.0',
      schemaVersion: '0003_etapa4_diagnostics',
      companyName: 'ZiNC Decorações & Festas',
      screen: 'Caixa PDV',
      route: '/pdv',
      userAction: 'Fechar venda rápida',
      os: 'Linux 6.8',
      mode: 'desktop-servidor',
      request: {
        method: 'POST',
        path: '/api/v1/sales',
        status: 500,
        code: 'INTERNAL_ERROR',
        requestId: 'req-abc-999',
        body: {name: 'Teste', password: '123'},
      },
      technicalMessage: 'Erro ao gravar venda para 529.982.247-25',
      serverStackOmittedReason: 'Perfil sem permissão diagnostics:view',
      breadcrumbs: [
        {
          at: '2026-06-15T15:30:00.000Z',
          kind: 'action',
          message: 'Clicou em Finalizar',
          requestId: 'req-abc-999',
        },
      ],
    });

    expect(report.startsWith(DIAGNOSTIC_COPY_HEADER)).toBe(true);
    expect(report).toContain('req-abc-999');
    expect(report).toContain('ZiNC Decorações & Festas');
    expect(report).toContain('Pilha do servidor omitida');
    expect(report).not.toContain('529.982.247-25');
  });
});

describe('@zinc/shared - ETAPA 5 pessoas, comissões e planilhas Excel/CSV', () => {
  it('formata telefones brasileiros e converte percentuais de comissão em pontos-base (bps)', () => {
    expect(normalizePhoneDigits('(11) 99876-5432')).toBe('11998765432');
    expect(formatPhoneBR('11998765432')).toBe('(11) 99876-5432');
    expect(formatPhoneBR('1132145678')).toBe('(11) 3214-5678');

    expect(parsePercentToBps('3,5')).toBe(350);
    expect(parsePercentToBps('2.75%')).toBe(275);
    expect(formatBpsPercent(350)).toBe('3,50%');
    expect(formatBpsPercent(500)).toBe('5,00%');
  });

  it('gera e lê planilhas CSV (BOM + ponto-e-vírgula) e Excel .xlsx reais sem depender do DOM', () => {
    const headers = ['Nome', 'Documento', 'Telefone', 'Observação'];
    const rows = [
      ['Maria Festas Ltda', '11.222.333/0001-81', '(11) 99999-1111', 'Cliente VIP; entrega manhã'],
      ['João Silva', '529.982.247-25', '(11) 98888-2222', 'Preferência arcos orgânicos'],
    ];

    const csv = generateCsvText(headers, rows);
    const parsedCsv = parseCsvText(csv);
    expect(parsedCsv.headers).toEqual(headers);
    expect(parsedCsv.rows).toHaveLength(2);
    expect(parsedCsv.rows[0]!['Nome']).toBe('Maria Festas Ltda');
    expect(parsedCsv.rows[0]!['Observação']).toBe('Cliente VIP; entrega manhã');

    const xlsxBytes = generateXlsxBytes('Clientes ZiNC', headers, rows);
    expect(xlsxBytes[0]).toBe(0x50); // 'P'
    expect(xlsxBytes[1]).toBe(0x4b); // 'K'
    const parsedXlsx = parseXlsxBytes(xlsxBytes);
    expect(parsedXlsx.headers).toEqual(headers);
    expect(parsedXlsx.rows).toHaveLength(2);
    expect(parsedXlsx.rows[1]!['Nome']).toBe('João Silva');
    expect(parsedXlsx.rows[1]!['Documento']).toBe('529.982.247-25');
  });

  it('neutraliza injeção de fórmulas em exportações CSV mantendo números negativos válidos', () => {
    const csv = generateCsvText(
      ['Nome', 'Observação', 'Saldo'],
      [['=cmd|calc', '+2+3', '-150,00'], ['@SUM(1,2)', '-calc()', '-42']],
    );
    expect(csv).toContain("'=cmd|calc");
    expect(csv).toContain("'+2+3");
    expect(csv).toContain("'@SUM(1,2)");
    expect(csv).toContain("'-calc()");
    expect(csv).toContain(';-150,00');
    expect(csv).toContain(';-42');
  });
});

describe('@zinc/shared - ETAPA 6 catálogo, locação, serviços, código de barras e PDF', () => {
  it('calcula margem, diária sugerida de locação, reajuste em massa e vigência promocional', () => {
    expect(calculateSuggestedSalePriceCents(1000, 5000)).toBe(1500);
    expect(calculateMarginBpsFromPrices(1000, 1500)).toBe(5000);
    expect(calculateSuggestedRentalPriceCents(30000, 3000)).toBe(9000);
    expect(applyPercentAdjustmentCents(5000, 1000)).toBe(5500);
    expect(applyPercentAdjustmentCents(5000, -1000)).toBe(4500);

    const active = getEffectiveProductPriceCents(
      {
        salePriceCents: 2500,
        promoPriceCents: 1990,
        promoStartAt: '2026-01-01T00:00:00.000Z',
        promoEndAt: '2026-12-31T23:59:59.000Z',
      },
      new Date('2026-06-15T12:00:00.000Z'),
    );
    expect(active).toEqual({effectivePriceCents: 1990, isPromoActive: true});

    const expired = getEffectiveProductPriceCents(
      {
        salePriceCents: 2500,
        promoPriceCents: 1990,
        promoStartAt: '2025-01-01T00:00:00.000Z',
        promoEndAt: '2025-12-31T23:59:59.000Z',
      },
      new Date('2026-06-15T12:00:00.000Z'),
    );
    expect(expired).toEqual({effectivePriceCents: 2500, isPromoActive: false});
  });

  it('formata códigos patrimoniais, estima serviços e gera PDF 1.4 offline com Code 128 e QR Code', () => {
    expect(normalizeCategoryPrefix('Arcos e Painéis')).toBe('ARCO');
    expect(formatRentalAssetCode('ARC', 7)).toBe('ARC-0007');
    expect(buildRentalQrPayload('arc-0007')).toBe('ZINC-PAT:ARC-0007');

    expect(
      calculateServiceEstimateCents(
        {
          pricingMode: 'DISTANCE',
          basePriceCents: 3000,
          unitPriceCents: 500,
          distanceRules: [{label: 'Centro', maxKm: 5, priceCents: 4500}],
        },
        {neighborhood: 'Centro'},
      ),
    ).toBe(4500);

    const code128 = encodeCode128Pattern('7891234560001');
    expect(code128.totalModules).toBeGreaterThan(40);
    const qr = generateQrMatrix('ZINC-PAT:ARC-0001');
    expect(qr.size).toBeGreaterThanOrEqual(21);

    const pdf = generateLabelsPdfBytes([
      {
        kind: 'RENTAL_ASSET',
        code: 'ARC-0001',
        qrValue: 'ZINC-PAT:ARC-0001',
        title: 'Arco Romano Dourado 2,10m',
        priceCents: 9000,
        priceLabel: 'Diária',
        location: 'Galpão A1',
        companyName: 'ZiNC Decorações & Festas',
      },
    ]);
    const header = new TextDecoder().decode(pdf.slice(0, 8));
    expect(header.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.length).toBeGreaterThan(600);
  });
});

describe('@zinc/shared - ETAPA 7 financeiro base (parcelas exatas, recorrências, juros e multa)', () => {
  it('gera cronograma de parcelas com rateio exato em centavos e ajuste de fim de mês', () => {
    const schedule = generateInstallmentSchedule({
      totalCents: 10000,
      count: 3,
      firstDueDate: '2026-01-31',
      recurrence: 'MONTHLY',
    });

    expect(schedule).toEqual([
      {installmentNumber: 1, totalInstallments: 3, dueDate: '2026-01-31', amountCents: 3334},
      {installmentNumber: 2, totalInstallments: 3, dueDate: '2026-02-28', amountCents: 3333},
      {installmentNumber: 3, totalInstallments: 3, dueDate: '2026-03-31', amountCents: 3333},
    ]);
    expect(sumCents(schedule.map((s) => s.amountCents))).toBe(10000);

    expect(generateInstallmentDueDates('2026-05-01', 3, 'BIWEEKLY')).toEqual([
      '2026-05-01',
      '2026-05-16',
      '2026-05-31',
    ]);
    expect(generateInstallmentDueDates('2026-05-01', 3, 'WEEKLY')).toEqual([
      '2026-05-01',
      '2026-05-08',
      '2026-05-15',
    ]);
  });

  it('calcula dias em atraso, multa e juros proporcionais em centavos', () => {
    expect(calculateOverdueDays('2026-06-10', '2026-06-10')).toBe(0);
    expect(calculateOverdueDays('2026-06-10', '2026-06-20')).toBe(10);

    const onTime = calculateLateChargesCents({
      principalRemainingCents: 10000,
      dueDate: '2026-06-15',
      referenceDate: '2026-06-15',
      lateFeeBps: 200,
      interestRateBpsMonthly: 300,
    });
    expect(onTime).toEqual({
      overdueDays: 0,
      principalRemainingCents: 10000,
      lateFeeCents: 0,
      interestCents: 0,
      totalDueCents: 10000,
    });

    // R$ 100,00 com 10 dias de atraso, multa 2% (200 bps = R$ 2,00) + juros 3%/mês (300 bps * 10/30 = 1% = R$ 1,00)
    const overdue = calculateLateChargesCents({
      principalRemainingCents: 10000,
      dueDate: '2026-06-10',
      referenceDate: '2026-06-20',
      lateFeeBps: 200,
      interestRateBpsMonthly: 300,
    });
    expect(overdue).toEqual({
      overdueDays: 10,
      principalRemainingCents: 10000,
      lateFeeCents: 200,
      interestCents: 100,
      totalDueCents: 10300,
    });
  });

  it('possui centros de custo e plano de contas estruturais iniciais', () => {
    expect(INITIAL_COST_CENTERS.map((c) => c.name)).toEqual([
      'Vendas Loja',
      'Locações',
      'Encomendas',
      'Despesas Administrativas',
    ]);
    expect(INITIAL_FINANCE_CATEGORIES.some((c) => c.type === 'REVENUE')).toBe(true);
    expect(INITIAL_FINANCE_CATEGORIES.some((c) => c.type === 'EXPENSE')).toBe(true);
  });
});

describe('@zinc/shared - ETAPA 8 patrimônio, depreciação, lotes, ABC, NF-e e relatórios PDF', () => {
  it('calcula depreciação linear, acelerada e sem depreciação com memória de cálculo demonstrativa', () => {
    const linear = calculateAssetDepreciation(
      {
        acquisitionCostCents: 120000,
        residualValueCents: 20000,
        usefulLifeMonths: 50,
        depreciationMethod: 'LINEAR',
        acquiredAt: '2026-01-01',
      },
      '2026-05-01',
    );
    expect(linear.depreciableBaseCents).toBe(100000);
    expect(linear.monthsElapsed).toBe(5);
    expect(linear.monthlyQuotaCents).toBe(2000);
    expect(linear.accumulatedDepreciationCents).toBe(10000);
    expect(linear.bookValueCents).toBe(110000);
    expect(linear.memorySteps.length).toBeGreaterThanOrEqual(5);
    expect(linear.accountingNotice).toContain('contador responsável');

    const accelerated = calculateAssetDepreciation(
      {
        acquisitionCostCents: 120000,
        residualValueCents: 20000,
        usefulLifeMonths: 50,
        depreciationMethod: 'ACCELERATED',
        acquiredAt: '2026-01-01',
      },
      '2026-05-01',
    );
    expect(accelerated.monthlyQuotaCents).toBe(3000);
    expect(accelerated.accumulatedDepreciationCents).toBe(15000);

    const none = calculateAssetDepreciation(
      {
        acquisitionCostCents: 50000,
        depreciationMethod: 'NONE',
        acquiredAt: '2026-01-01',
      },
      '2026-05-01',
    );
    expect(none.accumulatedDepreciationCents).toBe(0);
    expect(none.bookValueCents).toBe(50000);
  });

  it('avalia alertas de patrimônio, validade de lotes, reposição mínima e curva ABC', () => {
    const alerts = evaluateFixedAssetAlerts(
      {
        status: 'MAINTENANCE',
        warrantyUntil: '2026-06-20',
        insuranceExpiresAt: '2026-06-05',
        nextReviewDate: '2026-06-01',
      },
      '2026-06-10',
    );
    expect(alerts.map((a) => a.kind)).toEqual(
      expect.arrayContaining(['MAINTENANCE', 'WARRANTY', 'INSURANCE', 'REVIEW']),
    );

    expect(evaluateLotExpiration('2026-06-01', '2026-06-10').status).toBe('EXPIRED');
    expect(evaluateLotExpiration('2026-06-25', '2026-06-10', 30).status).toBe('EXPIRING_SOON');
    expect(evaluateLotExpiration('2026-10-10', '2026-06-10', 30).status).toBe('OK');

    const reorder = calculateReorderSuggestion({
      currentQty: 8,
      minQty: 10,
      reorderPointQty: 12,
      targetMaxQty: 30,
    });
    expect(reorder.needsReorder).toBe(true);
    expect(reorder.suggestedOrderQty).toBe(22);

    const abc = computeAbcClassification([
      {id: '1', valueCents: 80000},
      {id: '2', valueCents: 15000},
      {id: '3', valueCents: 5000},
    ]);
    expect(abc.find((x) => x.id === '1')?.abcClass).toBe('A');
    expect(abc.find((x) => x.id === '2')?.abcClass).toBe('B');
    expect(abc.find((x) => x.id === '3')?.abcClass).toBe('C');
  });

  it('interpreta XML de NF-e offline e gera relatório tabular PDF 1.4 válido', () => {
    const sampleXml = `
      <nfeProc><NFe><infNFe Id="NFe35260611222333000181550010000012341000012345">
        <ide><nNF>1234</nNF><serie>1</serie><dhEmi>2026-06-10T10:00:00-03:00</dhEmi></ide>
        <emit><CNPJ>11222333000181</CNPJ><xNome>Distribuidora Festas Brasil LTDA</xNome><enderEmit><xMun>São Paulo</xMun><UF>SP</UF></enderEmit></emit>
        <det nItem="1"><prod><cProd>BAL-260</cProd><cEAN>7891234560001</cEAN><xProd>Balão 260 Branco pct 50</xProd><NCM>95030099</NCM><uCom>PCT</uCom><qCom>10.0000</qCom><vUnCom>18.50</vUnCom><vProd>185.00</vProd></prod></det>
        <total><ICMSTot><vNF>185.00</vNF></ICMSTot></total>
      </infNFe></NFe></nfeProc>
    `;
    const parsed = parseNfeXml(sampleXml);
    expect(parsed.invoiceNumber).toBe('1234');
    expect(parsed.supplierCnpj).toBe('11222333000181');
    expect(parsed.totalCents).toBe(18500);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]!.unitCostCents).toBe(1850);

    const pdf = generateTabularReportPdfBytes({
      title: 'Relatorio Patrimonial ZiNC',
      headers: ['Codigo', 'Descricao', 'Valor Contabil'],
      rows: [['BEM-0001', 'Impressora Termica Elgin', 'R$ 850,00']],
      disclaimer: 'Demonstrativo gerencial',
    });
    expect(new TextDecoder().decode(pdf.slice(0, 8))).toBe('%PDF-1.4');
  });
});

describe('@zinc/shared - ETAPA 9 locação, disponibilidade, atrasos e PDF de orçamento', () => {
  it('calcula diárias, pacotes de fim de semana e semana em centavos inteiros', () => {
    expect(calculateRentalPeriodDays('2026-09-10', '2026-09-12')).toBe(2);

    // Sexta-feira 2026-09-11 a Domingo 2026-09-13 -> aplica pacote fim de semana
    const weekend = calculateRentalPeriodUnitPriceCents({
      dailyPriceCents: 10000,
      weekendPriceCents: 16000,
      weekPriceCents: 45000,
      pickupDate: '2026-09-11',
      returnDate: '2026-09-13',
    });
    expect(weekend.appliedTier).toBe('WEEKEND');
    expect(weekend.unitPriceCents).toBe(16000);

    // 6 dias -> aplica pacote semana
    const week = calculateRentalPeriodUnitPriceCents({
      dailyPriceCents: 10000,
      weekendPriceCents: 16000,
      weekPriceCents: 42000,
      pickupDate: '2026-09-14',
      returnDate: '2026-09-20',
    });
    expect(week.appliedTier).toBe('WEEK');
    expect(week.unitPriceCents).toBe(42000);
  });

  it('considera tempo de preparo entre locações e não libera item atrasado sem conferência', () => {
    const first = computeRentalWindowMs({
      pickupDate: '2026-09-10',
      pickupTime: '09:00',
      returnDate: '2026-09-11',
      returnTime: '18:00',
      prepTurnoverHours: 12,
    });
    // Nova retirada 2h depois da devolução anterior colide com as 12h de preparo
    const tooSoon = computeRentalWindowMs({
      pickupDate: '2026-09-11',
      pickupTime: '20:00',
      returnDate: '2026-09-12',
      returnTime: '18:00',
      prepTurnoverHours: 12,
    });
    expect(doRentalWindowsOverlap(first, tooSoon)).toBe(true);

    // Após as 12h de preparo (06:00 do dia seguinte) já está liberado
    const afterPrep = computeRentalWindowMs({
      pickupDate: '2026-09-12',
      pickupTime: '09:00',
      returnDate: '2026-09-13',
      returnTime: '18:00',
      prepTurnoverHours: 12,
    });
    expect(doRentalWindowsOverlap(first, afterPrep)).toBe(false);

    // Locação vencida em 2026-09-11 sem conferência até 2026-09-15 continua bloqueando o dia 15
    const overdueUninspected = computeRentalWindowMs({
      pickupDate: '2026-09-10',
      pickupTime: '09:00',
      returnDate: '2026-09-11',
      returnTime: '18:00',
      prepTurnoverHours: 12,
      isOverdueUninspected: true,
      referenceTodayIso: '2026-09-15',
    });
    const futureBooking = computeRentalWindowMs({
      pickupDate: '2026-09-15',
      pickupTime: '10:00',
      returnDate: '2026-09-16',
      returnTime: '18:00',
      prepTurnoverHours: 12,
    });
    expect(doRentalWindowsOverlap(overdueUninspected, futureBooking)).toBe(true);
  });

  it('calcula multa por atraso, desloca datas na Gantt, gera link WhatsApp e PDF 1.4 offline de orçamento', () => {
    const late = calculateLateReturnFeeCents({
      expectedReturnDate: '2026-09-10',
      actualReturnDate: '2026-09-13',
      items: [{name: 'Arco Romano', quantity: 2, dailyPriceCents: 10000, lateFeeDailyCents: 3500}],
    });
    expect(late.lateDays).toBe(3);
    expect(late.suggestedFeeCents).toBe(21000);

    expect(shiftIsoDateDays('2026-02-28', 2)).toBe('2026-03-02');
    expect(buildWhatsAppQuoteUrl('(11) 99988-7766', 'Olá ZiNC')).toContain(
      'https://wa.me/5511999887766?text=',
    );

    const pdf = generateQuotePdfBytes({
      companyName: 'ZiNC Decorações & Festas',
      quoteCode: 'ORC-000001',
      kindLabel: 'Locação',
      statusLabel: 'Aprovado',
      customerName: 'Maria Festas',
      pickupDate: '2026-09-18',
      returnDate: '2026-09-20',
      deliveryModeLabel: 'Retirada na loja',
      validUntil: '2026-09-17',
      subtotalCents: 20000,
      discountCents: 0,
      serviceFeeCents: 0,
      totalCents: 20000,
      depositCents: 15000,
      suggestedSignalCents: 6000,
      items: [
        {
          code: 'MOD-001',
          name: 'Arco Romano Dourado',
          typeLabel: 'Locação',
          quantity: 1,
          days: 2,
          unitPriceCents: 20000,
          discountCents: 0,
          totalCents: 20000,
        },
      ],
    });
    expect(new TextDecoder().decode(pdf.slice(0, 8))).toBe('%PDF-1.4');
    expect(new TextDecoder('latin1').decode(pdf)).toContain('ORC-000001');
  });
});

describe('@zinc/shared - ETAPA 10 contratos, interpolação, aviso jurídico e PDF offline', () => {
  it('inclui aviso jurídico obrigatório, modelos iniciais ZiNC e interpola variáveis com precisão', () => {
    expect(CONTRACT_LEGAL_REVIEW_NOTICE.toLowerCase()).toContain('advogado');
    expect(INITIAL_CONTRACT_CLAUSES.length).toBeGreaterThanOrEqual(7);
    expect(INITIAL_CONTRACT_TEMPLATES.map((t) => t.contractType)).toEqual([
      'RENTAL',
      'CUSTOM_SALE',
    ]);

    const itemsText = formatContractItemsBlock([
      {
        code: 'ARC-01',
        name: 'Arco Romano Dourado',
        quantity: 2,
        days: 3,
        totalCents: 30000,
        replacementValueCents: 45000,
      },
    ]);
    expect(itemsText).toContain('2x [ARC-01] Arco Romano Dourado');
    expect(itemsText).toContain('300,00');

    const rendered = interpolateContractTemplate(
      'Contrato {{contrato.codigo}} de {{cliente.nome}} ({{empresa.razao_social}}):\n{{itens}}\nTotal {{valor_total}} | Caucao {{caucao}}',
      {
        'contrato.codigo': 'CTR-000001',
        'cliente.nome': 'Juliana Eventos',
        'empresa.razao_social': 'ZiNC Decorações & Festas LTDA',
        itens: itemsText,
        valor_total: 'R$ 300,00',
        caucao: 'R$ 150,00',
      },
    );
    expect(rendered).toContain('CTR-000001');
    expect(rendered).toContain('Juliana Eventos');
    expect(rendered).toContain('R$ 300,00');

    const wa = buildWhatsAppContractSignUrl({
      phone: '(11) 98888-7777',
      customerName: 'Juliana Eventos',
      companyName: 'ZiNC Decorações & Festas',
      contractCode: 'CTR-000001',
      signUrl: 'http://127.0.0.1:3000/#/assinar-contrato/tok123',
      confirmationCode: '482910',
    });
    expect(wa).toContain('https://wa.me/5511988887777?text=');
    expect(decodeURIComponent(wa)).toContain('482910');
  });

  it('gera PDF 1.4 100% offline de contrato com cláusulas, itens, parcelas, checklist e selo SHA-256', () => {
    const pdf = generateContractPdfBytes({
      companyName: 'ZiNC Decorações & Festas',
      companyLegalName: 'ZiNC Decoracoes e Festas LTDA',
      companyCnpj: '11.222.333/0001-81',
      companyPhone: '(11) 99999-0000',
      companyAddress: 'Av Paulista, 100 - Sao Paulo/SP',
      companyResponsibleName: 'Dono ZiNC',
      companyResponsibleCpf: '529.982.247-25',
      contractCode: 'CTR-000001',
      versionNumber: 2,
      contractTypeLabel: 'Locacao de Artigos e Kits',
      statusLabel: 'Ativo / Assinado',
      issuedAtDate: '2026-10-15',
      customerName: 'Juliana Eventos',
      customerDocument: '529.982.247-25',
      customerPhone: '(11) 98888-7777',
      customerEmail: 'juliana@eventos.local',
      customerAddress: 'Rua das Flores, 120',
      pickupDate: '2026-10-18',
      pickupTime: '09:00',
      returnDate: '2026-10-20',
      returnTime: '18:00',
      deliveryModeLabel: 'Retirada na loja',
      totalCents: 30000,
      depositCents: 15000,
      signalCents: 10000,
      paymentSummary: 'PIX sinal R$ 100,00 + 2x R$ 100,00',
      renderedBody: 'CONTRATO DE LOCACAO - CTR-000001\n\n1. OBJETO\nArcos decorativos completos.',
      items: [
        {
          code: 'ARC-01',
          name: 'Arco Romano Dourado',
          typeLabel: 'Locacao',
          quantity: 1,
          days: 2,
          unitPriceCents: 30000,
          totalCents: 30000,
          replacementValueCents: 45000,
        },
      ],
      installments: [
        {
          installmentNumber: 1,
          totalInstallments: 2,
          dueDate: '2026-10-18',
          amountCents: 15000,
          statusLabel: 'Em aberto',
        },
      ],
      checklistLines: ['1x [ARC-01] Arco Romano Dourado — conferido sem avarias.'],
      signatureInfo: {
        signed: true,
        methodLabel: 'Assinatura via link e codigo',
        signedAtSP: '15/10/2026 14:20:00',
        signerName: 'Juliana Eventos',
        signerDocument: '529.982.247-25',
        signedIp: '127.0.0.1',
        documentHash: 'abc123def4567890',
      },
    });

    expect(new TextDecoder().decode(pdf.slice(0, 8))).toBe('%PDF-1.4');
    const latin = new TextDecoder('latin1').decode(pdf);
    expect(latin).toContain('CTR-000001');
    expect(latin).toContain('abc123def4567890');
    expect(latin).toContain('Juliana Eventos');
  });
});

describe('@zinc/shared - ETAPA 11 caixa PDV, scanner, multi-pagamento, ESC/POS e PDFs offline', () => {
  it('interpreta scanner 3*codigo e QR patrimonial ZINC-PAT, calcula carrinho, troco e fechamento cego', async () => {
    expect(parsePosScanInput('3*7891234560001')).toEqual({
      raw: '3*7891234560001',
      query: '7891234560001',
      quantity: 3,
      isQuantityMultiplier: true,
      isQrPatrimony: false,
      qrPayload: null,
    });
    expect(parsePosScanInput('ZINC-PAT:ARC-0001')).toEqual({
      raw: 'ZINC-PAT:ARC-0001',
      query: 'ARC-0001',
      quantity: 1,
      isQuantityMultiplier: false,
      isQrPatrimony: true,
      qrPayload: 'ZINC-PAT:ARC-0001',
    });

    const totals = calculatePosCartTotals({
      items: [
        {itemType: 'PRODUCT', quantity: 3, unitPriceCents: 2000, discountCents: 500},
        {itemType: 'RENTAL_MODEL', quantity: 1, unitPriceCents: 10000, depositUnitCents: 15000},
      ],
      globalDiscountCents: 1000,
    });
    expect(totals.subtotalCents).toBe(16000);
    expect(totals.totalDiscountCents).toBe(1500);
    expect(totals.totalCents).toBe(14500);
    expect(totals.depositSuggestedCents).toBe(15000);
    expect(totals.derivedKind).toBe('MIXED');

    // Pagamento misto: Pix R$ 45,00 + Dinheiro R$ 150,00 -> troco R$ 50,00
    const paySummary = calculatePosPaymentSummary({
      totalCents: totals.totalCents,
      tenders: [
        {paymentMethod: 'PIX', amountCents: 4500},
        {paymentMethod: 'DINHEIRO', amountCents: 15000},
      ],
    });
    expect(paySummary.isFullyCovered).toBe(true);
    expect(paySummary.changeCents).toBe(5000);
    expect(paySummary.immediatePaidCents).toBe(14500);

    const closing = calculateCashClosingDiffs({
      openingFloatCents: 10000,
      suprimentoCents: 5000,
      sangriaCents: 2000,
      cashRefundsCents: 1000,
      expectedSalesByMethod: {DINHEIRO: 10000, PIX: 4500},
      countedByMethod: {DINHEIRO: 21500, PIX: 4500},
    });
    expect(closing.expectedCashCents).toBe(22000);
    expect(closing.cashDifferenceCents).toBe(-500);
    expect(closing.totalDifferenceCents).toBe(-500);

    const provider = new ManualPaymentProvider();
    const pix = await provider.createPixCharge({
      amountCents: 4500,
      description: 'Venda PDV-000001',
      externalRef: 'PDV-000001',
    });
    expect(pix.status).toBe('PAID');
    const card = await provider.createCardPayment({
      amountCents: 5000,
      cardKind: 'CREDIT',
      installments: 2,
      description: 'Venda PDV-000001',
      externalRef: 'PDV-000001',
    });
    expect(card.status).toBe('APPROVED');
  });

  it('gera comandos ESC/POS 58/80mm com pulso de gaveta, WhatsApp e PDFs offline A4, 80mm e X/Z', () => {
    const receiptInput = {
      companyName: 'ZiNC Decorações & Festas',
      companyLegalName: 'ZiNC Decoracoes e Festas LTDA',
      companyCnpj: '11.222.333/0001-81',
      companyPhone: '(11) 99999-0000',
      saleCode: 'PDV-000001',
      kind: 'SALE' as const,
      issuedAtLabel: '10/10/2026 15:00',
      operatorName: 'Operador Caixa',
      customerName: 'Mariana Eventos',
      customerPhone: '(11) 98888-7777',
      items: [
        {
          code: 'BAL-50',
          name: 'Balão Látex Dourado pct 50',
          typeShortLabel: 'Venda',
          quantity: 2,
          unitPriceCents: 2500,
          discountCents: 0,
          totalCents: 5000,
        },
      ],
      subtotalCents: 5000,
      discountCents: 0,
      totalCents: 5000,
      paidCents: 5000,
      changeCents: 0,
      tenders: [{paymentMethod: 'PIX' as const, amountCents: 5000}],
    };

    const kick = buildEscPosCashDrawerKickBytes();
    expect(Array.from(kick)).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);

    const esc58 = buildEscPosReceiptCommands(receiptInput, {
      paperWidth: '58mm',
      kickCashDrawer: false,
    });
    expect(esc58.columns).toBe(32);
    expect(esc58.textPreview).toContain('PDV-000001');

    const esc80 = buildEscPosReceiptCommands(receiptInput, {
      paperWidth: '80mm',
      kickCashDrawer: true,
    });
    expect(esc80.columns).toBe(42);
    expect(esc80.rawBytes.length).toBeGreaterThan(esc58.rawBytes.length);
    // Verifica presença do pulso ESC p logo após ESC @ no buffer de 80mm com gaveta
    expect(Array.from(esc80.rawBytes.slice(2, 7))).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);

    const waUrl = buildWhatsAppPosReceiptUrl(receiptInput);
    expect(waUrl).toContain('https://wa.me/5511988887777?text=');
    expect(decodeURIComponent(waUrl)).toContain('PDV-000001');

    const pdfA4 = generatePosReceiptPdfBytes(receiptInput, {format: 'A4'});
    expect(new TextDecoder().decode(pdfA4.slice(0, 8))).toBe('%PDF-1.4');
    expect(new TextDecoder('latin1').decode(pdfA4)).toContain('PDV-000001');

    const pdf80 = generatePosReceiptPdfBytes(receiptInput, {format: 'THERMAL_80MM'});
    expect(new TextDecoder().decode(pdf80.slice(0, 8))).toBe('%PDF-1.4');

    const closingSummary = calculateCashClosingDiffs({
      openingFloatCents: 10000,
      suprimentoCents: 0,
      sangriaCents: 0,
      cashRefundsCents: 0,
      expectedSalesByMethod: {PIX: 5000},
      countedByMethod: {DINHEIRO: 10000, PIX: 5000},
    });
    const reportZ = generatePosReportPdfBytes({
      reportKind: 'Z',
      companyName: 'ZiNC Decorações & Festas',
      sessionCode: 'CX-000001',
      registerName: 'Caixa 01',
      accountName: 'Gaveta Principal',
      operatorName: 'Operador Caixa',
      openedAtLabel: '10/10/2026 09:00',
      closedAtLabel: '10/10/2026 18:00',
      generatedAtLabel: '10/10/2026 18:01',
      salesCount: 1,
      cancelledCount: 0,
      returnsCount: 0,
      grossSalesCents: 5000,
      discountsCents: 0,
      netSalesCents: 5000,
      closingSummary,
    });
    expect(new TextDecoder().decode(reportZ.slice(0, 8))).toBe('%PDF-1.4');
    expect(new TextDecoder('latin1').decode(reportZ)).toContain('CX-000001');
  });
});

import {
  buildWhatsAppCustomOrderUrl,
  calculateConsumableUsageCostCents,
  calculateCustomOrderFinancials,
  CUSTOM_ORDER_KANBAN_STAGES,
  evaluateCustomOrderDelay,
  generateCustomOrderPdfBytes,
} from '../index.js';

describe('@zinc/shared - ETAPA 12 encomendas sob medida, custo de insumos, margem, atrasos e PDF', () => {
  it('define exatamente as 5 colunas do Kanban de produção na ordem correta', () => {
    expect(CUSTOM_ORDER_KANBAN_STAGES).toEqual([
      'RECEIVED',
      'IN_PRODUCTION',
      'READY',
      'DELIVERED',
      'CLOSED',
    ]);
  });

  it('calcula custo proporcional de consumíveis por unidade de uso e lucratividade real da encomenda', () => {
    // Pacote com 50 balões custa R$ 25,00 (2500 centavos) -> R$ 0,50 por balão -> 40 balões = R$ 20,00 (2000 centavos)
    const balloonsCost = calculateConsumableUsageCostCents({
      purchaseCostCents: 2500,
      conversionFactor: 50,
      quantityUsed: 40,
    });
    expect(balloonsCost).toEqual({unitCostCents: 50, totalCostCents: 2000});

    const financials = calculateCustomOrderFinancials({
      subtotalCents: 35000,
      discountCents: 2000,
      extraFeeCents: 3000,
      signalPaidCents: 15000,
      materialsCostCents: 11000,
      extraCostCents: 1000,
    });
    expect(financials).toEqual({
      subtotalCents: 35000,
      discountCents: 2000,
      extraFeeCents: 3000,
      totalCents: 36000,
      paidCents: 15000,
      remainingCents: 21000,
      materialsCostCents: 11000,
      extraCostCents: 1000,
      totalCostCents: 12000,
      profitCents: 24000,
      marginBps: 6667,
    });
  });

  it('avalia alerta de atraso na produção apenas antes da entrega/encerramento', () => {
    const overdue = evaluateCustomOrderDelay({
      stage: 'IN_PRODUCTION',
      dueDate: '2026-10-10',
      dueTime: '14:00',
      referenceDateIso: '2026-10-13',
    });
    expect(overdue.isOverdue).toBe(true);
    expect(overdue.overdueDays).toBe(3);
    expect(overdue.alertLabel).toBe('Atrasado 3 dias');

    const dueToday = evaluateCustomOrderDelay({
      stage: 'READY',
      dueDate: '2026-10-13',
      dueTime: '16:00',
      referenceDateIso: '2026-10-13',
    });
    expect(dueToday.isOverdue).toBe(false);
    expect(dueToday.isDueToday).toBe(true);

    const delivered = evaluateCustomOrderDelay({
      stage: 'DELIVERED',
      dueDate: '2026-10-10',
      dueTime: '14:00',
      referenceDateIso: '2026-10-13',
    });
    expect(delivered.isOverdue).toBe(false);
    expect(delivered.overdueDays).toBe(0);
  });

  it('gera link WhatsApp e PDFs offline de recibo e comprovante de entrega', () => {
    const waUrl = buildWhatsAppCustomOrderUrl({
      phone: '(11) 99988-7766',
      customerName: 'Juliana Costa',
      companyName: 'ZiNC Decorações & Festas',
      orderCode: 'ENC-000001',
      title: 'Arco Desconstruído Pastel 3m',
      stageLabel: 'Pronto / Conferido',
      dueDate: '2026-10-20',
      dueTime: '14:00',
      totalCents: 45000,
      paidCents: 20000,
      remainingCents: 25000,
    });
    expect(waUrl).toContain('https://wa.me/5511999887766?text=');
    expect(decodeURIComponent(waUrl)).toContain('ENC-000001');

    const receiptPdf = generateCustomOrderPdfBytes({
      kind: 'RECEIPT',
      companyName: 'ZiNC Decorações & Festas',
      orderCode: 'ENC-000001',
      orderTypeLabel: 'Arco de Balões',
      stageLabel: 'Em Produção',
      customerName: 'Juliana Costa',
      title: 'Arco Desconstruído Pastel 3m',
      description: 'Arco orgânico com balões Candy Color, dourado cromo e foliage.',
      dueDate: '2026-10-20',
      dueTime: '14:00',
      deliveryModeLabel: 'Entrega e montagem no local',
      subtotalCents: 45000,
      discountCents: 0,
      extraFeeCents: 0,
      totalCents: 45000,
      paidCents: 20000,
      remainingCents: 25000,
      paymentMethodLabel: 'Pix',
      issuedAtLabel: '18/10/2026 10:00',
    });
    expect(new TextDecoder().decode(receiptPdf.slice(0, 8))).toBe('%PDF-1.4');
    expect(new TextDecoder('latin1').decode(receiptPdf)).toContain('ENC-000001');

    const deliveryPdf = generateCustomOrderPdfBytes({
      kind: 'DELIVERY_PROOF',
      companyName: 'ZiNC Decorações & Festas',
      orderCode: 'ENC-000001',
      orderTypeLabel: 'Arco de Balões',
      stageLabel: 'Entregue / Retirado',
      customerName: 'Juliana Costa',
      title: 'Arco Desconstruído Pastel 3m',
      description: 'Arco orgânico conferido na entrega.',
      dueDate: '2026-10-20',
      dueTime: '14:00',
      deliveryModeLabel: 'Entrega e montagem no local',
      deliveredAtLabel: '20/10/2026 13:50',
      deliveredToName: 'Juliana Costa',
      subtotalCents: 45000,
      discountCents: 0,
      extraFeeCents: 0,
      totalCents: 45000,
      paidCents: 45000,
      remainingCents: 0,
      paymentMethodLabel: 'Pix',
      issuedAtLabel: '20/10/2026 13:50',
    });
    expect(new TextDecoder().decode(deliveryPdf.slice(0, 8))).toBe('%PDF-1.4');
    expect(new TextDecoder('latin1').decode(deliveryPdf)).toContain('COMPROVANTE DE ENTREGA');
  });
});

describe('@zinc/shared - ETAPA 13 (Pix BR Code, QR V1-V10, Maquininhas MDR e Fiscal Offline)', () => {
  it('gera Pix EMV BR Code com CRC-16/CCITT-FALSE válido e QR Code V1-V10 acima de 140 bytes', () => {
    const brCode = buildPixBrCodePayload({
      pixKey: '11.222.333/0001-81',
      pixKeyType: 'CNPJ',
      merchantName: 'ZiNC Decorações & Festas',
      merchantCity: 'São Paulo',
      amountCents: 24990,
      txId: 'ZINCPIX000001',
      description: 'Sinal kit festa e arco baloes',
    });
    expect(brCode.length).toBeGreaterThan(120);
    expect(verifyPixBrCodeCrc(brCode)).toBe(true);
    expect(verifyPixBrCodeCrc(`${brCode.slice(0, -1)}X`)).toBe(false);

    const qr = generateQrMatrix(brCode);
    expect(qr.size).toBeGreaterThanOrEqual(45);
    expect(qr.modules.length).toBe(qr.size);
    expect(qr.modules[0]?.length).toBe(qr.size);
  });

  it('calcula taxa MDR da SumUp no débito, crédito parcelado e repasse ao cliente', () => {
    const sumup = TERMINAL_PROVIDER_PRESETS.SUMUP;
    const debit = calculateCardTerminalFee({
      grossAmountCents: 10000,
      cardKind: 'DEBIT',
      installments: 1,
      debitFeeBps: sumup.debitFeeBps,
      credit1xFeeBps: sumup.credit1xFeeBps,
      creditInstallmentFeesBps: sumup.creditInstallmentFeesBps,
      passFeeToCustomer: false,
      settlementDaysDebit: sumup.settlementDaysDebit,
      settlementDaysCredit: sumup.settlementDaysCredit,
      transactionDateIso: '2026-10-20',
    });
    expect(debit.appliedFeeBps).toBe(190);
    expect(debit.totalFeeCents).toBe(190);
    expect(debit.netAmountCents).toBe(9810);
    expect(debit.expectedSettlementDate).toBe('2026-10-21');

    const credit3xPass = calculateCardTerminalFee({
      grossAmountCents: 30000,
      cardKind: 'CREDIT',
      installments: 3,
      debitFeeBps: sumup.debitFeeBps,
      credit1xFeeBps: sumup.credit1xFeeBps,
      creditInstallmentFeesBps: sumup.creditInstallmentFeesBps,
      passFeeToCustomer: true,
      settlementDaysDebit: sumup.settlementDaysDebit,
      settlementDaysCredit: sumup.settlementDaysCredit,
      transactionDateIso: '2026-10-20',
    });
    expect(credit3xPass.customerChargeCents).toBeGreaterThan(30000);
    expect(credit3xPass.netAmountCents).toBeGreaterThanOrEqual(29995);
    expect(credit3xPass.netAmountCents).toBeLessThanOrEqual(30005);
  });

  it('gera chave fiscal determinística de 44 dígitos com DV Módulo 11 e XML preview', () => {
    const accessKey = buildDeterministicFiscalAccessKey({
      uf: 'SP',
      yearMonthYYMM: '2610',
      cnpj: '11.222.333/0001-81',
      model: 'NFCE',
      series: 1,
      documentNumber: 42,
      emissionType: 9,
    });
    expect(accessKey).toMatch(/^\d{44}$/);
    expect(accessKey.slice(43, 44)).toBe(calculateMod11Digit(accessKey.slice(0, 43)));

    const items = [
      {
        code: 'BAL-01',
        name: 'Balão Metalizado Dourado',
        ncm: '95059000',
        cfop: '5102',
        csosn: '102',
        unit: 'UN',
        quantity: 4,
        unitPriceCents: 2500,
        discountCents: 0,
        totalCents: 10000,
      },
    ];
    const totals = calculateFiscalDocumentTotals(items, 'NFCE', 500);
    expect(totals.subtotalCents).toBe(10000);
    expect(totals.discountCents).toBe(500);
    expect(totals.totalCents).toBe(9500);
    expect(totals.estimatedTotalTaxCents).toBeGreaterThan(0);

    const xml = buildFiscalXmlPreview({
      model: 'NFCE',
      environment: 'HOMOLOGATION',
      accessKey,
      series: 1,
      documentNumber: 42,
      issuedAtIso: '2026-10-20T14:00:00.000Z',
      issuerName: 'ZiNC Decorações & Festas',
      issuerCnpj: '11222333000181',
      issuerUf: 'SP',
      items,
      totalCents: totals.totalCents,
      discountCents: totals.discountCents,
      paymentSummaryLabel: 'PIX',
      natureOfOperation: 'VENDA DE MERCADORIA',
    });
    expect(xml).toContain(`<infNFe Id="NFe${accessKey}"`);
    expect(xml).toContain('Balão Metalizado Dourado');
  });

  it('gera PDFs offline 1.4 válidos para recibo Pix e DANFE Auxiliar NFC-e', () => {
    const brCode = buildPixBrCodePayload({
      pixKey: '11222333000181',
      pixKeyType: 'CNPJ',
      merchantName: 'ZiNC Decoracoes',
      merchantCity: 'Sao Paulo',
      amountCents: 12000,
      txId: 'ZINCPIX000009',
    });
    const pixPdf = generatePixChargeReceiptPdfBytes({
      companyName: 'ZiNC Decorações & Festas',
      companyCnpj: '11.222.333/0001-81',
      chargeCode: 'PIX-000009',
      txId: 'ZINCPIX000009',
      status: 'PENDING',
      amountCents: 12000,
      pixKey: '11222333000181',
      pixKeyType: 'CNPJ',
      description: 'Pagamento balcão PDV',
      brCode,
      createdAtLabel: '20/10/2026 14:10',
    });
    expect(new TextDecoder().decode(pixPdf.slice(0, 8))).toBe('%PDF-1.4');
    expect(new TextDecoder('latin1').decode(pixPdf)).toContain('PIX-000009');

    const accessKey = buildDeterministicFiscalAccessKey({
      uf: 'SP',
      cnpj: '11222333000181',
      model: 'NFCE',
      series: 1,
      documentNumber: 1,
    });
    const danfePdf = generateFiscalDanfeAuxPdfBytes({
      companyName: 'ZiNC Decorações & Festas',
      companyCnpj: '11.222.333/0001-81',
      documentCode: 'NFD-000001',
      model: 'NFCE',
      environment: 'HOMOLOGATION',
      status: 'ISSUED_OFFLINE',
      series: 1,
      documentNumber: 1,
      accessKey,
      natureOfOperation: 'VENDA DE MERCADORIA',
      issuedAtLabel: '20/10/2026 14:15',
      items: [
        {
          code: 'BAL-01',
          name: 'Balão Metalizado',
          ncm: '95059000',
          cfop: '5102',
          csosn: '102',
          unit: 'UN',
          quantity: 2,
          unitPriceCents: 3000,
          discountCents: 0,
          totalCents: 6000,
        },
      ],
      subtotalCents: 6000,
      discountCents: 0,
      totalCents: 6000,
      estimatedFederalTaxCents: 252,
      estimatedStateTaxCents: 720,
      estimatedMunicipalTaxCents: 0,
      estimatedTotalTaxCents: 972,
      paymentSummaryLabel: 'PIX',
      qrConsultUrl: `https://www.nfce.fazenda.sp.gov.br/qrcode?p=${accessKey}|2|2|1`,
    });
    expect(new TextDecoder().decode(danfePdf.slice(0, 8))).toBe('%PDF-1.4');
    expect(new TextDecoder('latin1').decode(danfePdf)).toContain('NFD-000001');
  });
});

describe('@zinc/shared - Tarefa 11 proteção coerente de chaves sensíveis', () => {
  it('protege palavras/compostos sensíveis em camelCase, snake_case e kebab-case sem falsos positivos', () => {
    for (const sensitive of [
      'accessToken',
      'apiKey',
      'api_key',
      'x-api-key',
      'resetCode',
      'clientSecret',
      'confirmationCode',
      'cardNumber',
      'cscToken',
      'userPin',
      'credential',
      'cvv',
      'cvc',
      'authorization',
      'cookie',
    ]) {
      expect(isSensitiveKeyName(sensitive)).toBe(true);
    }

    for (const safe of ['name', 'code', 'productCode', 'mapping', 'shipping', 'opinion']) {
      expect(isSensitiveKeyName(safe)).toBe(false);
    }

    const sanitized = sanitizeDiagnosticData({
      name: 'Balão 260',
      code: 'BAL-260',
      mapping: {pin: '1234', field: 'sku'},
      accessToken: 'abc',
      apiKey: 'xyz',
      resetCode: 'ZINC-1111-2222',
      clientSecret: 'sec',
    }) as Record<string, unknown>;

    expect(sanitized.name).toBe('Balão 260');
    expect(sanitized.code).toBe('BAL-260');
    expect(sanitized.mapping).toEqual({pin: '[PROTEGIDO]', field: 'sku'});
    expect(sanitized.accessToken).toBe('[PROTEGIDO]');
    expect(sanitized.apiKey).toBe('[PROTEGIDO]');
    expect(sanitized.resetCode).toBe('[PROTEGIDO]');
    expect(sanitized.clientSecret).toBe('[PROTEGIDO]');
  });
});




