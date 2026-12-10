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
    entryIds: run.map((entry) => entry.id),
  };
}

interface Run {
  entries: HistoryEntry[];
  written: Set<string>;
}

/**
 * A bulk change writes each field of a work item once. Writing it again is a correction or an undo,
 * so it starts a run of its own instead of stretching the one it answers.
 */
function splitIntoRuns(entries: HistoryEntry[], maxGapMs: number): HistoryEntry[][] {
  const runs: Run[] = [];
  for (const entry of [...entries].sort((a, b) => a.at - b.at)) {
    const keys = entry.items.map((item) => `${entry.issueId}:${item.fieldId}`);
    let run = runs.find(
      (open) => entry.at - open.entries[open.entries.length - 1].at <= maxGapMs && !keys.some((key) => open.written.has(key)),
    );
    if (!run) runs.push((run = { entries: [], written: new Set() }));
    run.entries.push(entry);
    for (const key of keys) run.written.add(key);
  }
  return runs.map((run) => run.entries);
}

/** Finds runs of changes by one person or rule that hit many work items in a short time, newest first. */
export function detectBursts(entries: HistoryEntry[], rules: BurstRules = DEFAULT_RULES): Burst[] {
  const byAuthor = new Map<string, HistoryEntry[]>();
  // Changes with no author cannot be named or restored as one person's burst.
  for (const entry of entries.filter((candidate) => candidate.authorId !== '')) {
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
