'use client';

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  buttonClass,
  buttonStyle,
  describeActivity,
  formatDate,
  LOCALE,
  plural,
  primaryButtonStyle,
} from '@/components/agent-activity-ui';
import { AgentFolderConnect } from '@/components/AgentFolderConnect';
import { ContributionGrid } from '@/components/ContributionGrid';
import {
  AGENT_ACTIVITY_LABELS,
  agentActivityCalendar,
  mergeSavedActivity,
  parseAgentActivityText,
  summarizeAgentActivity,
} from '@/lib/agent-activity';
import { removeActivity, saveActivity } from '@/lib/agent-activity-client';
import { forgetFolders } from '@/lib/agent-folder-store';
import type {
  AgentActivityDay,
  AgentActivitySource,
  SavedAgentActivity,
} from '@/lib/types';

const SOURCES = Object.keys(AGENT_ACTIVITY_LABELS) as AgentActivitySource[];

/**
 * `/whoami?import=agent-activity` opens a box for pasting activity. Only the
 * `gitall-sync` command links to it; everyone else connects a folder.
 */
const IMPORT_PARAM = 'import';
const IMPORT_VALUE = 'agent-activity';

interface DateRange {
  from: string;
  to: string;
}

interface AgentActivityPanelProps {
  /** What the server has, or null if it couldn't be loaded. */
  initialActivity: SavedAgentActivity | null;
  /** The period selected on the page. */
  range: DateRange;
  userId: string | null;
}

/**
 * The owner's own Claude Code and Codex activity, and the buttons to connect
 * them. Kept apart from the commit heatmaps because it is self-reported and
 * counts prompts, not commits.
 */
export function AgentActivityPanel({
  initialActivity,
  range,
  userId,
}: AgentActivityPanelProps) {
  const [saved, setSaved] = useState(initialActivity);
  // A refresh of the page's data can include activity that was imported or
  // removed in another tab.
  const [loadedActivity, setLoadedActivity] = useState(initialActivity);
  if (initialActivity !== loadedActivity) {
    setLoadedActivity(initialActivity);
    setSaved(initialActivity && mergeSavedActivity(saved, initialActivity));
  }
  const activity = saved?.activity;
  const [importing, setImporting] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const [busySources, setBusySources] = useState<AgentActivitySource[]>([]);
  // Changing this restarts the Connect controls after a removal.
  const [restarts, setRestarts] = useState(0);

  const handleBusyChange = useCallback(
    (source: AgentActivitySource, busy: boolean) =>
      setBusySources((current) => {
        const others = current.filter((other) => other !== source);
        return busy ? [...others, source] : others;
      }),
    [],
  );

  const handleSaved = useCallback(
    (incoming: SavedAgentActivity) =>
      setSaved((current) => mergeSavedActivity(current, incoming)),
    [],
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get(IMPORT_PARAM) === IMPORT_VALUE) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- post-hydration URL read
      setImporting(true);
    }
  }, []);

  const closeImport = () => {
    setImporting(false);
    const url = new URL(window.location.href);
    url.searchParams.delete(IMPORT_PARAM);
    window.history.replaceState(null, '', url);
  };

  if (!userId) return null;

  return (
    <section className="mt-10 space-y-4" aria-labelledby="agent-activity">
      <div>
        <h2
          id="agent-activity"
          className="text-sm font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          Agent activity
        </h2>
        <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
          See how often you work with AI coding agents. GitAll reads the folder
          you choose inside your browser and saves only dates and counts, never
          your prompts or code. It’s self-reported, and only you can see it.
        </p>
      </div>

      {!saved && (
        <p
          role="alert"
          className="text-xs"
          style={{ color: 'var(--error, #f85149)' }}
        >
          Your saved activity couldn’t be loaded. Reload the page to try again.
        </p>
      )}

      {saved &&
        SOURCES.map((source) => {
          const days = saved.activity.find(
            (entry) => entry.source === source,
          )?.days;
          return (
            <div key={`${source}-${restarts}`} className="space-y-2">
              {days && (
                <ActivityGrid
                  label={AGENT_ACTIVITY_LABELS[source]}
                  days={days}
                  range={range}
                />
              )}
              <AgentFolderConnect
                source={source}
                userId={userId}
                hasActivity={days !== undefined}
                removals={saved.removals}
                // Anything saved during a removal could be erased by it.
                disabled={confirmingRemoval}
                onSaved={handleSaved}
                onBusyChange={handleBusyChange}
              />
            </div>
          );
        })}

      {importing && (
        <ImportBox
          userId={userId}
          onCancel={closeImport}
          onSaved={(incoming) => {
            handleSaved(incoming);
            closeImport();
          }}
        />
      )}

      {activity && activity.length > 0 && !importing && (
        <RemoveButton
          confirming={confirmingRemoval}
          disabled={busySources.length > 0}
          onConfirmingChange={setConfirmingRemoval}
          onRemove={async () => {
            // First, so that nothing is added back if this is interrupted.
            await forgetFolders(userId);
            setRestarts((count) => count + 1);
            await removeActivity(userId);
            setSaved((current) => ({
              activity: [],
              removals: (current?.removals ?? 0) + 1,
            }));
            setConfirmingRemoval(false);
          }}
        />
      )}
    </section>
  );
}

