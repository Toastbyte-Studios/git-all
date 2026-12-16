import { NextRequest, NextResponse } from 'next/server';
import { parseAgentActivity } from '@/lib/agent-activity';
import {
  deleteAgentActivity,
  getAgentActivity,
  saveAgentActivity,
} from '@/lib/agent-activity-store';
import { getAuthSession } from '@/lib/auth-session';

/**
 * POST /api/profile/agent-activity
 * Body: `{ activity: AgentActivity[] }`
 *
 * Adds self-reported Claude Code and Codex activity to the signed-in user's
 * account. It is visible only to them.
 *
 * Returns:
 * - 200 `{ ok: true, activity: AgentActivity[] }` — everything now saved
 * - 400 `{ error: 'invalid_body' }`
 * - 401 `{ error: 'unauthenticated' }` — also when the account was deleted
 * - 503 `{ error: 'db_unavailable' }` — plain next dev without D1
 */
export async function POST(request: NextRequest) {
  const session = await getAuthSession();
  if (!session?.userId) {
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }

  const activity = parseAgentActivity(
    body && typeof body === 'object'
      ? (body as Record<string, unknown>).activity
      : undefined,
  );
  if (!activity) {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }

  if (!(await saveAgentActivity(session.userId, activity))) {
    return NextResponse.json({ error: 'db_unavailable' }, { status: 503 });
  }

  const saved = await getAgentActivity(session.userId);
  if (saved.length === 0) {
    // Valid activity was refused, so the account behind this session is gone.
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  }
  return NextResponse.json({ ok: true, activity: saved });
}

/**
 * DELETE /api/profile/agent-activity
 *
 * Deletes all of the signed-in user's imported activity.
 *
 * Returns:
 * - 200 `{ ok: true }`
 * - 401 `{ error: 'unauthenticated' }`
 * - 503 `{ error: 'db_unavailable' }` — plain next dev without D1
 */
export async function DELETE() {
  const session = await getAuthSession();
  if (!session?.userId) {
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  }

  if (!(await deleteAgentActivity(session.userId))) {
    return NextResponse.json({ error: 'db_unavailable' }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
