// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetFolders } from '@/lib/agent-folder-store';
import type { AgentActivity } from '@/lib/types';
import { AgentActivityPanel } from '../AgentActivityPanel';

vi.mock('@/lib/agent-folder-store', () => ({
  loadFolder: vi.fn(async () => undefined),
  rememberFolder: vi.fn(async () => true),
  updateFolder: vi.fn(async () => {}),
  forgetConnection: vi.fn(async () => {}),
  forgetFolders: vi.fn(async () => true),
}));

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

function renderPanel(activity: AgentActivity[] | null = []) {
  return render(
    <AgentActivityPanel
      initialActivity={activity && { activity, removals: 0 }}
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
  it('offers to connect both agents, and nothing to remove, at first', () => {
    window.history.replaceState(null, '', '/whoami');
    renderPanel();

    expect(
      screen.getByRole('button', { name: 'Connect Claude Code' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Connect Codex' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
    expect(screen.queryByLabelText(/Paste/)).toBeNull();
  });

  it('shows nothing to someone without a profile', () => {
    const { container } = render(
      <AgentActivityPanel
        initialActivity={{ activity: [], removals: 0 }}
        range={RANGE}
        userId={null}
      />,
    );

    expect(container.innerHTML).toBe('');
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
    fetchMock.mockResolvedValue(
      Response.json({ ok: true, activity: SAVED, removals: 0 }),
    );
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

  it('locks the text while it is being saved', async () => {
    let finish: (response: Response) => void = () => {};
    fetchMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    );
    renderPanel();
    paste(TEXT);
    const box = screen.getByLabelText(/Paste/) as HTMLTextAreaElement;
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(box.disabled).toBe(true);

    finish(Response.json({ error: 'db_unavailable' }, { status: 503 }));
    await waitFor(() => expect(box.disabled).toBe(false));
  });

  it('lists each day in the period for people who cannot hover', () => {
    renderPanel(SAVED);

    const table = screen.getByRole('table', { name: 'Claude Code by day' });
    const rows = Array.from(table.querySelectorAll('tbody tr')).map((row) =>
      Array.from(row.children).map((cell) => cell.textContent),
    );
    expect(rows).toEqual([
      ['Dec 3, 2026', '3', '2'],
      ['Dec 1, 2026', '2', '1'],
    ]);
  });

  it('formats numbers the same on the server and in every browser', () => {
    renderPanel([
      {
        source: 'codex',
        days: [{ date: '2026-12-01', sessions: 1, messages: 1234 }],
      },
    ]);
    const localized = vi.spyOn(Number.prototype, 'toLocaleString');
    renderPanel([
      {
        source: 'codex',
        days: [{ date: '2026-12-01', sessions: 1, messages: 1234 }],
      },
    ]);

    expect(screen.getAllByText(/^1,234 prompts on 1 day/)).toHaveLength(2);
    for (const [locale] of localized.mock.calls) expect(locale).toBe('en-US');
    localized.mockRestore();
  });

  it('says when saved activity could not be loaded', () => {
    window.history.replaceState(null, '', '/whoami');
    renderPanel(null);

    expect(screen.getByRole('alert').textContent).toMatch(/couldn’t be loaded/);
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
  });

  it('shows activity the server sends after a refresh', () => {
    window.history.replaceState(null, '', '/whoami');
    const { rerender } = renderPanel(SAVED);
    const refreshWith = (activity: AgentActivity[], removals: number) =>
      rerender(
        <AgentActivityPanel
          initialActivity={{ activity, removals }}
          range={RANGE}
          userId="USER1"
        />,
      );

    refreshWith([{ source: 'codex', days: SAVED[0].days }], 0);
    expect(screen.getByRole('heading', { name: 'Codex' })).toBeTruthy();
    // Sent before that was saved.
    refreshWith(SAVED, 0);
    expect(screen.getByRole('heading', { name: 'Codex' })).toBeTruthy();
    refreshWith([], 1);
    expect(screen.queryByRole('heading', { name: 'Codex' })).toBeNull();
  });

  it('says the activity is private and self-reported', () => {
    renderPanel(SAVED);

    expect(
      screen.getByText(/self-reported, and only you can see it/),
    ).toBeTruthy();
  });

  it('removes activity only after confirming', async () => {
    window.history.replaceState(null, '', '/whoami');
    fetchMock.mockResolvedValue(
      Response.json({ ok: true, activity: [], removals: 1 }),
    );
    renderPanel(SAVED);
    const remove = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Remove agent activity',
    });
    // Not while the Connect controls are still busy.
    await waitFor(() => expect(remove.disabled).toBe(false));

    fireEvent.click(remove);
    expect(fetchMock).not.toHaveBeenCalled();
    // Anything saved now could be erased by the removal.
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Connect Codex' })
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Remove all' }));

    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Claude Code' })).toBeNull(),
    );
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: 'DELETE',
      body: JSON.stringify({ userId: 'USER1' }),
    });
    // Or the next visit would add it all back.
    expect(forgetFolders).toHaveBeenCalledWith('USER1');
  });
});
