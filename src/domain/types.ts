export interface FieldChange {
  fieldId: string;
  fieldName: string;
  /** Machine value from Jira's history, for example an account id or a priority id. */
  from: string | null;
  fromText: string | null;
  to: string | null;
  toText: string | null;
  /** Set for fields holding several values (components, versions): what one change put in and took out. */
  added?: ValueRef[];
  removed?: ValueRef[];
}

export interface ValueRef {
  id: string;
  name: string;
}

export interface HistoryEntry {
  id: string;
  issueId: string;
  authorId: string;
  authorName: string;
  at: number;
  items: FieldChange[];
}

export interface BurstRef {
  authorId: string;
  startedAt: number;
  endedAt: number;
}

export interface Burst extends BurstRef {
  authorName: string;
  issueIds: string[];
  fieldNames: string[];
  /** The history records that make up the burst. */
  entryIds: string[];
}

/**
 * restore: still holds the burst's value, safe to put back.
 * kept: somebody changed it again afterwards, so it is left alone.
 * already: it is back to its old value.
 * manual: Jira cannot take this field back through a plain edit.
 */
export type StepKind = 'restore' | 'kept' | 'already' | 'manual' | 'follows';

export interface RestoreStep {
  issueId: string;
  kind: StepKind;
  /** The field's value just before the burst and just after it. */
  change: FieldChange;
  /** For a kept field, the newest edit after the burst: who made it and what the field holds now. */
  laterEdit: { authorName: string; toText: string | null } | null;
}

export interface IssueRef {
  id: string;
  key: string;
  summary: string;
}

/**
 * open: nothing put back yet. partly: some of it. restored: all of it. superseded: edited since, nothing to do.
 * manual: only fields BurstBack cannot edit are left.
 */
export type BurstState = 'open' | 'partly' | 'restored' | 'superseded' | 'manual';

export interface Incident extends Burst {
  state: BurstState;
  /** Start time of the earlier burst this one undid, or null. */
  reversesStartedAt: number | null;
}

export interface IncidentList {
  incidents: Incident[];
  days: number;
  truncated: boolean;
}

export interface PlanRow extends RestoreStep {
  issueKey: string;
}

export interface IssueResult {
  issueKey: string;
  restored: number;
  error: string | null;
}
