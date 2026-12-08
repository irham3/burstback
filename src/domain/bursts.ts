import type { Burst, HistoryEntry } from './types';

export interface BurstRules {
  /** Longest pause between two changes that still belong to the same burst. */
  maxGapMs: number;
  /** How many different work items a run of changes must touch to count. */
  minIssues: number;
}

export const DEFAULT_RULES: BurstRules = { maxGapMs: 60_000, minIssues: 5 };

function toBurst(run: HistoryEntry[]): Burst {
  const first = run[0];
  return {
    authorId: first.authorId,
    authorName: first.authorName,
    startedAt: first.at,
    endedAt: run[run.length - 1].at,
    issueIds: [...new Set(run.map((entry) => entry.issueId))],
    fieldNames: [...new Set(run.flatMap((entry) => entry.items.map((item) => item.fieldName)))],
  };
}

function splitIntoRuns(entries: HistoryEntry[], maxGapMs: number): HistoryEntry[][] {
  const runs: HistoryEntry[][] = [];
  for (const entry of [...entries].sort((a, b) => a.at - b.at)) {
    const run = runs[runs.length - 1];
    if (run && entry.at - run[run.length - 1].at <= maxGapMs) run.push(entry);
    else runs.push([entry]);
  }
  return runs;
}

/** Finds runs of changes by one person or rule that hit many work items in a short time, newest first. */
export function detectBursts(entries: HistoryEntry[], rules: BurstRules = DEFAULT_RULES): Burst[] {
  const byAuthor = new Map<string, HistoryEntry[]>();
  for (const entry of entries) {
    const own = byAuthor.get(entry.authorId);
    if (own) own.push(entry);
    else byAuthor.set(entry.authorId, [entry]);
  }
  return [...byAuthor.values()]
    .flatMap((own) => splitIntoRuns(own, rules.maxGapMs))
    .map(toBurst)
    .filter((burst) => burst.issueIds.length >= rules.minIssues)
    .sort((a, b) => b.startedAt - a.startedAt);
}
