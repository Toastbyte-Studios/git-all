import { describe, it, expect } from 'vitest';
import { countByDay } from '../day-counts';

const TZ = 'America/Los_Angeles';

describe('countByDay', () => {
  it('counts prompts and distinct sessions per day, oldest first', () => {
    const prompts = [
      { sessionId: 'b', timestamp: '2026-12-04T20:00:00Z' },
      { sessionId: 'a', timestamp: '2026-12-03T20:00:00Z' },
      { sessionId: 'a', timestamp: '2026-12-04T18:00:00Z' },
      { sessionId: 'a', timestamp: '2026-12-04T19:00:00Z' },
    ];

    expect(countByDay(prompts, TZ)).toEqual([
      { date: '2026-12-03', sessions: 1, messages: 1 },
      { date: '2026-12-04', sessions: 2, messages: 3 },
    ]);
  });

  it('uses the local day, not the UTC day', () => {
    const prompts = [{ sessionId: 'a', timestamp: '2026-08-21T06:30:00Z' }];

    expect(countByDay(prompts, TZ)[0].date).toBe('2026-08-20');
    expect(countByDay(prompts, 'UTC')[0].date).toBe('2026-08-21');
  });

  it('counts a session on both sides of midnight', () => {
    const prompts = [
      { sessionId: 'a', timestamp: '2026-12-05T07:59:00Z' },
      { sessionId: 'a', timestamp: '2026-12-05T08:01:00Z' },
    ];

    expect(countByDay(prompts, TZ)).toEqual([
      { date: '2026-12-04', sessions: 1, messages: 1 },
      { date: '2026-12-05', sessions: 1, messages: 1 },
    ]);
  });

  it('counts a prompt copied into another session once', () => {
    const prompts = [
      { id: 'p1', sessionId: 'a', timestamp: '2026-12-04T20:00:00Z' },
      { id: 'p1', sessionId: 'b', timestamp: '2026-12-04T20:00:00Z' },
    ];

    expect(countByDay(prompts, TZ)).toEqual([
      { date: '2026-12-04', sessions: 1, messages: 1 },
    ]);
  });

  it('ignores prompts without a usable timestamp', () => {
    expect(countByDay([{ sessionId: 'a', timestamp: 'nope' }], TZ)).toEqual([]);
  });
});
