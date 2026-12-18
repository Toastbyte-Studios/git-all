// @vitest-environment happy-dom
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WhoAmIClient } from '../WhoAmIClient';
import type { ClientSession } from '../page';

interface PeriodProps {
  onPeriodChange: (period: string) => void;
  onCustomFromChange: (value: string) => void;
  onCustomToChange: (value: string) => void;
}

const seen = vi.hoisted(() => ({
  range: null as { from: string; to: string } | null,
  period: null as unknown,
}));

vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/components/ContributionsView', () => ({
  ContributionsView: () => null,
}));
vi.mock('@/components/TimePeriodSelector', () => ({
  TimePeriodSelector: (props: unknown) => {
    seen.period = props;
    return null;
  },
}));
vi.mock('@/components/AgentActivityPanel', () => ({
  AgentActivityPanel: ({ range }: { range: { from: string; to: string } }) => {
    seen.range = range;
    return null;
  },
}));

const SESSION: ClientSession = {
  primary: 'github',
  connections: {},
  availableProviders: ['github'],
  handle: 'octocat',
  isPublic: false,
  showAgentAttribution: false,
  agentActivity: { activity: [], removals: 0 },
  userId: 'USER1',
};

/** Makes the browser's local date differ from the UTC date. */
function setLocalDate(year: number, month: number, day: number) {
  vi.spyOn(Date.prototype, 'getFullYear').mockReturnValue(year);
  vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(month - 1);
  vi.spyOn(Date.prototype, 'getDate').mockReturnValue(day);
}

function chooseCustomRange(from: string, to: string) {
  const controls = () => seen.period as PeriodProps;
  act(() => controls().onPeriodChange('custom'));
  act(() => controls().onCustomFromChange(from));
  act(() => controls().onCustomToChange(to));
}

describe('WhoAmIClient agent activity range', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({
      toFake: ['Date'],
      now: new Date('2026-12-16T20:00:00Z'),
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('ends presets on the local date, which can be ahead of UTC', () => {
    setLocalDate(2026, 12, 17);
    render(<WhoAmIClient session={SESSION} />);

    expect(seen.range).toEqual({ from: '2025-12-18', to: '2026-12-17' });
  });

  it('moves on to the new day when the owner comes back to the page', () => {
    setLocalDate(2026, 12, 16);
    render(<WhoAmIClient session={SESSION} />);
    setLocalDate(2026, 12, 17);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    expect(seen.range?.to).toBe('2026-12-17');
  });

  it('uses a valid custom range as entered', () => {
    render(<WhoAmIClient session={SESSION} />);
    chooseCustomRange('2026-01-01', '2026-02-01');

    expect(seen.range).toEqual({ from: '2026-01-01', to: '2026-02-01' });
  });

  it('never passes on a custom range longer than a year', () => {
    render(<WhoAmIClient session={SESSION} />);
    chooseCustomRange('0202-01-01', '2026-02-01');

    expect(seen.range).toEqual({ from: '2025-12-17', to: '2026-12-16' });
  });
});
