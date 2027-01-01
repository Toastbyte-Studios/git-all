// @vitest-environment happy-dom
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FolderHandle } from '@/lib/agent-folder';
import {
  forgetConnection,
  forgetFolders,
  loadFolder,
  rememberFolder,
  updateFolder,
} from '@/lib/agent-folder-store';
import type { SavedAgentActivity } from '@/lib/types';
import { AgentFolderConnect } from '../AgentFolderConnect';

vi.mock('@/lib/agent-folder-store', () => ({
  loadFolder: vi.fn(async () => undefined),
  rememberFolder: vi.fn(async () => true),
  updateFolder: vi.fn(async () => {}),
  forgetConnection: vi.fn(async () => {}),
  forgetFolders: vi.fn(async () => true),
}));

const SAVED: SavedAgentActivity = {
  activity: [
    {
      source: 'claude',
      days: [{ date: '2026-12-10', sessions: 1, messages: 1 }],
    },
  ],
  removals: 3,
};

const line = (id: string, timestamp: string) =>
  JSON.stringify({
    type: 'user',
    uuid: id,
    sessionId: 's1',
    timestamp,
    origin: { kind: 'human' },
    message: { role: 'user', content: 'PRIVATE PROMPT' },
  });

function folder(
  text = line('1', '2026-12-10T20:00:00Z'),
  permission: PermissionState = 'granted',
) {
  return {
    queryPermission: vi.fn(async () => permission),
    requestPermission: vi.fn(async () => 'granted' as PermissionState),
    async *values() {
      yield {
        kind: 'file',
        name: 'a.jsonl',
        getFile: async () =>
          new File([text], 'a.jsonl', {
            lastModified: Date.parse('2026-12-18T10:00:00Z'),
          }),
      };
    },
  } as unknown as FolderHandle;
}

const fetchMock = vi.fn();
const picker = vi.fn();
const onSaved = vi.fn();
const onBusyChange = vi.fn();

function renderConnect(
  props: Partial<Parameters<typeof AgentFolderConnect>[0]> = {},
) {
  return render(
    <AgentFolderConnect
      source="claude"
      userId="USER1"
      hasActivity={false}
      removals={3}
      disabled={false}
      onSaved={onSaved}
      onBusyChange={onBusyChange}
      {...props}
    />,
  );
}

/** Waits until the remembered folder has been looked up. */
const ready = () =>
  waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith('claude', false));