function ActivityGrid({
  label,
  days,
  range,
}: {
  label: string;
  days: AgentActivityDay[];
  range: DateRange;
}) {
  const { from, to } = range;
  const { data, summary, shown } = useMemo(() => {
    const shown = days.filter(({ date }) => date >= from && date <= to);
    const summary = summarizeAgentActivity(shown);
    return {
      shown,
      summary,
      data: {
        platform: 'agent',
        username: label,
        totalContributions: summary?.prompts ?? 0,
        dateRange: { from, to },
        calendar: agentActivityCalendar(days, { from, to }),
      },
    };
  }, [days, from, to, label]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3
          className="text-sm font-medium"
          style={{ color: 'var(--text-primary)' }}
        >
          {label}
        </h3>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {summary
            ? `${plural(summary.prompts, 'prompt')} on ${plural(summary.activeDays, 'day')} in this period`
            : 'No prompts in this period'}
        </p>
      </div>
      <ContributionGrid data={data} colorKey="agent" unit="prompt" />
      {shown.length > 0 && <DayTable label={label} days={shown} />}
    </div>
  );
}

/** The heatmap only shows numbers on hover, so this lists them as well. */
function DayTable({
  label,
  days,
}: {
  label: string;
  days: AgentActivityDay[];
}) {
  return (
    <details className="text-xs" style={{ color: 'var(--text-secondary)' }}>
      <summary className="cursor-pointer w-fit">Show days</summary>
      <div className="mt-2 max-h-64 overflow-y-auto" tabIndex={0}>
        <table className="text-left" aria-label={`${label} by day`}>
          <thead>
            <tr>
              {['Date', 'Prompts', 'Sessions'].map((heading) => (
                <th key={heading} scope="col" className="pr-6 pb-1 font-medium">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...days].reverse().map(({ date, sessions, messages }) => (
              <tr key={date}>
                <th scope="row" className="pr-6 py-0.5 font-normal">
                  {formatDate(date)}
                </th>
                <td className="pr-6">{messages.toLocaleString(LOCALE)}</td>
                <td>{sessions.toLocaleString(LOCALE)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function ImportBox({
  userId,
  onCancel,
  onSaved,
}: {
  userId: string;
  onCancel: () => void;
  onSaved: (saved: SavedAgentActivity) => void;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const preview = useMemo(() => parseAgentActivityText(text), [text]);
  const error =
    saveError ??
    (text.trim() && !preview
      ? 'That text isn’t complete. Copy it again and paste all of it.'
      : null);

  const handleSave = async () => {
    if (!preview) return;
    setSaving(true);
    setSaveError(null);
    try {
      onSaved(await saveActivity(userId, preview));
      return;
    } catch (reason) {
      setSaveError((reason as Error).message);
    }
    setSaving(false);
  };

  return (
    <div
      className="rounded-lg p-3 space-y-3"
      style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border)',
      }}
    >
      <label
        htmlFor={id}
        className="block text-xs font-semibold"
        style={{ color: 'var(--text-primary)' }}
      >
        Paste your copied activity
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setSaveError(null);
        }}
        disabled={saving}
        rows={4}
        spellCheck={false}
        className="w-full text-xs rounded px-2 py-1 font-mono"
        style={{
          background: 'var(--bg)',
          border: '1px solid var(--border)',
          color: 'var(--text-primary)',
        }}
      />

      {preview && (
        <div
          className="text-xs space-y-1"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ul className="space-y-1">
            {preview.map((entry) => (
              <li key={entry.source} style={{ color: 'var(--text-primary)' }}>
                {describeActivity(entry)}
              </li>
            ))}
          </ul>
          <p>
            Saving adds these dates and counts to your account. For days you’ve
            already saved, the higher number is kept.
          </p>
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

      <div className="flex gap-2">
        {preview && (
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className={`${buttonClass} font-semibold`}
            style={primaryButtonStyle}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        )}
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className={buttonClass}
          style={buttonStyle}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function RemoveButton({
  confirming,
  disabled,
  onConfirmingChange,
  onRemove,
}: {
  confirming: boolean;
  disabled: boolean;
  onConfirmingChange: (confirming: boolean) => void;
  /** Rejects with a message that can be shown. */
  onRemove: () => Promise<void>;
}) {
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRemove = async () => {
    setRemoving(true);
    setError(null);
    try {
      await onRemove();
    } catch (reason) {
      setError((reason as Error).message);
    }
    setRemoving(false);
  };

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => onConfirmingChange(true)}
        disabled={disabled}
        className={buttonClass}
        style={buttonStyle}
      >
        Remove agent activity
      </button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
        Remove all agent activity and disconnect? Older days may no longer be on
        your computer to add again.
      </p>
      <button
        type="button"
        onClick={handleRemove}
        disabled={removing}
        className={`${buttonClass} font-semibold`}
        style={{
          background: 'var(--error, #f85149)',
          color: 'var(--on-accent)',
        }}
      >
        {removing ? 'Removing…' : 'Remove all'}
      </button>
      <button
        type="button"
        onClick={() => onConfirmingChange(false)}
        disabled={removing}
        className={buttonClass}
        style={buttonStyle}
      >
        Keep
      </button>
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
