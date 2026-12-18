'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  buttonClass,
  buttonStyle,
  describeActivity,
  LOCALE,
  plural,
  primaryButtonStyle,
} from '@/components/agent-activity-ui';
import {
  AGENT_ACTIVITY_LABELS,
  parseAgentActivity,
} from '@/lib/agent-activity';
import { ActivityError, saveActivity } from '@/lib/agent-activity-client';
import {
  countSessionFiles,
  filesFromHandle,
  filesFromInput,
  getFolderPicker,
  getPlatform,
  isNamed,
  sessionFolderPath,
  type FolderHandle,
  type Platform,
  type SessionFile,
} from '@/lib/agent-folder';
import {
  forgetConnection,
  forgetFolders,
  loadFolder,
  rememberFolder,
  updateFolder,
  type RememberedFolder,
} from '@/lib/agent-folder-store';
import type {
  AgentActivityDay,
  AgentActivitySource,
  SavedAgentActivity,
} from '@/lib/types';

type Status =
  /** Looking for a remembered folder. */
  | { step: 'checking' }
  | { step: 'disconnected' }
  /** Remembered, but the browser wants a click before it allows reading. */
  | { step: 'paused'; folder: RememberedFolder }
  | {
      step: 'counting';
      done: number;
      total: number;
      /** Set when updating, so that Cancel can go back to it. */
      folder?: RememberedFolder;
    }
  /** Sending an update. Too late to cancel, because it may have arrived. */
  | { step: 'sending' }
  | {
      step: 'preview' | 'saving';
      days: AgentActivityDay[];
      startedAt: number;
      /** Only set where the browser can remember it. */
      handle?: FolderHandle;
    }
  | { step: 'connected' };

const BUSY = new Set<Status['step']>([
  'checking',
  'counting',
  'sending',
  'saving',
]);

const HOW_TO_PASTE: Record<Exclude<Platform, 'mobile'>, string> = {
  mac: 'press Cmd+Shift+G, paste it, press Return and choose Open',
  windows: 'paste it into the Folder box and choose Select Folder',
  linux: 'press Ctrl+L, paste it and choose Open',
};

