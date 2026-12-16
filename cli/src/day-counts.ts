import type { AgentActivityDay } from '../../src/lib/types';

/** One prompt a person typed. Deliberately has no room for what it said. */
export interface Prompt {
  /** Stable ID, when the agent records one. Used to drop copies. */
  id?: string;
  sessionId: string;
  /** ISO 8601, as recorded by the agent. */
  timestamp: string;
}

/**
 * Totals prompts and distinct sessions per calendar day, oldest first.
 *
 * Days are local, so late-night work lands on the date the person would
 * expect. A session counts on every day it has a prompt. Resuming or forking
 * a session can copy earlier prompts into a new file, so a repeated ID counts
 * once, for the session that came first.
 *
 * @param timeZone IANA name. Defaults to the machine's own time zone.
 */
export function countByDay(
  prompts: Iterable<Prompt>,
  timeZone?: string,
): AgentActivityDay[] {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const seen = new Set<string>();
  const days = new Map<string, { sessions: Set<string>; messages: number }>();

  for (const prompt of prompts) {
    const at = new Date(prompt.timestamp);
    if (Number.isNaN(at.getTime())) continue;

    if (prompt.id !== undefined) {
      if (seen.has(prompt.id)) continue;
      seen.add(prompt.id);
    }

    const date = toIsoDate(format, at);
    let day = days.get(date);
    if (!day) {
      day = { sessions: new Set(), messages: 0 };
      days.set(date, day);
    }
    day.sessions.add(prompt.sessionId);
    day.messages += 1;
  }

  return [...days]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, { sessions, messages }]) => ({
      date,
      sessions: sessions.size,
      messages,
    }));
}

function toIsoDate(format: Intl.DateTimeFormat, at: Date): string {
  const parts = Object.fromEntries(
    format.formatToParts(at).map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}
