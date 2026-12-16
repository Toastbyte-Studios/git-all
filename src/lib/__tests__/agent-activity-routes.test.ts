import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';

// These run the real migrations and queries against SQLite, the engine D1 is
// built on, rather than a fake that has to imitate the SQL. Node 20 has no
// built-in SQLite, so they are skipped there; CI runs them.
const sqliteModule = await import('node:sqlite').catch(() => null);

const state = vi.hoisted(() => ({
  session: null as { userId?: string } | null,
  db: null as unknown,
}));

vi.mock('@/lib/auth-session', () => ({
  getAuthSession: async () => state.session,
}));
vi.mock('@/lib/db', () => ({ getDb: () => state.db }));

const { POST, DELETE } = await import('@/app/api/profile/agent-activity/route');
const { getAgentActivity } = await import('../agent-activity-store');

const MIGRATIONS = path.resolve(__dirname, '../../../migrations');
let sqlite: DatabaseSync;

function d1(database: DatabaseSync) {
  const prepare = (sql: string) => {
    let params: string[] = [];
    const all = () => database.prepare(sql).all(...params);
    const statement = {
      bind: (...values: string[]) => {
        params = values;
        return statement;
      },
      all: async () => ({ results: all(), success: true }),
      run: async () => {
        all();
        return { success: true };
      },
      runSync: all,
    };
    return statement;
  };
  return {
    prepare,
    batch: async (statements: Array<{ runSync: () => unknown[] }>) =>
      statements.map((s) => ({ results: s.runSync(), success: true })),
  };
}

beforeEach(() => {
  if (!sqliteModule) return;
  sqlite = new sqliteModule.DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).sort()) {
    sqlite.exec(readFileSync(path.join(MIGRATIONS, file), 'utf8'));
  }
  const addUser = sqlite.prepare(
    `INSERT INTO users (id, handle, display_name, primary_provider, created_at, updated_at)
     VALUES (?, ?, ?, 'github', 1, 1)`,
  );
  addUser.run('USER1', 'jane', 'Jane');
  addUser.run('USER2', 'sam', 'Sam');
  state.db = d1(sqlite);
  state.session = { userId: 'USER1' };
});

const URL = 'https://gitall.app/api/profile/agent-activity';
const post = (body: unknown) =>
  POST(
    new NextRequest(URL, {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
const claude = (...days: Array<[string, number, number]>) => ({
  activity: [
    {
      source: 'claude',
      days: days.map(([date, sessions, messages]) => ({
        date,
        sessions,
        messages,
      })),
    },
  ],
});

describe.skipIf(!sqliteModule)('POST /api/profile/agent-activity', () => {
  it('saves activity and returns everything saved', async () => {
    const response = await post(claude(['2026-12-01', 1, 2]));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      ...claude(['2026-12-01', 1, 2]),
    });
  });

  it('adds new days, keeps old ones and the higher of each count', async () => {
    await post(claude(['2026-12-01', 2, 5], ['2026-12-02', 1, 1]));
    await post(claude(['2026-12-02', 1, 4], ['2026-12-03', 1, 1]));
    await post(claude(['2026-12-01', 1, 1]));

    await expect(getAgentActivity('USER1')).resolves.toEqual(
      claude(['2026-12-01', 2, 5], ['2026-12-02', 1, 4], ['2026-12-03', 1, 1])
        .activity,
    );
  });

  it('keeps agents and people separate', async () => {
    const days = [{ date: '2026-12-01', sessions: 1, messages: 1 }];
    await post({
      activity: [
        { source: 'claude', days },
        { source: 'codex', days },
      ],
    });

    await expect(getAgentActivity('USER1')).resolves.toHaveLength(2);
    await expect(getAgentActivity('USER2')).resolves.toEqual([]);
  });

  it('does not publish anything', async () => {
    await post(claude(['2026-12-01', 1, 1]));

    expect(
      sqlite.prepare('SELECT show_agent_activity FROM users').all(),
    ).toEqual([{ show_agent_activity: 0 }, { show_agent_activity: 0 }]);
  });

  it('succeeds when everything is removed in another tab right after', async () => {
    const db = d1(sqlite);
    state.db = {
      ...db,
      batch: async (statements: Parameters<typeof db.batch>[0]) => {
        const results = await db.batch(statements);
        sqlite.exec('DELETE FROM agent_activity_days');
        return results;
      },
    };

    expect((await post(claude(['2026-12-01', 1, 1]))).status).toBe(200);
  });

  it('stores nothing for an account that has been deleted', async () => {
    sqlite.exec("DELETE FROM users WHERE id = 'USER1'");

    const response = await post(claude(['2026-12-01', 1, 1]));

    expect(response.status).toBe(401);
    expect(sqlite.prepare('SELECT * FROM agent_activity_days').all()).toEqual(
      [],
    );
  });

  it.each([
    ['malformed JSON', '{'],
    ['a missing list', {}],
    ['invalid activity', claude(['2026-12-01', 0, 0])],
  ])('rejects %s', async (_label, body) => {
    expect((await post(body)).status).toBe(400);
  });

  it('requires a signed-in user and a database', async () => {
    state.db = null;
    expect((await post(claude(['2026-12-01', 1, 1]))).status).toBe(503);
    state.session = null;
    expect((await post(claude(['2026-12-01', 1, 1]))).status).toBe(401);
  });
});

describe.skipIf(!sqliteModule)('DELETE /api/profile/agent-activity', () => {
  it("removes the signed-in user's activity and nobody else's", async () => {
    await post(claude(['2026-12-01', 1, 1]));
    state.session = { userId: 'USER2' };
    await post(claude(['2026-12-01', 1, 1]));

    const response = await DELETE();

    expect(response.status).toBe(200);
    await expect(getAgentActivity('USER2')).resolves.toEqual([]);
    await expect(getAgentActivity('USER1')).resolves.toHaveLength(1);
  });

  it('requires a signed-in user and a database', async () => {
    state.db = null;
    expect((await DELETE()).status).toBe(503);
    state.session = null;
    expect((await DELETE()).status).toBe(401);
  });
});
