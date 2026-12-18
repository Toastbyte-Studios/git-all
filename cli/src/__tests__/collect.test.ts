import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { collectAgentActivity } from '../collect';

let home: string;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'gitall-sync-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function write(file: string, contents: string | Buffer) {
  const target = path.join(home, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, contents);
}

const claudeLine = (uuid: string, sessionId: string) =>
  JSON.stringify({
    type: 'user',
    uuid,
    sessionId,
    timestamp: '2026-12-04T20:00:00Z',
    origin: { kind: 'human' },
    message: { role: 'user', content: 'PRIVATE PROMPT' },
  });

const turnId = (n: number) =>
  `019b2c3d-0000-7000-8000-${String(n).padStart(12, '0')}`;

// Every file's first prompt is `item-1`, as in real session files.
const codexFile = (id: string, turn_id = turnId(id.charCodeAt(0))) =>
  [
    { type: 'session_meta', payload: { id, source: 'cli' } },
    {
      type: 'event_msg',
      timestamp: '2026-08-20T20:00:00Z',
      payload: {
        type: 'item_completed',
        turn_id,
        item: { type: 'UserMessage', id: 'item-1', content: 'PRIVATE' },
      },
    },
  ]
    .map((r) => JSON.stringify(r))
    .join('\n');

const collect = (env: Record<string, string | undefined> = {}) =>
  collectAgentActivity({ home, env, timeZone: 'UTC' });

describe('collectAgentActivity', () => {
  it('ignores the names of the folders above', async () => {
    home = path.join(home, 'subagents');
    write('.claude/projects/app/s1.jsonl', claudeLine('1', 's1'));

    const [claude] = await collect();
    expect(claude.filesRead).toBe(1);
  });

  it('returns no days for either agent when nothing is installed', async () => {
    await expect(collect()).resolves.toEqual([
      { source: 'claude', days: [], filesRead: 0 },
      { source: 'codex', days: [], filesRead: 0 },
    ]);
  });

  it('reads Claude transcripts, skipping subagents and broken lines', async () => {
    write(
      '.claude/projects/app/s1.jsonl',
      `${claudeLine('a', 's1')}\n{broken\n\n${claudeLine('b', 's1')}\n`,
    );
    write('.claude/projects/app/s2.jsonl', claudeLine('c', 's2'));
    write('.claude/projects/app/s1/subagents/x.jsonl', claudeLine('d', 's3'));
    write('.claude/projects/app/memory/MEMORY.md', 'notes');

    const [claude] = await collect();

    expect(claude).toEqual({
      source: 'claude',
      days: [{ date: '2026-12-04', sessions: 2, messages: 3 }],
      filesRead: 2,
    });
  });

  it.skipIf(!zlib.zstdCompressSync)(
    'reads current, archived and compressed Codex sessions',
    async () => {
      write('.codex/sessions/2026/08/20/a.jsonl', codexFile('a'));
      write('.codex/archived_sessions/b.jsonl', codexFile('b'));
      write(
        '.codex/sessions/2026/08/20/c.jsonl.zst',
        zlib.zstdCompressSync(Buffer.from(codexFile('c'))),
      );

      const [, codex] = await collect();

      expect(codex).toEqual({
        source: 'codex',
        days: [{ date: '2026-08-20', sessions: 3, messages: 3 }],
        filesRead: 3,
      });
    },
  );

  it.skipIf(!zlib.zstdCompressSync)(
    'reads a session once when plain and compressed copies both exist',
    async () => {
      write('.codex/sessions/a.jsonl', codexFile('a'));
      write(
        '.codex/sessions/a.jsonl.zst',
        zlib.zstdCompressSync(Buffer.from(codexFile('a'))),
      );

      const [, codex] = await collect();

      expect(codex.filesRead).toBe(1);
    },
  );

  it('counts a Codex prompt copied into a fork once', async () => {
    write('.codex/sessions/a.jsonl', codexFile('a', turnId(1)));
    write('.codex/sessions/b.jsonl', codexFile('b', turnId(1)));

    const [, codex] = await collect();

    expect(codex.days).toEqual([
      { date: '2026-08-20', sessions: 1, messages: 1 },
    ]);
  });

  it('credits a copied prompt to the original, even once archived', async () => {
    const copied = codexFile('b', turnId(1));
    const added = codexFile('b', turnId(2)).split('\n')[1];
    write(
      '.codex/archived_sessions/rollout-2026-08-20T09.jsonl',
      codexFile('a', turnId(1)),
    );
    write('.codex/sessions/rollout-2026-08-20T10.jsonl', `${copied}\n${added}`);

    const [, codex] = await collect();

    expect(codex.days).toEqual([
      { date: '2026-08-20', sessions: 2, messages: 2 },
    ]);
  });

  it('explains itself when Node is too old for compressed sessions', async () => {
    write('.codex/sessions/a.jsonl', codexFile('a'));
    const { zstdDecompress } = zlib;
    Object.assign(zlib, { zstdDecompress: undefined });
    try {
      await expect(collect()).resolves.toHaveLength(2);

      write('.codex/sessions/b.jsonl.zst', 'anything');
      await expect(collect()).rejects.toThrow('Node 22.15');
    } finally {
      Object.assign(zlib, { zstdDecompress });
    }
  });

  it('rejects when a session file is damaged', async () => {
    write('.codex/sessions/a.jsonl.zst', 'not zstd');

    await expect(collect()).rejects.toThrow();
  });

  it('honours CLAUDE_CONFIG_DIR and CODEX_HOME', async () => {
    write('custom-claude/projects/app/s1.jsonl', claudeLine('a', 's1'));
    write('custom-codex/sessions/a.jsonl', codexFile('a'));

    const result = await collect({
      CLAUDE_CONFIG_DIR: path.join(home, 'custom-claude'),
      CODEX_HOME: path.join(home, 'custom-codex'),
    });

    expect(result.map((r) => r.filesRead)).toEqual([1, 1]);
  });

  it('returns only dates and counts, never prompt text', async () => {
    write('.claude/projects/app/s1.jsonl', claudeLine('a', 's1'));
    write('.codex/sessions/a.jsonl', codexFile('a'));

    expect(JSON.stringify(await collect())).not.toContain('PRIVATE');
  });
});
