import { describe, it, expect } from 'vitest';
import {
  agentActivityCalendar,
  mergeSavedActivity,
  parseAgentActivity,
  parseAgentActivityText,
  summarizeAgentActivity,
} from '../agent-activity';

const NOW = new Date('2026-12-16T20:00:00Z');
const day = (date: string, sessions = 1, messages = 1) => ({
  date,
  sessions,
  messages,
});

describe('parseAgentActivity', () => {
  it('accepts valid activity and sorts days oldest first', () => {
    const input = [
      { source: 'codex', days: [day('2026-12-02'), day('2026-12-01', 2, 5)] },
    ];

    expect(parseAgentActivity(input, NOW)).toEqual([
      { source: 'codex', days: [day('2026-12-01', 2, 5), day('2026-12-02')] },
    ]);
  });

  it('keeps only the fields it knows', () => {
    const input = [
      {
        source: 'claude',
        prompt: 'private',
        days: [{ ...day('2026-12-01'), project: 'secret' }],
      },
    ];

    expect(parseAgentActivity(input, NOW)).toEqual([
      { source: 'claude', days: [day('2026-12-01')] },
    ]);
  });

  it('allows tomorrow in UTC, for people ahead of it', () => {
    const on = (date: string) =>
      parseAgentActivity([{ source: 'claude', days: [day(date)] }], NOW);

    expect(on('2026-12-17')).not.toBeNull();
    expect(on('2026-12-18')).toBeNull();
  });

  it.each([
    ['something other than a list', { source: 'claude', days: [] }],
    ['an empty list', []],
    ['no days at all', [{ source: 'claude', days: [] }]],
    ['an unknown agent', [{ source: 'cursor', days: [day('2026-12-01')] }]],
    [
      'the same agent twice',
      [
        { source: 'claude', days: [day('2026-12-01')] },
        { source: 'claude', days: [day('2026-12-02')] },
      ],
    ],
    [
      'the same day twice',
      [{ source: 'claude', days: [day('2026-12-01'), day('2026-12-01')] }],
    ],
    [
      'a date that does not exist',
      [{ source: 'claude', days: [day('2026-02-30')] }],
    ],
    [
      'a date before these agents existed',
      [{ source: 'claude', days: [day('2023-12-31')] }],
    ],
    ['zero', [{ source: 'claude', days: [day('2026-12-01', 0, 0)] }]],
    ['a fraction', [{ source: 'claude', days: [day('2026-12-01', 1, 1.5)] }]],
    [
      'more sessions than prompts',
      [{ source: 'claude', days: [day('2026-12-01', 3, 2)] }],
    ],
    [
      'an implausibly large count',
      [{ source: 'claude', days: [day('2026-12-01', 1, 10_001)] }],
    ],
  ])('rejects %s', (_label, input) => {
    expect(parseAgentActivity(input, NOW)).toBeNull();
  });
});

describe('parseAgentActivityText', () => {
  it('reads the copied text, ignoring stray whitespace', () => {
    const text =
      '\n gitall-activity v1\r\nclaude 2026-12-01 1 2\r\n' +
      'codex 2026-08-20 1 1\r\nclaude 2026-12-03 2 2  \n\n';

    expect(parseAgentActivityText(text, NOW)).toEqual([
      {
        source: 'claude',
        days: [day('2026-12-01', 1, 2), day('2026-12-03', 2, 2)],
      },
      { source: 'codex', days: [day('2026-08-20')] },
    ]);
  });

  it.each([
    ['nothing', ''],
    ['unrelated text', 'hello'],
    ['a newer version', 'gitall-activity v2\nclaude 2026-12-01 1 1'],
    ['only the first line', 'gitall-activity v1'],
    ['a line cut short', 'gitall-activity v1\nclaude 2026-12-01 1'],
    ['an extra value', 'gitall-activity v1\nclaude 2026-12-01 1 1 1'],
    [
      'a number in another notation',
      'gitall-activity v1\nclaude 2026-12-01 1 1e3',
    ],
  ])('rejects %s', (_label, text) => {
    expect(parseAgentActivityText(text, NOW)).toBeNull();
  });
});

describe('summarizeAgentActivity', () => {
  it('totals the days', () => {
    expect(
      summarizeAgentActivity([
        day('2026-12-01', 1, 2),
        day('2026-12-03', 2, 3),
      ]),
    ).toEqual({
      activeDays: 2,
      prompts: 5,
      from: '2026-12-01',
      to: '2026-12-03',
    });
  });

  it('returns null when there are no days', () => {
    expect(summarizeAgentActivity([])).toBeNull();
  });
});

describe('agentActivityCalendar', () => {
  it('fills every day in the range and leaves out the rest', () => {
    const days = [day('2026-11-30', 1, 9), day('2026-12-02', 1, 4)];

    expect(
      agentActivityCalendar(days, { from: '2026-12-01', to: '2026-12-03' }),
    ).toEqual([
      { date: '2026-12-01', count: 0, level: 0 },
      { date: '2026-12-02', count: 4, level: 2 },
      { date: '2026-12-03', count: 0, level: 0 },
    ]);
  });
});

describe('mergeSavedActivity', () => {
  const saved = (removals: number, ...days: Array<[string, number]>) => ({
    removals,
    activity: [
      {
        source: 'claude' as const,
        days: days.map(([date, messages]) => ({ date, sessions: 1, messages })),
      },
    ],
  });
  const early = saved(0, ['2026-12-01', 5], ['2026-12-02', 1]);
  const late = saved(0, ['2026-12-02', 4], ['2026-12-03', 1]);
  const both = saved(
    0,
    ['2026-12-01', 5],
    ['2026-12-02', 4],
    ['2026-12-03', 1],
  );

  it('gives the same result whichever reply arrives first', () => {
    expect(mergeSavedActivity(early, late)).toEqual(both);
    expect(mergeSavedActivity(late, early)).toEqual(both);
  });

  it('never brings back what was there before a removal', () => {
    const after = saved(1, ['2026-12-04', 1]);

    expect(mergeSavedActivity(early, after)).toEqual(after);
    expect(mergeSavedActivity(after, early)).toEqual(after);
  });
});
