import {
  AGENT_ACTIVITY_LABELS,
  summarizeAgentActivity,
} from '@/lib/agent-activity';
import type { AgentActivity } from '@/lib/types';

// Fixed, because the server renders these too and may use another default.
export const LOCALE = 'en-US';

export const plural = (count: number, noun: string) =>
  `${count.toLocaleString(LOCALE)} ${noun}${count === 1 ? '' : 's'}`;

export const formatDate = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString(LOCALE, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

/** For example "Codex: 10 prompts on 6 days, Dec 16, 2025 to Aug 20, 2026". */
export function describeActivity({ source, days }: AgentActivity): string {
  const label = AGENT_ACTIVITY_LABELS[source];
  const summary = summarizeAgentActivity(days);
  if (!summary) return `${label}: no prompts`;
  const from = formatDate(summary.from);
  const to = formatDate(summary.to);
  return (
    `${label}: ${plural(summary.prompts, 'prompt')} on ` +
    `${plural(summary.activeDays, 'day')}, ` +
    (from === to ? from : `${from} to ${to}`)
  );
}

export const buttonClass =
  'text-xs px-3 py-1 rounded transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

export const buttonStyle = {
  background: 'var(--bg)',
  border: '1px solid var(--border)',
  color: 'var(--text-secondary)',
};

export const primaryButtonStyle = {
  background: 'var(--accent)',
  border: '1px solid var(--accent)',
  color: 'var(--on-accent)',
};
