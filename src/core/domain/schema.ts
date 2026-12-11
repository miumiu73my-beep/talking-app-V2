export type Rule<T> = (value: unknown) => value is T;
export type Shape<T> = T extends Rule<infer U> ? U : never;

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export const string: Rule<string> = (value): value is string => typeof value === 'string';
export const text: Rule<string> = (value): value is string => string(value) && value.trim().length > 0;
export const id: Rule<string> = (value): value is string =>
  string(value) && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
export const integer: Rule<number> = (value): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export const boolean: Rule<boolean> = (value): value is boolean => typeof value === 'boolean';
export const instant: Rule<string> = (value): value is string => {
  if (!string(value) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const time = new Date(value);
  return Number.isFinite(time.getTime()) && time.toISOString() === value;
};

export function oneOf<const T extends string | number>(...choices: T[]): Rule<T> {
  return (value): value is T => choices.some(choice => choice === value);
}

export function nullable<T>(rule: Rule<T>): Rule<T | null> {
  return (value): value is T | null => value === null || rule(value);
}

export function array<T>(rule: Rule<T>): Rule<T[]> {
  return (value): value is T[] => Array.isArray(value) && Array.from(value).every(rule);
}

type Fields = Record<string, Rule<unknown>>;
type Values<T extends Fields> = { [K in keyof T]: Shape<T[K]> };

export function object<T extends Fields>(fields: T): Rule<Values<T>> {
  const entries = Object.entries(fields);
  return (value): value is Values<T> =>
    isRecord(value) && Object.keys(value).length === entries.length &&
    entries.every(([key, rule]) => Object.prototype.hasOwnProperty.call(value, key) && rule(value[key]));
}

export function index<T extends { id: string }>(records: T[]): Map<string, T> {
  return new Map(records.map(record => [record.id, record]));
}
