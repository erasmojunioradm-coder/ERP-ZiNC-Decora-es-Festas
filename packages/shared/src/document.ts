export function stripDocument(value: string): string {
  return value.replace(/\D/g, '');
}

export function isValidCPF(raw: string): boolean {
  const digits = stripDocument(raw);
  if (digits.length !== 11) {
    return false;
  }
  if (/^(\d)\1{10}$/.test(digits)) {
    return false;
  }

  const nums = digits.split('').map(Number);

  let sum1 = 0;
  for (let i = 0; i < 9; i++) {
    sum1 += (nums[i] ?? 0) * (10 - i);
  }
  let check1 = (sum1 * 10) % 11;
  if (check1 === 10) check1 = 0;
  if (check1 !== nums[9]) {
    return false;
  }

  let sum2 = 0;
  for (let i = 0; i < 10; i++) {
    sum2 += (nums[i] ?? 0) * (11 - i);
  }
  let check2 = (sum2 * 10) % 11;
  if (check2 === 10) check2 = 0;
  return check2 === nums[10];
}

export function isValidCNPJ(raw: string): boolean {
  const digits = stripDocument(raw);
  if (digits.length !== 14) {
    return false;
  }
  if (/^(\d)\1{13}$/.test(digits)) {
    return false;
  }

  const nums = digits.split('').map(Number);
  const weights1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const weights2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

  let sum1 = 0;
  for (let i = 0; i < 12; i++) {
    sum1 += (nums[i] ?? 0) * (weights1[i] ?? 0);
  }
  const rem1 = sum1 % 11;
  const check1 = rem1 < 2 ? 0 : 11 - rem1;
  if (check1 !== nums[12]) {
    return false;
  }

  let sum2 = 0;
  for (let i = 0; i < 13; i++) {
    sum2 += (nums[i] ?? 0) * (weights2[i] ?? 0);
  }
  const rem2 = sum2 % 11;
  const check2 = rem2 < 2 ? 0 : 11 - rem2;
  return check2 === nums[13];
}

export function isValidCpfOrCnpj(raw: string): boolean {
  const digits = stripDocument(raw);
  if (digits.length === 11) return isValidCPF(digits);
  if (digits.length === 14) return isValidCNPJ(digits);
  return false;
}

export function formatCPF(raw: string): string {
  const digits = stripDocument(raw).slice(0, 11);
  if (digits.length !== 11) return raw;
  return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
}

export function formatCNPJ(raw: string): string {
  const digits = stripDocument(raw).slice(0, 14);
  if (digits.length !== 14) return raw;
  return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
}

export function formatCpfOrCnpj(raw: string): string {
  const digits = stripDocument(raw);
  if (digits.length === 11) return formatCPF(digits);
  if (digits.length === 14) return formatCNPJ(digits);
  return raw;
}
