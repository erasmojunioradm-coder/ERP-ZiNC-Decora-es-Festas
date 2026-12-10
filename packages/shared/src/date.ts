export const SAO_PAULO_TIMEZONE = 'America/Sao_Paulo';

export function nowUTC(): Date {
  return new Date();
}

export function toDate(input: Date | string | number): Date {
  const date = input instanceof Date ? new Date(input.getTime()) : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Data inválida: ${String(input)}`);
  }
  return date;
}

export function toUTCISO(input: Date | string | number): string {
  return toDate(input).toISOString();
}

export function formatDateBR(
  input: Date | string | number,
  timeZone: string = SAO_PAULO_TIMEZONE,
): string {
  const date = toDate(input);
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function formatDateTimeBR(
  input: Date | string | number,
  timeZone: string = SAO_PAULO_TIMEZONE,
): string {
  const date = toDate(input);
  const formatted = new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
  return formatted.replace(', ', ' ');
}

export function isSameDaySP(a: Date | string | number, b: Date | string | number): boolean {
  return formatDateBR(a) === formatDateBR(b);
}
