import { AGENT_ACTIVITY_LABELS } from './agent-activity';
import { getDb } from './db';
import type { AgentActivity, AgentActivitySource } from './types';

interface AgentActivityRow {
  source: string;
  date: string;
  sessions: number;
  messages: number;
}

const SELECT_ACTIVITY = `SELECT source, date, sessions, messages FROM agent_activity_days
       WHERE user_id = ?1 ORDER BY source, date`;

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
  | { ok: true; activity: AgentActivity[] }
  | { ok: false; reason: 'no_account' | 'no_db' };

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
 */
export async function saveAgentActivity(
  userId: string,
  activity: AgentActivity[],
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
           WHERE EXISTS (SELECT 1 FROM users WHERE id = ?1)
           ON CONFLICT (user_id, source, date) DO UPDATE SET
             sessions = MAX(sessions, excluded.sessions),
             messages = MAX(messages, excluded.messages)
           WHERE excluded.sessions > sessions OR excluded.messages > messages`,
        )
        .bind(userId, source, JSON.stringify(days)),
    ),
    db.prepare('SELECT id FROM users WHERE id = ?1').bind(userId),
    db.prepare(SELECT_ACTIVITY).bind(userId),
  ]);

  const [account, saved] = results.slice(-2);
  if (account.results.length === 0) return { ok: false, reason: 'no_account' };
  return {
    ok: true,
    activity: toActivity(saved.results as unknown as AgentActivityRow[]),
  };
}

/**
 * Returns a user's imported activity, oldest day first. Only for the owner:
 * nothing checks `show_agent_activity` here.
 */
export async function getAgentActivity(
  userId: string,
): Promise<AgentActivity[]> {
  const db = getDb();
  if (!db) return [];

  const { results } = await db
    .prepare(SELECT_ACTIVITY)
    .bind(userId)
    .all<AgentActivityRow>();
  return toActivity(results);
}

/** Deletes all of a user's imported activity. `false` if the DB is unavailable. */
export async function deleteAgentActivity(userId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;

  await db
    .prepare('DELETE FROM agent_activity_days WHERE user_id = ?1')
    .bind(userId)
    .run();
  return true;
}
