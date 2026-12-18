import type { AgentActivity } from './types';

const ENDPOINT = '/api/profile/agent-activity';

async function errorMessage(response: Response): Promise<string> {
  const data = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;
  if (data?.error === 'unauthenticated') {
    return 'You’re no longer signed in. Sign in and try again.';
  }
  return data?.error === 'db_unavailable'
    ? 'Profile database is unavailable. Run cf:preview or wrangler dev to use D1.'
    : 'Something went wrong. Please try again.';
}

async function send(init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(ENDPOINT, init);
  } catch {
    throw new Error('Network error. Please try again.');
  }
  if (!response.ok) throw new Error(await errorMessage(response));
  return response;
}

/**
 * Adds activity to the signed-in user's account and resolves to everything now
 * saved. Rejects with a message that can be shown as it is.
 */
export async function saveActivity(
  activity: AgentActivity[],
): Promise<AgentActivity[]> {
  const response = await send({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ activity }),
  });
  return ((await response.json()) as { activity: AgentActivity[] }).activity;
}

/** Deletes all saved activity. Rejects with a message that can be shown. */
export async function removeActivity(): Promise<void> {
  await send({ method: 'DELETE' });
}
