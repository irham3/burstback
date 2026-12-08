import type { FieldChange } from './types';

/**
 * Turns the "before" side of a history item into the value Jira's edit API expects.
 * Returns undefined when the field cannot be put back with a plain edit.
 */
export function previousValue(change: FieldChange, numberFieldIds: ReadonlySet<string>): unknown {
  const { fieldId, from, fromText } = change;
  switch (fieldId) {
    case 'summary':
      return fromText ?? undefined;
    case 'priority':
      return from ? { id: from } : undefined;
    case 'assignee':
      return from ? { accountId: from } : null;
    case 'duedate':
      return from ? from.slice(0, 10) : null;
    case 'labels':
      return fromText ? fromText.split(' ').filter(Boolean) : [];
    default: {
      if (!numberFieldIds.has(fieldId)) return undefined;
      if (!fromText) return null;
      const number = Number(fromText);
      return Number.isFinite(number) ? number : undefined;
    }
  }
}
