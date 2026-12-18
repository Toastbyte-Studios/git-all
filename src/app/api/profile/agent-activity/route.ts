import { NextRequest, NextResponse } from 'next/server';
import { parseAgentActivity } from '@/lib/agent-activity';
import {
  deleteAgentActivity,
  saveAgentActivity,
} from '@/lib/agent-activity-store';
import { getAuthSession } from '@/lib/auth-session';

const fail = (error: string, status: number) =>
  NextResponse.json({ error }, { status });

/**
 * Reads the body and checks that the page that sent it belongs to the user who
 * is signed in now. They can differ: cookies are shared between tabs, so
 * signing in to another account in one tab changes who the others act as.
 */
async function readRequest(
  request: NextRequest,
): Promise<{ userId: string; body: Record<string, unknown> } | NextResponse> {
  const session = await getAuthSession();
  if (!session?.userId) return fail('unauthenticated', 401);

  let body: Record<string, unknown> | null;
  try {
    body = (await request.json()) as Record<string, unknown> | null;
  } catch {
    return fail('invalid_body', 400);
  }
  if (typeof body?.userId !== 'string') return fail('invalid_body', 400);
  if (body.userId !== session.userId) return fail('account_changed', 409);
  return { userId: session.userId, body };
}

/**
 * POST /api/profile/agent-activity
 * Body: `{ userId: string, activity: AgentActivity[], removals?: number }`
 *
 * Adds self-reported Claude Code and Codex activity to the signed-in user's
 * account. It is visible only to them. `removals` is sent with saves nobody
 * asked for, which are refused if the activity has been removed since.
 *
 * Returns:
 * - 200 `{ ok: true } & SavedAgentActivity` — everything now saved
 * - 400 `{ error: 'invalid_body' }`
 * - 401 `{ error: 'unauthenticated' }` — also when the account was deleted
 * - 409 `{ error: 'account_changed' }` — signed in as someone else
 * - 409 `{ error: 'activity_removed' }`
 * - 503 `{ error: 'db_unavailable' }` — plain next dev without D1
 */
export async function POST(request: NextRequest) {
  const read = await readRequest(request);
  if (read instanceof NextResponse) return read;
  const { userId, body } = read;

  const { removals } = body;
  const activity = parseAgentActivity(body.activity);
  if (!activity) return fail('invalid_body', 400);
  if (removals !== undefined && typeof removals !== 'number') {
    return fail('invalid_body', 400);
  }

  const saved = await saveAgentActivity(userId, activity, removals);
  if (saved.ok) return NextResponse.json(saved);
  switch (saved.reason) {
    case 'no_account':
      return fail('unauthenticated', 401);
    case 'removed':
      return fail('activity_removed', 409);
    case 'no_db':
      return fail('db_unavailable', 503);
  }
}

/**
 * DELETE /api/profile/agent-activity
 * Body: `{ userId: string }`
 *
 * Deletes all of the signed-in user's activity.
 *
 * Returns:
 * - 200 `{ ok: true } & SavedAgentActivity` — no activity, and the new count
 * - 400 `{ error: 'invalid_body' }`
 * - 401 `{ error: 'unauthenticated' }`
 * - 409 `{ error: 'account_changed' }` — signed in as someone else
 * - 503 `{ error: 'db_unavailable' }` — plain next dev without D1
 */
export async function DELETE(request: NextRequest) {
  const read = await readRequest(request);
  if (read instanceof NextResponse) return read;

  const left = await deleteAgentActivity(read.userId);
  return left
    ? NextResponse.json({ ok: true, ...left })
    : fail('db_unavailable', 503);
}
