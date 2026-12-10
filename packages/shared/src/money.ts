export type Cents = number;

export function assertCents(value: number, fieldName = 'valor'): Cents {
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    throw new RangeError(`${fieldName} deve ser um número inteiro em centavos.`);
  }
  return value;
}

export function formatBRL(cents: Cents): string {
  const safe = assertCents(cents);
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(safe / 100);
}

export function parseBRLToCents(input: string | number): Cents {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new RangeError('Valor numérico inválido.');
    }
    return Math.round(input * 100);
  }

  const trimmed = input.trim();
  if (!trimmed) {
    throw new RangeError('Valor monetário vazio.');
  }

  const isNegative = trimmed.startsWith('-');
  const cleaned = trimmed
    .replace(/R\$/gi, '')
    .replace(/\s+/g, '')
    .replace(/^-/, '');

  let normalized = cleaned;
  if (cleaned.includes(',')) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else {
    const dotParts = cleaned.split('.');
    if (dotParts.length > 2) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) {
    throw new RangeError(`Valor monetário inválido: "${input}"`);
  }

  const cents = Math.round(parsed * 100);
  return isNegative ? -cents : cents;
}

export function sumCents(values: readonly Cents[]): Cents {
  let total = 0;
  for (const value of values) {
    total += assertCents(value);
  }
  return total;
}

/**
 * Rateia um valor inteiro em centavos proporcionalmente aos pesos informados,
 * usando o método do maior resto (Hamilton) para garantir que a soma das partes
 * seja exatamente igual ao total em centavos.
 */
export function allocateCents(totalCents: Cents, weights: readonly number[]): Cents[] {
  const total = assertCents(totalCents, 'totalCents');
  if (weights.length === 0) {
    return [];
  }

  const validWeights = weights.map((w, index) => {
    if (!Number.isFinite(w) || w < 0) {
      throw new RangeError(`Peso inválido no índice ${index}: ${w}`);
    }
    return w;
  });

  const totalWeight = validWeights.reduce((acc, w) => acc + w, 0);
  if (totalWeight <= 0) {
    throw new RangeError('A soma dos pesos do rateio deve ser maior que zero.');
  }

  const sign = total < 0 ? -1 : 1;
  const absTotal = Math.abs(total);

  const exactShares = validWeights.map((w) => (absTotal * w) / totalWeight);
  const floored = exactShares.map((s) => Math.floor(s));
  let remainder = absTotal - floored.reduce((acc, v) => acc + v, 0);

  const rankedIndices = exactShares
    .map((exact, index) => ({index, fraction: exact - (floored[index] ?? 0)}))
    .sort((a, b) => {
      if (b.fraction !== a.fraction) {
        return b.fraction - a.fraction;
      }
      return a.index - b.index;
    });

  for (let i = 0; i < rankedIndices.length && remainder > 0; i++) {
    const entry = rankedIndices[i];
    if (entry !== undefined) {
      floored[entry.index] = (floored[entry.index] ?? 0) + 1;
      remainder -= 1;
    }
  }

  return floored.map((v) => (v === 0 ? 0 : v * sign));
}

export function splitInstallmentsCents(totalCents: Cents, installmentCount: number): Cents[] {
  if (!Number.isInteger(installmentCount) || installmentCount <= 0) {
    throw new RangeError('Quantidade de parcelas deve ser um inteiro positivo.');
  }
  const weights = Array.from({length: installmentCount}, () => 1);
  return allocateCents(totalCents, weights);
}