/** The local calendar date, as `YYYY-MM-DD`. */
function localDate(time: number): string {
  const date = new Date(time);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const neverChanges = () => () => {};

interface AgentFolderConnectProps {
  source: AgentActivitySource;
  userId: string;
  /** Whether any activity from this agent is saved. */
  hasActivity: boolean;
  /** How many times the account's activity has been removed. */
  removals: number;
  disabled: boolean;
  /** Called with everything on the account when a save finishes. */
  onSaved: (saved: SavedAgentActivity) => void;
  onBusyChange: (source: AgentActivitySource, busy: boolean) => void;
}

/**
 * Connects one agent by reading its session folder in the browser. The first
 * time, the owner picks the folder and checks the counts before anything is
 * sent. Chromium can then remember the folder, and later visits add new days.
 */
export function AgentFolderConnect({
  source,
  userId,
  hasActivity,
  removals,
  disabled,
  onSaved,
  onBusyChange,
}: AgentFolderConnectProps) {
  const label = AGENT_ACTIVITY_LABELS[source];
  const [status, setStatus] = useState<Status>({ step: 'checking' });
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const platform = useSyncExternalStore<Platform | null>(
    neverChanges,
    getPlatform,
    () => null,
  );

  const busy = BUSY.has(status.step);
  useEffect(() => onBusyChange(source, busy), [source, busy, onBusyChange]);

  /** Starts something that Cancel, or leaving the page, can stop. */
  const begin = useCallback(() => {
    controller.current?.abort();
    controller.current = new AbortController();
    return controller.current.signal;
  }, []);

  const count = useCallback(
    async (
      list: () => Promise<SessionFile[]>,
      signal: AbortSignal,
      folder?: RememberedFolder,
    ) => {
      setStatus({ step: 'counting', done: 0, total: 0, folder });
      const files = await list();
      return countSessionFiles(source, files, {
        since: folder && localDate(folder.syncedAt),
        signal,
        onProgress: (done, total) => {
          if (!signal.aborted) {
            setStatus({ step: 'counting', done, total, folder });
          }
        },
      });
    },
    [source],
  );

  /** Adds anything new from a remembered folder, without a preview. */
  const update = useCallback(
    async (folder: RememberedFolder, signal: AbortSignal) => {
      const { handle } = folder;
      const startedAt = Date.now();
      try {
        const days = await count(
          () => filesFromHandle(source, handle, signal),
          signal,
          folder,
        );
        // It may have been disconnected in another tab in the meantime.
        const current = await loadFolder(userId, source);
        if (signal.aborted) return;
        if (current?.id !== folder.id) {
          setStatus(
            current
              ? { step: 'paused', folder: current }
              : { step: 'disconnected' },
          );
          return;
        }
        if (days.length > 0) {
          setStatus({ step: 'sending' });
          const saved = await saveActivity(
            userId,
            [{ source, days }],
            folder.removals,
          );
          if (signal.aborted) return;
          onSaved(saved);
        }
        await updateFolder(userId, source, { ...folder, syncedAt: startedAt });
        if (!signal.aborted) setStatus({ step: 'connected' });
      } catch (reason) {
        if (signal.aborted) return;
        const moved = isNamed(reason, 'NotFoundError');
        const removed =
          reason instanceof ActivityError && reason.code === 'activity_removed';
        if (moved || removed) {
          await forgetConnection(userId, source, folder.id);
          setStatus({ step: 'disconnected' });
          setError(
            moved
              ? `The ${label} folder has moved. Connect it again.`
              : messageOf(reason, label),
          );
          return;
        }
        setStatus({ step: 'paused', folder });
        setError(messageOf(reason, label));
      }
    },
    [count, label, onSaved, source, userId],
  );

  // Only for the first render: later changes come from what happens here.
  const initialRemovals = useRef(removals);
  useEffect(() => {
    const signal = begin();
    void (async () => {
      const folder = await loadFolder(userId, source);
      if (signal.aborted) return;
      if (!folder) return setStatus({ step: 'disconnected' });
      if (folder.removals < initialRemovals.current) {
        // Removed in another browser. Using the folder would add it all back.
        await forgetConnection(userId, source, folder.id);
        if (!signal.aborted) setStatus({ step: 'disconnected' });
        return;
      }
      const permission = await folder.handle
        .queryPermission({ mode: 'read' })
        // Updating asks again, and can say what is wrong.
        .catch(() => 'prompt' as const);
      if (signal.aborted) return;
      if (permission === 'granted') return update(folder, signal);
      setStatus({ step: 'paused', folder });
    })();
    return () => controller.current?.abort();
  }, [begin, source, update, userId]);

  const preview = async (
    list: (signal: AbortSignal) => Promise<SessionFile[]>,
    handle?: FolderHandle,
  ) => {
    const signal = begin();
    const startedAt = Date.now();
    setError(null);
    try {
      const days = await count(() => list(signal), signal);
      if (days.length === 0) {
        setStatus({ step: 'disconnected' });
        setError(
          `No ${label} prompts were found in that folder. Check that you picked the right one.`,
        );
        return;
      }
      setStatus({ step: 'preview', days, startedAt, handle });
    } catch (reason) {
      if (signal.aborted) return;
      setStatus({ step: 'disconnected' });
      setError(messageOf(reason, label));
    }
  };

  const copyPath = async () => {
    if (!platform) return;
    const path = sessionFolderPath(source, platform);
    try {
      await navigator.clipboard.writeText(path);
    } catch {
      setError(
        `The path couldn’t be copied. Copy ${path} yourself, then connect again.`,
      );
    }
  };

  const handleConnect = async () => {
    setError(null);
    const copying = copyPath();

    const pick = getFolderPicker();
    if (!pick) {
      // Must happen before anything is awaited, or Safari ignores it.
      input.current?.click();
      return;
    }
    // The folder window takes focus, which would interrupt copying.
    await copying;
    let handle: FolderHandle;
    try {
      handle = await pick({ id: `gitall-${source}`, mode: 'read' });
    } catch (reason) {
      if (!isNamed(reason, 'AbortError')) setError(messageOf(reason, label));
      return;
    }
    await preview((signal) => filesFromHandle(source, handle, signal), handle);
  };

  const handleUpdate = async (folder: RememberedFolder) => {
    const signal = begin();
    setError(null);
    try {
      const permission = await folder.handle.requestPermission({
        mode: 'read',
      });
      if (permission === 'granted') return await update(folder, signal);
      setError(
        `Your browser didn’t allow reading the ${label} folder. Choose Update and allow it, or disconnect and connect again.`,
      );
    } catch (reason) {
      setError(messageOf(reason, label));
    }
  };

  const handleSave = async (ready: Extract<Status, { days: unknown }>) => {
    setError(null);
    const activity = parseAgentActivity([{ source, days: ready.days }]);
    if (!activity) {
      setError('Some of these numbers don’t look right, so nothing was saved.');
      return;
    }
    setStatus({ ...ready, step: 'saving' });
    try {
      const saved = await saveActivity(userId, activity);
      const remembered =
        ready.handle !== undefined &&
        (await rememberFolder(userId, source, {
          id: crypto.randomUUID(),
          handle: ready.handle,
          syncedAt: ready.startedAt,
          removals: saved.removals,
        }));
      setStatus(remembered ? { step: 'connected' } : { step: 'disconnected' });
      onSaved(saved);
    } catch (reason) {
      setStatus({ ...ready, step: 'preview' });
      setError(messageOf(reason, label));
    }
  };

  const handleDisconnect = async () => {
    controller.current?.abort();
    if (!(await forgetFolders(userId, source))) {
      setError(
        `Your browser couldn’t forget the ${label} folder, so it’s still connected. Please try again.`,
      );
      return;
    }
    setError(null);
    setStatus({ step: 'disconnected' });
  };

  if (platform === 'mobile') {
    return hasActivity ? null : (
      <Note>
        To connect {label}, open this page on the computer where you use it.
      </Note>
    );
  }

  return (
    <div className="space-y-2">
      {/* Where there is no picker: Safari and Firefox. */}
      <input
        ref={input}
        type="file"
        hidden
        aria-label={`${label} folder`}
        {...{ webkitdirectory: '' }}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          // So that picking the same folder again still counts as a change.
          event.target.value = '';
          if (files.length > 0) {
            void preview(async () => filesFromInput(source, files));
          }
        }}
      />

      {(status.step === 'checking' || status.step === 'disconnected') && (
        <>
          <button
            type="button"
            onClick={handleConnect}
            disabled={disabled || busy}
            className={buttonClass}
            style={hasActivity ? buttonStyle : primaryButtonStyle}
          >
            Connect {label}
          </button>
          {platform && (
            <Note>
              This copies the path{' '}
              <code>{sessionFolderPath(source, platform)}</code>. In the window
              that opens, {HOW_TO_PASTE[platform]}.
              {source === 'codex' &&
                ' Sessions you’ve archived are kept somewhere else, so they aren’t counted.'}
            </Note>
          )}
        </>
      )}

      {status.step === 'paused' && (
        <>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => handleUpdate(status.folder)}
              disabled={disabled}
              className={buttonClass}
              style={primaryButtonStyle}
            >
              Update {label}
            </button>
            <DisconnectButton label={label} onClick={handleDisconnect} />
          </div>
          <Note>
            If your browser offers “Allow on every visit”, choose it and GitAll
            will update this by itself.
          </Note>
        </>
      )}

      {status.step === 'counting' && (
        <div className="flex items-center gap-2">
          <Note role="status">
            Counting {label} prompts…
            {status.total > 0 &&
              ` ${status.done.toLocaleString(LOCALE)} of ${plural(status.total, 'file')}`}
          </Note>
          <button
            type="button"
            onClick={() => {
              controller.current?.abort();
              setStatus(
                status.folder
                  ? { step: 'paused', folder: status.folder }
                  : { step: 'disconnected' },
              );
            }}
            className={buttonClass}
            style={buttonStyle}
          >
            Cancel
          </button>
        </div>
      )}

      {status.step === 'sending' && (
        <Note role="status">Saving new {label} days…</Note>
      )}

      {(status.step === 'preview' || status.step === 'saving') && (
        <div
          className="rounded-lg p-3 space-y-3"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border)',
          }}
        >
          <p className="text-xs" style={{ color: 'var(--text-primary)' }}>
            {describeActivity({ source, days: status.days })}
          </p>
          <Note>
            Only these dates and counts are sent.
            {status.handle &&
              ' This browser will remember the folder, so GitAll can add new days when you open this page.'}
          </Note>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => handleSave(status)}
              disabled={disabled || busy}
              className={`${buttonClass} font-semibold`}
              style={primaryButtonStyle}
            >
              {status.step === 'saving' ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStatus({ step: 'disconnected' });
              }}
              disabled={busy}
              className={buttonClass}
              style={buttonStyle}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {status.step === 'connected' && (
        <div className="flex items-center gap-2">
          <Note role="status">
            Up to date. New {label} days are added when you open this page,
            though your browser may ask first.
          </Note>
          <DisconnectButton label={label} onClick={handleDisconnect} />
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="text-xs"
          style={{ color: 'var(--error, #f85149)' }}
        >
          {error}
        </p>
      )}
    </div>
  );
}

function messageOf(reason: unknown, label: string): string {
  // Anything else comes from reading files, and isn't written for people.
  return reason instanceof ActivityError
    ? reason.message
    : `Couldn’t read your ${label} folder. Please try again.`;
}

function Note({
  children,
  role,
}: {
  children: React.ReactNode;
  role?: 'status';
}) {
  return (
    <p
      role={role}
      className="text-xs"
      style={{ color: 'var(--text-secondary)' }}
    >
      {children}
    </p>
  );
}

function DisconnectButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Disconnect ${label}`}
      title="Stop updating. Saved activity stays."
      className={buttonClass}
      style={buttonStyle}
    >
      Disconnect
    </button>
  );
}
