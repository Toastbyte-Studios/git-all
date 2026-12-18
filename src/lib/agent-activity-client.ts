import type { AgentActivity, SavedAgentActivity } from './types';

const ENDPOINT = '/api/profile/agent-activity';

const MESSAGES: Record<string, string> = {
  unauthenticated: 'You’re no longer signed in. Sign in and try again.',
  account_changed:
    'You’re signed in to a different account now. Reload the page and try again.',
  activity_removed: 'This activity was removed. Connect again to add it back.',
  db_unavailable:
    'Profile database is unavailable. Run cf:preview or wrangler dev to use D1.',
};

/** `message` can be shown as it is. */
export class ActivityError extends Error {
  constructor(
    message: string,
    /** The server's error code, if it sent one. */
    readonly code?: string,
  ) {
    super(message);
  }
}

async function send(method: 'POST' | 'DELETE', body: object) {
  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ActivityError('Network error. Please try again.');
  }
  if (response.ok) return response;

  const data = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;
  const code = data?.error;
  throw new ActivityError(
    (code && MESSAGES[code]) ?? 'Something went wrong. Please try again.',
    code,
  );
}

/**
 * Adds activity to an account and resolves to everything now saved. Rejects
 * with an {@link ActivityError}.
 *
 * @param userId Whose page this is. Refused if someone else is now signed in.
 * @param removals Pass for saves nobody asked for. Refused if the activity has
 *   been removed since.
 */
export async function saveActivity(
  userId: string,
  activity: AgentActivity[],
  removals?: number,
): Promise<SavedAgentActivity> {
  const response = await send('POST', { userId, activity, removals });
  return (await response.json()) as SavedAgentActivity;
}

/** Deletes all of a user's activity. Rejects with an {@link ActivityError}. */
export async function removeActivity(userId: string): Promise<void> {
  await send('DELETE', { userId });
}
