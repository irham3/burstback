import type { FieldChange } from './types';

export interface RawHistoryItem {
  field: string;
  fieldId?: string;
  from?: string | null;
  fromString?: string | null;
  to?: string | null;
  toString?: unknown;
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/**
 * Jira leaves empty values out of the response. For `toString` that exposes the method every
 * object inherits, so only a real string counts.
 */
export function toFieldChange(item: RawHistoryItem): FieldChange {
  return {
    fieldId: item.fieldId ?? item.field,
    fieldName: item.field,
    from: item.from ?? null,
    fromText: item.fromString ?? null,
    to: item.to ?? null,
    toText: text(item.toString),
  };
}
