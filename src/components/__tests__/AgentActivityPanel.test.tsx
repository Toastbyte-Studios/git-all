// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentActivity } from '@/lib/types';
import { AgentActivityPanel } from '../AgentActivityPanel';

const RANGE = { from: '2025-12-17', to: '2026-12-16' };
const SAVED: AgentActivity[] = [
  {
    source: 'claude',
    days: [
      { date: '2025-06-01', sessions: 1, messages: 50 },
      { date: '2026-12-01', sessions: 1, messages: 2 },
      { date: '2026-12-03', sessions: 2, messages: 3 },
    ],
  },
];
const TEXT =
  'gitall-activity v1\nclaude 2026-12-01 1 2\nclaude 2026-12-03 2 3\ncodex 2026-08-20 1 1\n';

const fetchMock = vi.fn();

function renderPanel(initialActivity: AgentActivity[] = []) {
  return render(
    <AgentActivityPanel
      initialActivity={initialActivity}
      range={RANGE}
      userId="USER1"
    />,
  );
}

const paste = (value: string) =>
  fireEvent.change(screen.getByLabelText(/Paste/), { target: { value } });

beforeEach(() => {
  window.history.replaceState(null, '', '/whoami?import=agent-activity');
  vi.stubGlobal('fetch', fetchMock);
  // The preview rejects dates in the future.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-16T20:00:00Z') });
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('AgentActivityPanel', () => {
  it('stays hidden until there is something to show or import', () => {
    window.history.replaceState(null, '', '/whoami');

    expect(renderPanel().container.innerHTML).toBe('');
  });

  it('previews pasted activity without sending it', () => {
    renderPanel();
    paste(TEXT);

    expect(screen.getByText(/Claude Code: 5 prompts on 2 days/)).toBeTruthy();
    expect(screen.getByText(/Codex: 1 prompt on 1 day/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('explains damaged text and does not offer to save it', () => {
    renderPanel();
    paste('gitall-activity v1\nclaude 2026-12-01');

    expect(screen.getByRole('alert').textContent).toMatch(/isn’t complete/);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('saves on click and shows what the server has', async () => {
    fetchMock.mockResolvedValue(Response.json({ ok: true, activity: SAVED }));
    renderPanel();
    paste(TEXT);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(
        screen.getByText('5 prompts on 2 days in this period'),
      ).toBeTruthy(),
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/profile/agent-activity');
    expect(JSON.parse(init.body).activity).toHaveLength(2);
    expect(screen.queryByLabelText(/Paste/)).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('keeps the pasted text when saving fails', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ error: 'db_unavailable' }, { status: 503 }),
    );
    renderPanel();
    paste(TEXT);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect((screen.getByLabelText(/Paste/) as HTMLTextAreaElement).value).toBe(
      TEXT,
    );
  });

  it('says the activity is private and self-reported', () => {
    renderPanel(SAVED);

    expect(screen.getByText(/Self-reported.*Only you can see it/)).toBeTruthy();
  });

  it('removes activity only after confirming', async () => {
    window.history.replaceState(null, '', '/whoami');
    fetchMock.mockResolvedValue(Response.json({ ok: true }));
    const { container } = renderPanel(SAVED);

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove all' }));

    await waitFor(() => expect(container.innerHTML).toBe(''));
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
  });
});
