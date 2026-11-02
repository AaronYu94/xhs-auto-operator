import { v } from './validate.ts';

/** A human-supplied grouping label; never inferred from model names or assets. */
export function vehicleSeries(value: unknown, path = 'series'): string | null {
  if (value === null || value === undefined) return null;
  const text = v.string()(value, path).trim();
  return v.string({ max: 40 })(text, path) || null;
}