const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('showDirectoryPicker', picker);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async () => {}) },
  });
  fetchMock.mockImplementation(async () =>
    Response.json({ ok: true, ...SAVED }),
  );
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-18T20:00:00Z') });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadFolder).mockResolvedValue(undefined);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('connecting a folder', () => {
  it('copies the path, then shows what it counted without sending it', async () => {
    picker.mockResolvedValue(folder());
    renderConnect();
    await ready();
    fireEvent.click(button('Connect Claude Code'));

    await screen.findByText(/^Claude Code: 1 prompt on 1 day, Dec 1\d, 2026$/);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringMatching(/\.claude.projects$/),
    );
    expect(picker).toHaveBeenCalledWith({ id: 'gitall-claude', mode: 'read' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rememberFolder).not.toHaveBeenCalled();
  });

  it('sends only dates and counts, and remembers the folder, on Save', async () => {
    const handle = folder();
    picker.mockResolvedValue(handle);
    renderConnect();
    await ready();
    fireEvent.click(button('Connect Claude Code'));
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith(expect.objectContaining(SAVED)),
    );
    const { body } = fetchMock.mock.calls[0][1];
    expect(JSON.parse(body)).toEqual({
      userId: 'USER1',
      activity: [
        {
          source: 'claude',
          days: [{ date: expect.any(String), sessions: 1, messages: 1 }],
        },
      ],
    });
    expect(rememberFolder).toHaveBeenCalledWith('USER1', 'claude', {
      id: expect.any(String),
      handle,
      syncedAt: Date.parse('2026-12-18T20:00:00Z'),
      removals: 3,
    });
    await screen.findByText(/Up to date/);
  });

  it('sends and remembers nothing on Cancel', async () => {
    picker.mockResolvedValue(folder());
    renderConnect();
    await ready();
    fireEvent.click(button('Connect Claude Code'));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

    expect(button('Connect Claude Code')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rememberFolder).not.toHaveBeenCalled();
  });

  it('can be cancelled while it is counting', async () => {
    const handle = folder();
    Object.assign(handle, {
      async *values() {
        await new Promise(() => {});
        yield;
      },
    });
    picker.mockResolvedValue(handle);
    renderConnect();
    await ready();
    fireEvent.click(button('Connect Claude Code'));
    await screen.findByText(/Counting Claude Code prompts/);
    fireEvent.click(button('Cancel'));

    expect(button('Connect Claude Code')).toBeTruthy();
  });

  it('says so when the path could not be copied', async () => {
    vi.mocked(navigator.clipboard.writeText).mockRejectedValue(
      new DOMException('', 'NotAllowedError'),
    );
    picker.mockRejectedValue(new DOMException('', 'AbortError'));
    renderConnect();
    await ready();
    fireEvent.click(button('Connect Claude Code'));

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /couldn’t be copied.*\.claude.projects/,
    );
  });

  it('says nothing when the folder window is closed', async () => {
    picker.mockRejectedValue(new DOMException('', 'AbortError'));
    renderConnect();
    await ready();
    fireEvent.click(button('Connect Claude Code'));

    await ready();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button('Connect Claude Code')).toBeTruthy();
  });

  it('explains when the folder has no prompts in it', async () => {
    picker.mockResolvedValue(folder('{"type":"other"}'));
    renderConnect();
    await ready();
    fireEvent.click(button('Connect Claude Code'));

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /No Claude Code prompts/,
    );
  });

  it('keeps the preview when saving fails', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ error: 'db_unavailable' }, { status: 503 }),
    );
    picker.mockResolvedValue(folder());
    renderConnect();
    await ready();
    fireEvent.click(button('Connect Claude Code'));
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));

    await screen.findByRole('alert');
    expect(button('Save')).toBeTruthy();
    expect(rememberFolder).not.toHaveBeenCalled();
  });

  it('uses a folder input where there is no picker, without remembering', async () => {
    vi.stubGlobal('showDirectoryPicker', undefined);
    const { container } = renderConnect();
    await ready();
    const input = container.querySelector('input[type=file]')!;
    const file = Object.defineProperty(
      new File([line('1', '2026-12-10T20:00:00Z')], 'a.jsonl'),
      'webkitRelativePath',
      { value: 'projects/app/a.jsonl' },
    );
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(rememberFolder).not.toHaveBeenCalled();
  });
});

