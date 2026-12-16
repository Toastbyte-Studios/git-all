import { describe, it, expect } from 'vitest';
import { parseAgentActivityText } from '../../../src/lib/agent-activity';
import { formatActivity } from '../format';
import type { AgentActivity } from '../../../src/lib/types';

const ACTIVITY: AgentActivity[] = [
  {
    source: 'claude',
    days: [
      { date: '2026-12-01', sessions: 1, messages: 2 },
      { date: '2026-12-03', sessions: 2, messages: 2 },
    ],
  },
  { source: 'codex', days: [] },
];

describe('formatActivity', () => {
  it('writes one readable line per agent and day', () => {
    expect(formatActivity(ACTIVITY)).toBe(
      'gitall-activity v1\nclaude 2026-12-01 1 2\nclaude 2026-12-03 2 2\n',
    );
  });

  it('writes text the website can read back', () => {
    expect(
      parseAgentActivityText(
        formatActivity(ACTIVITY),
        new Date('2026-12-16T20:00:00Z'),
      ),
    ).toEqual([ACTIVITY[0]]);
  });
});
