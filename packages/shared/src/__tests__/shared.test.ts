import {describe, expect, it} from 'vitest';
import {
  allocateCents,
  AppError,
  ErrorCode,
  formatBRL,
  formatCNPJ,
  formatCPF,
  formatDateBR,
  formatDateTimeBR,
  isValidCNPJ,
  isValidCPF,
  isValidCpfOrCnpj,
  parseBRLToCents,
  splitInstallmentsCents,
  sumCents,
  toUTCISO,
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

  it('serializa AppError no formato padrão da API', () => {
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
  });
});
