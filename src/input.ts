export type Body = Record<string, unknown> | undefined;

export interface Result {
  data: Buffer;
  type: string;
  ext: string;
}

export type Log = (entry: Record<string, unknown>) => void;

export class AppError extends Error {
  status: number;
  code: string;
  field?: string;

  constructor(status: number, code: string, message: string, field?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

const invalid = (field: string, message: string) => new AppError(400, 'INVALID_FIELD', message, field);

function raw(body: Body, field: string): string | undefined {
  const value = body?.[field];
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw invalid(field, `Isian ${field} hanya boleh satu nilai.`);
  return value;
}

export function oneOf<T extends string>(body: Body, field: string, choices: readonly T[], fallback?: T): T {
  const value = raw(body, field) ?? fallback;
  if (!choices.includes(value as T)) throw invalid(field, `Isian ${field} harus salah satu dari: ${choices.join(', ')}.`);
  return value as T;
}

export function flag(body: Body, field: string, fallback: boolean): boolean {
  return oneOf(body, field, ['true', 'false'], fallback ? 'true' : 'false') === 'true';
}

interface NumberRule {
  min: number;
  max: number;
  decimals?: number;
}

export function optionalNumber(body: Body, field: string, { min, max, decimals = 0 }: NumberRule): number | undefined {
  const value = raw(body, field);
  if (value === undefined) return undefined;
  const pattern = decimals ? new RegExp(`^\\d{1,6}(\\.\\d{1,${decimals}})?$`) : /^\d{1,6}$/;
  const parsed = Number(value);
  if (!pattern.test(value) || parsed < min || parsed > max) {
    throw invalid(field, `Isian ${field} harus ${decimals ? 'angka' : 'bilangan bulat'} ${min} sampai ${max}.`);
  }
  return parsed;
}

export function requiredNumber(body: Body, field: string, rule: NumberRule): number {
  const value = optionalNumber(body, field, rule);
  if (value === undefined) throw invalid(field, `Isian ${field} wajib diisi.`);
  return value;
}