describe('a remembered folder', () => {
  const remember = (handle: FolderHandle, removals = 3) =>
    vi.mocked(loadFolder).mockResolvedValue({
      handle,
      id: 'connection',
      syncedAt: Date.parse('2026-12-17T20:00:00Z'),
      removals,
    });
  const newPrompt = line('2', '2026-12-18T10:00:00Z');

  it('adds new days by itself when the browser still allows it', async () => {
    remember(folder(newPrompt));
    renderConnect({ hasActivity: true });

    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith(expect.objectContaining(SAVED)),
    );
    expect(loadFolder).toHaveBeenCalledWith('USER1', 'claude');
    await waitFor(() =>
      expect(updateFolder).toHaveBeenCalledWith(
        'USER1',
        'claude',
        expect.objectContaining({
          id: 'connection',
          syncedAt: Date.parse('2026-12-18T20:00:00Z'),
        }),
      ),
    );
  });

  it('sends nothing when there is nothing new', async () => {
    remember(folder(line('1', '2026-12-01T10:00:00Z')));
    renderConnect({ hasActivity: true });

    await screen.findByText(/Up to date/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('waits for a click when the browser wants to ask again', async () => {
    const handle = folder(newPrompt, 'prompt');
    remember(handle);
    renderConnect({ hasActivity: true });

    const update = await screen.findByRole('button', {
      name: 'Update Claude Code',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(update);

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(handle.requestPermission).toHaveBeenCalledWith({ mode: 'read' });
  });

  it('is forgotten, not used, if its activity was removed elsewhere', async () => {
    remember(folder(newPrompt), 2);
    // Something was imported again after the removal.
    renderConnect({ hasActivity: true });
    await ready();

    expect(forgetConnection).toHaveBeenCalledWith(
      'USER1',
      'claude',
      'connection',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(button('Connect Claude Code')).toBeTruthy();
  });

  it('is forgotten if its activity is removed after the page loaded', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ error: 'activity_removed' }, { status: 409 }),
    );
    remember(folder(newPrompt));
    renderConnect({ hasActivity: true });

    expect((await screen.findByRole('alert')).textContent).toMatch(/removed/);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).removals).toBe(3);
    expect(forgetConnection).toHaveBeenCalledWith(
      'USER1',
      'claude',
      'connection',
    );
    expect(button('Connect Claude Code')).toBeTruthy();
  });

  it('cannot be cancelled once it is sending', async () => {
    let finish: (response: Response) => void = () => {};
    fetchMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    );
    remember(folder(newPrompt));
    renderConnect({ hasActivity: true });

    await screen.findByText(/Saving new Claude Code days/);
    expect(screen.queryByRole('button')).toBeNull();
    // Keeps removal blocked.
    expect(onBusyChange).toHaveBeenLastCalledWith('claude', true);

    finish(Response.json({ ok: true, ...SAVED }));
    await screen.findByText(/Up to date/);
  });

  it('can still be updated when checking permission fails', async () => {
    const handle = folder(newPrompt);
    vi.mocked(handle.queryPermission).mockRejectedValue(
      new DOMException('', 'InvalidStateError'),
    );
    remember(handle);
    renderConnect({ hasActivity: true });

    expect(
      await screen.findByRole('button', { name: 'Update Claude Code' }),
    ).toBeTruthy();
  });

  it('sends nothing if it was disconnected in another tab', async () => {
    remember(folder(newPrompt, 'prompt'));
    renderConnect({ hasActivity: true });
    const update = await screen.findByRole('button', {
      name: 'Update Claude Code',
    });
    vi.mocked(loadFolder).mockResolvedValue(undefined);
    fireEvent.click(update);

    await screen.findByRole('button', { name: 'Connect Claude Code' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('explains what to do when reading is not allowed', async () => {
    const handle = folder(newPrompt, 'prompt');
    vi.mocked(handle.requestPermission).mockResolvedValue('denied');
    remember(handle);
    renderConnect({ hasActivity: true });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Update Claude Code' }),
    );

    expect((await screen.findByRole('alert')).textContent).toMatch(/allow it/);
    expect(button('Update Claude Code')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stays connected when the browser cannot forget it', async () => {
    remember(folder(line('1', '2026-12-01T10:00:00Z')));
    renderConnect({ hasActivity: true });
    vi.mocked(forgetFolders).mockResolvedValueOnce(false);
    fireEvent.click(await screen.findByRole('button', { name: /Disconnect/ }));

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /still connected/,
    );
    expect(button(/Disconnect/)).toBeTruthy();
  });

  it('can be disconnected without removing activity', async () => {
    remember(folder(newPrompt));
    renderConnect({ hasActivity: true });
    fireEvent.click(await screen.findByRole('button', { name: /Disconnect/ }));

    await screen.findByRole('button', { name: 'Connect Claude Code' });
    expect(forgetFolders).toHaveBeenCalledWith('USER1', 'claude');
    expect(
      fetchMock.mock.calls.every(([, init]) => init.method === 'POST'),
    ).toBe(true);
  });

  it('offers to connect again when the folder is gone', async () => {
    const handle = folder(newPrompt);
    Object.assign(handle, {
      async *values() {
        throw new DOMException('', 'NotFoundError');
      },
    });
    remember(handle);
    renderConnect({ hasActivity: true });

    expect((await screen.findByRole('alert')).textContent).toMatch(/moved/);
    expect(button('Connect Claude Code')).toBeTruthy();
  });

  it('stops counting when the page is left', async () => {
    let release = () => {};
    const handle = folder(newPrompt);
    Object.assign(handle, {
      queryPermission: () =>
        new Promise<PermissionState>((resolve) => {
          release = () => resolve('granted');
        }),
    });
    remember(handle);
    const { unmount } = renderConnect({ hasActivity: true });
    await waitFor(() => expect(loadFolder).toHaveBeenCalled());
    await act(async () => {});
    unmount();
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it('asks people on phones to use their computer', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone');
  renderConnect();
  await ready();

  expect(screen.getByText(/on the computer where you use/)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  vi.restoreAllMocks();
});
