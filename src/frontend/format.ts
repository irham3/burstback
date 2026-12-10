import type { Burst, BurstState, Incident, StepKind } from '../domain/types';

export const KIND_LABEL: Record<StepKind, string> = {
  restore: 'Will restore',
  kept: 'Edited since, kept',
  already: 'Already back',
  manual: 'Fix by hand',
  follows: 'Normally clears with status',
};

export const KIND_APPEARANCE: Record<StepKind, 'inprogress' | 'moved' | 'success' | 'default'> = {
  restore: 'inprogress',
  kept: 'moved',
  already: 'success',
  manual: 'default',
  follows: 'inprogress',
};

const STATE_LABEL: Record<BurstState, string> = {
  open: 'Not restored',
  partly: 'Partly restored',
  restored: 'Restored',
  superseded: 'Edited since',
  manual: 'Fix by hand',
};

const STATE_APPEARANCE: Record<BurstState, 'inprogress' | 'moved' | 'success' | 'default'> = {
  open: 'inprogress',
  partly: 'moved',
  restored: 'success',
  superseded: 'default',
  manual: 'default',
};

const time = (at: number): string =>
  new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function status(incident: Incident): { label: string; appearance: (typeof STATE_APPEARANCE)[BurstState] | 'new' } {
  if (incident.reversesStartedAt !== null) {
    return { label: `Undo of ${time(incident.reversesStartedAt)}`, appearance: 'new' };
  }
  return { label: STATE_LABEL[incident.state], appearance: STATE_APPEARANCE[incident.state] };
}

export const shown = (value: string | null): string => (value ? value.slice(0, 80) : 'empty');

export function when(burst: Burst): string {
  const started = time(burst.startedAt);
  const seconds = Math.max(1, Math.round((burst.endedAt - burst.startedAt) / 1000));
  return `${started}, over ${seconds < 120 ? `${seconds} s` : `${Math.round(seconds / 60)} min`}`;
}
