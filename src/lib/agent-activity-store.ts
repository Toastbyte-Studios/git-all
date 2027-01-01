import { AGENT_ACTIVITY_LABELS } from './agent-activity';
import { getDb } from './db';
import type {
  AgentActivity,
  AgentActivitySource,
  SavedAgentActivity,
} from './types';

interface AgentActivityRow {
  source: string;
  date: string;
  sessions: number;
  messages: number;
}

const SELECT_ACTIVITY = `SELECT source, date, sessions, messages FROM agent_activity_days
       WHERE user_id = ?1 ORDER BY source, date`;

const SELECT_REMOVALS =
  'SELECT agent_activity_removals AS removals FROM users WHERE id = ?1';

/** Undefined if there is no such user. */
const toRemovals = (rows: unknown[]) =>
  (rows[0] as { removals: number } | undefined)?.removals;

function toActivity(rows: AgentActivityRow[]): AgentActivity[] {
  const activity = new Map<AgentActivitySource, AgentActivity>();
  for (const { source, date, sessions, messages } of rows) {
    if (!Object.hasOwn(AGENT_ACTIVITY_LABELS, source)) continue;
    const known = source as AgentActivitySource;
    const entry = activity.get(known) ?? { source: known, days: [] };
    entry.days.push({ date, sessions, messages });
    activity.set(known, entry);
  }
  return [...activity.values()];
}

export type SaveAgentActivityResult =
  /** `activity` is everything saved for the user, not only this import. */
  | ({ ok: true } & SavedAgentActivity)
  | { ok: false; reason: 'no_account' | 'no_db' | 'removed' };

/**
 * Saves imported activity. Days already saved keep the higher of each count,
 * so importing again never double-counts and never loses days that have since
 * been deleted from the owner's machine.
 *
 * Nothing is saved for a user that no longer exists: a session cookie can
 * outlive the account, and D1 doesn't reliably enforce the foreign key. The
 * account check and the result are read in the same transaction, so a removal
 * in another tab can't be mistaken for a deleted account.
 *
 * Expects activity that has been through `parseAgentActivity`.
 *
 * @param expectedRemovals For saves nobody asked for. If the user has removed
 *   their activity since, nothing is saved and the reason is `removed`.
 */
export async function saveAgentActivity(
  userId: string,
  activity: AgentActivity[],
  expectedRemovals?: number,
): Promise<SaveAgentActivityResult> {
  const db = getDb();
  if (!db) return { ok: false, reason: 'no_db' };

  const results = await db.batch([
    ...activity.map(({ source, days }) =>
      db
        .prepare(
          `INSERT INTO agent_activity_days (user_id, source, date, sessions, messages)
           SELECT ?1, ?2,
                  json_extract(value, '$.date'),
                  json_extract(value, '$.sessions'),
                  json_extract(value, '$.messages')
           FROM json_each(?3)
           WHERE EXISTS (
             SELECT 1 FROM users WHERE id = ?1
               AND agent_activity_removals = COALESCE(?4, agent_activity_removals)
           )
           ON CONFLICT (user_id, source, date) DO UPDATE SET
             sessions = MAX(sessions, excluded.sessions),
             messages = MAX(messages, excluded.messages)
           WHERE excluded.sessions > sessions OR excluded.messages > messages`,
        )
        .bind(userId, source, JSON.stringify(days), expectedRemovals ?? null),
    ),
    db.prepare(SELECT_REMOVALS).bind(userId),
    db.prepare(SELECT_ACTIVITY).bind(userId),
  ]);

  const [account, saved] = results.slice(-2);
  const removals = toRemovals(account.results);
  if (removals === undefined) return { ok: false, reason: 'no_account' };
  if (expectedRemovals !== undefined && removals !== expectedRemovals) {
    return { ok: false, reason: 'removed' };
  }
  return {
    ok: true,
    removals,
    activity: toActivity(saved.results as unknown as AgentActivityRow[]),
  };
}

/**
 * Returns a user's imported activity, oldest day first. Only for the owner:
 * nothing checks `show_agent_activity` here.
 */
export async function getAgentActivity(
  userId: string,
): Promise<SavedAgentActivity> {
  const db = getDb();
  if (!db) return { activity: [], removals: 0 };

  const [account, saved] = await db.batch([
    db.prepare(SELECT_REMOVALS).bind(userId),
    db.prepare(SELECT_ACTIVITY).bind(userId),
  ]);
  return {
    activity: toActivity(saved.results as unknown as AgentActivityRow[]),
    removals: toRemovals(account.results) ?? 0,
  };
}

/**
 * Deletes all of a user's activity, and stops remembered folders in other
 * browsers from adding it back. Resolves to what is left, which is only the
 * new number of removals, or null if the DB is unavailable.
 */
export async function deleteAgentActivity(
  userId: string,
): Promise<SavedAgentActivity | null> {
  const db = getDb();
  if (!db) return null;

  const results = await db.batch([
    db
      .prepare('DELETE FROM agent_activity_days WHERE user_id = ?1')
      .bind(userId),
    db
      .prepare(
        `UPDATE users SET agent_activity_removals = agent_activity_removals + 1
         WHERE id = ?1`,
      )
      .bind(userId),
    db.prepare(SELECT_REMOVALS).bind(userId),
  ]);
  return { activity: [], removals: toRemovals(results[2].results) ?? 0 };
}
