import { formatUtcDate, parseDateInput } from './contribution-period';
import type {
  AgentActivity,
  AgentActivityDay,
  AgentActivitySource,
  ContributionData,
  SavedAgentActivity,
} from './types';

export const AGENT_ACTIVITY_LABELS: Record<AgentActivitySource, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
};

/** First line of the text the sync command copies. Bump it if the lines change. */
const TEXT_HEADER = 'gitall-activity v1';

/** Neither Claude Code nor Codex existed before this. */
const EARLIEST_DATE = '2025-01-01';

/** Far more than a person can type in a day. Catches damaged input. */
const MAX_DAILY_PROMPTS = 10_000;

const DAY_MS = 24 * 60 * 60 * 1000;

function isSource(value: unknown): value is AgentActivitySource {
  return (
    typeof value === 'string' && Object.hasOwn(AGENT_ACTIVITY_LABELS, value)
  );
}

function parseDay(value: unknown, latestDate: string): AgentActivityDay | null {
  if (!value || typeof value !== 'object') return null;
  const { date, sessions, messages } = value as Record<string, unknown>;

  if (typeof date !== 'string' || !parseDateInput(date)) return null;
  if (date < EARLIEST_DATE || date > latestDate) return null;
  if (!Number.isInteger(sessions) || !Number.isInteger(messages)) return null;

  const day = {
    date,
    sessions: sessions as number,
    messages: messages as number,
  };
  // A session only counts on a day if it has a prompt that day.
  const plausible =
    day.sessions >= 1 &&
    day.sessions <= day.messages &&
    day.messages <= MAX_DAILY_PROMPTS;
  return plausible ? day : null;
}

/**
 * Validates imported activity. Returns `null` if any part of it is invalid,
 * so a damaged import is refused rather than partly saved. Unknown fields are
 * dropped.
 *
 * This checks that the numbers are plausible, not that they are true: the
 * owner's machine is the only source, so activity is always self-reported.
 */
export function parseAgentActivity(
  input: unknown,
  now = new Date(),
): AgentActivity[] | null {
  if (!Array.isArray(input)) return null;
  // Days are local to the owner, who may be ahead of UTC.
  const latestDate = formatUtcDate(new Date(now.getTime() + DAY_MS));

  const activity = new Map<AgentActivitySource, AgentActivityDay[]>();
  for (const entry of input) {
    if (!entry || typeof entry !== 'object') return null;
    const { source, days } = entry as Record<string, unknown>;
    if (!isSource(source) || activity.has(source)) return null;
    if (!Array.isArray(days) || days.length === 0) return null;

    const byDate = new Map<string, AgentActivityDay>();
    for (const value of days) {
      const day = parseDay(value, latestDate);
      if (!day || byDate.has(day.date)) return null;
      byDate.set(day.date, day);
    }
    activity.set(
      source,
      [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
    );
  }

  return activity.size > 0
    ? [...activity].map(([source, days]) => ({ source, days }))
    : null;
}

/**
 * Reads the text the sync command copies: a header, then one
 * `<agent> <date> <sessions> <prompts>` line per day. It is plain text so
 * people can see exactly what they are about to share.
 */
export function parseAgentActivityText(
  text: string,
  now = new Date(),
): AgentActivity[] | null {
  const [header, ...lines] = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (header !== TEXT_HEADER) return null;

  const activity = new Map<string, unknown[]>();
  for (const line of lines) {
    const match = /^(\S+) (\S+) (\d+) (\d+)$/.exec(line);
    if (!match) return null;
    const [, source, date, sessions, messages] = match;
    const days = activity.get(source) ?? [];
    days.push({ date, sessions: Number(sessions), messages: Number(messages) });
    activity.set(source, days);
  }

  return parseAgentActivity(
    [...activity].map(([source, days]) => ({ source, days })),
    now,
  );
}

/** Keeps the higher of each count, as the server does. */
function mergeAgentActivity(...sets: AgentActivity[][]): AgentActivity[] {
  return (Object.keys(AGENT_ACTIVITY_LABELS) as AgentActivitySource[]).flatMap(
    (source) => {
      const days = new Map<string, AgentActivityDay>();
      for (const entry of sets.flat()) {
        if (entry.source !== source) continue;
        for (const day of entry.days) {
          const other = days.get(day.date);
          days.set(day.date, {
            date: day.date,
            sessions: Math.max(day.sessions, other?.sessions ?? 0),
            messages: Math.max(day.messages, other?.messages ?? 0),
          });
        }
      }
      if (days.size === 0) return [];
      return {
        source,
        days: [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
      };
    },
  );
}

/**
 * Applies a reply or refresh to what is already shown. They can arrive in any
 * order, so anything from before a removal is ignored.
 */
export function mergeSavedActivity(
  current: SavedAgentActivity | null,
  incoming: SavedAgentActivity,
): SavedAgentActivity {
  if (!current || incoming.removals > current.removals) return incoming;
  if (incoming.removals < current.removals) return current;
  return {
    removals: current.removals,
    activity: mergeAgentActivity(current.activity, incoming.activity),
  };
}

export interface AgentActivitySummary {
  activeDays: number;
  prompts: number;
  from: string;
  to: string;
}

/** Totals for `days`, which must be oldest first. `null` if there are none. */
export function summarizeAgentActivity(
  days: AgentActivityDay[],
): AgentActivitySummary | null {
  if (days.length === 0) return null;
  return {
    activeDays: days.length,
    prompts: days.reduce((total, day) => total + day.messages, 0),
    from: days[0].date,
    to: days[days.length - 1].date,
  };
}

/** Prompts for every day in `range`, inclusive, for the heatmap. */
export function agentActivityCalendar(
  days: AgentActivityDay[],
  range: { from: string; to: string },
): ContributionData['calendar'] {
  const prompts = new Map(days.map((day) => [day.date, day.messages]));
  const calendar: ContributionData['calendar'] = [];
  const end = parseDateInput(range.to);
  for (
    let date = parseDateInput(range.from);
    date && end && date <= end;
    date = new Date(date.getTime() + DAY_MS)
  ) {
    const key = formatUtcDate(date);
    const count = prompts.get(key) ?? 0;
    calendar.push({ date: key, count, level: promptLevel(count) });
  }
  return calendar;
}

/** The same steps the contribution heatmaps use. */
function promptLevel(count: number): number {
  if (count === 0) return 0;
  if (count <= 3) return 1;
  if (count <= 7) return 2;
  if (count <= 15) return 3;
  return 4;
}
