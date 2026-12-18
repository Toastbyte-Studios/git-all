import { describe, it, expect, vi } from 'vitest';
import {
  countSessionFiles,
  filesFromHandle,
  filesFromInput,
  type FolderHandle,
  type SessionFile,
} from '../agent-folder';

type Tree = { [name: string]: Tree | string };

/** Just enough of a directory handle for the code that walks it. */
function folder(tree: Tree, name = 'root'): FolderHandle {
  return {
    kind: 'directory',
    name,
    async *values() {
      for (const [child, value] of Object.entries(tree)) {
        yield typeof value === 'string'
          ? {
              kind: 'file',
              name: child,
              getFile: async () => new File([value], child),
            }
          : folder(value, child);
      }
    },
  } as unknown as FolderHandle;
}

const claudeLine = (id: string, timestamp: string, sessionId = 's1') =>
  JSON.stringify({
    type: 'user',
    uuid: id,
    sessionId,
    timestamp,
    origin: { kind: 'human' },
    message: { role: 'user', content: 'PRIVATE PROMPT' },
  });

const sessionFile = (
  path: string,
  text: string,
  lastModified = Date.parse('2026-12-10T20:00:00Z'),
): SessionFile => ({
  path,
  open: async () => new File([text], path, { lastModified }),
});

const paths = (files: SessionFile[]) => files.map(({ path }) => path).sort();

describe('filesFromHandle', () => {
  it('finds sessions and leaves out subagents and other files', async () => {
    const handle = folder({
      '-Users-me-app': {
        's1.jsonl': '',
        'notes.md': '',
        s1: { subagents: { 'agent-x.jsonl': '' } },
      },
    });

    expect(paths(await filesFromHandle('claude', handle))).toEqual([
      '-Users-me-app/s1.jsonl',
    ]);
  });

  it.each([
    [
      'claude' as const,
      { 'history.jsonl': '', projects: { app: { 'a.jsonl': '' } } },
      ['projects/app/a.jsonl'],
    ],
    [
      'codex' as const,
      {
        'history.jsonl': '',
        sessions: { '2026': { 'a.jsonl': '' } },
        archived_sessions: { 'b.jsonl': '' },
      },
      ['archived_sessions/b.jsonl', 'sessions/2026/a.jsonl'],
    ],
  ])(
    'uses only the session folders when all of .%s is picked',
    async (source, tree, expected) => {
      expect(paths(await filesFromHandle(source, folder(tree)))).toEqual(
        expected,
      );
    },
  );

  it('opens no other folders', async () => {
    const locked = () =>
      Object.assign(folder({}), {
        async *values() {
          throw new DOMException('', 'NotAllowedError');
        },
      });
    const handle = Object.assign(folder({}, '.claude'), {
      async *values() {
        yield Object.assign(locked(), { name: 'plugins' });
        yield Object.assign(folder({}, 'projects'), {
          async *values() {
            yield Object.assign(locked(), { name: 'subagents' });
            yield* folder({ 'a.jsonl': '' }).values();
          },
        });
      },
    });

    expect(paths(await filesFromHandle('claude', handle))).toEqual([
      'projects/a.jsonl',
    ]);
  });

  it('reads nothing else when the session folders are missing', async () => {
    const handle = folder({ 'history.jsonl': '', projects: {} }, '.claude');

    await expect(filesFromHandle('claude', handle)).resolves.toEqual([]);
  });

  describe('when a folder is gone', () => {
    const gone = (name: string) =>
      Object.assign(folder({}, name), {
        async *values() {
          throw new DOMException('', 'NotFoundError');
        },
      });

    it('leaves out one the agent deleted', async () => {
      const handle = Object.assign(folder({}), {
        async *values() {
          yield gone('deleted');
          yield* folder({ 'a.jsonl': '' }).values();
        },
      });

      expect(paths(await filesFromHandle('claude', handle))).toEqual([
        'a.jsonl',
      ]);
    });

    it('fails if it is the picked one', async () => {
      await expect(
        filesFromHandle('claude', gone('projects')),
      ).rejects.toMatchObject({ name: 'NotFoundError' });
    });
  });

  it('does not wander deep into an unrelated folder', async () => {
    const deep = { a: { b: { c: { d: { e: { f: { 'x.jsonl': '' } } } } } } };

    await expect(filesFromHandle('claude', folder(deep))).resolves.toEqual([]);
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      filesFromHandle('claude', folder({ a: {} }), controller.signal),
    ).rejects.toThrow();
  });
});

describe('filesFromInput', () => {
  it('reads the same files from a folder input', () => {
    const file = (webkitRelativePath: string) =>
      Object.defineProperty(new File([''], 'x'), 'webkitRelativePath', {
        value: webkitRelativePath,
      });

    expect(
      paths(
        filesFromInput('claude', [
          file('.claude/history.jsonl'),
          file('.claude/projects/app/a.jsonl'),
          file('.claude/projects/app/a/subagents/b.jsonl'),
        ]),
      ),
    ).toEqual(['projects/app/a.jsonl']);
    expect(
      paths(filesFromInput('claude', [file('projects/app/a.jsonl')])),
    ).toEqual(['app/a.jsonl']);
    expect(filesFromInput('claude', [file('.claude/history.jsonl')])).toEqual(
      [],
    );
  });
});

describe('countSessionFiles', () => {
  const options = { timeZone: 'UTC' };

  it('returns dates and counts, and nothing else', async () => {
    const result = await countSessionFiles(
      'claude',
      [
        sessionFile('a.jsonl', claudeLine('1', '2026-12-09T10:00:00Z')),
        sessionFile('b.jsonl', claudeLine('2', '2026-12-09T11:00:00Z', 's2')),
      ],
      options,
    );

    expect(result).toEqual([{ date: '2026-12-09', sessions: 2, messages: 2 }]);
  });

  it('reports progress', async () => {
    const onProgress = vi.fn();
    await countSessionFiles(
      'claude',
      [sessionFile('a.jsonl', ''), sessionFile('b.jsonl', '')],
      { ...options, onProgress },
    );

    expect(onProgress.mock.calls).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ]);
  });

  describe('since a date', () => {
    const since = '2026-12-09';

    it('skips files that have not changed since then', async () => {
      const old = sessionFile(
        'old.jsonl',
        claudeLine('1', '2026-12-09T10:00:00Z'),
        Date.parse('2026-12-07T12:00:00Z'),
      );

      const days = await countSessionFiles('claude', [old], {
        ...options,
        since,
      });
      expect(days).toEqual([]);
    });

    it('returns only days it has read completely', async () => {
      // This file also holds an older day. Other files for that day may have
      // been skipped, so its total would be too low.
      const file = sessionFile(
        'a.jsonl',
        [
          claudeLine('1', '2026-12-01T10:00:00Z'),
          claudeLine('2', '2026-12-09T10:00:00Z'),
        ].join('\n'),
      );

      const days = await countSessionFiles('claude', [file], {
        ...options,
        since,
      });
      expect(days).toEqual([{ date: '2026-12-09', sessions: 1, messages: 1 }]);
    });
  });

  it('reads the files Codex compresses', async () => {
    // One prompt, compressed with Node's zstd. Not made here because Node 20,
    // like Chrome, has no zstd of its own.
    const data = Buffer.from(
      'KLUv/WAQAPUFAGILJSFAa6sDmIMh8foljSAQc5fw+kOHyeCcPUGraW13Ih235kxzzicIAiGBABgkBQoHCeTrHbejdD9P6HwVjXkRzXKCEgwgVVWkBDjFcCRlsVko27swUDoGt9+CLk3JoUglJKBUfZ2BrXnh658rGLKO27CHOf8W9/V1zULyzxN/XXlvrCtNLozG/Lz1QhblY17++jKMfiMPAEUDYLTxVGTEzKAIg4+xgNsDxqKs9tFZEksD5gIY5F5nrwEtQAE=',
      'base64',
    );

    await expect(
      countSessionFiles(
        'codex',
        [{ path: 'a.jsonl.zst', open: async () => new File([data], 'a') }],
        options,
      ),
    ).resolves.toEqual([{ date: '2026-12-09', sessions: 1, messages: 1 }]);
  });

  it('carries on when a file is deleted while counting', async () => {
    const deleted: SessionFile = {
      path: 'gone.jsonl',
      open: async () => {
        throw new DOMException('gone', 'NotFoundError');
      },
    };
    const kept = sessionFile(
      'a.jsonl',
      claudeLine('1', '2026-12-09T10:00:00Z'),
    );

    const days = await countSessionFiles('claude', [deleted, kept], options);
    expect(days).toHaveLength(1);
  });

  describe('when a file changes while it is being read', () => {
    const changing = (failures: number) => {
      const text = claudeLine('1', '2026-12-09T10:00:00Z');
      const open = vi.fn(async () => {
        const file = new File([text], 'a.jsonl');
        if (open.mock.calls.length <= failures) {
          file.text = async () => {
            throw new DOMException('', 'NotReadableError');
          };
        }
        return file;
      });
      return { path: 'a.jsonl', open };
    };

    it('opens it again', async () => {
      const days = await countSessionFiles('claude', [changing(2)], options);
      expect(days).toEqual([{ date: '2026-12-09', sessions: 1, messages: 1 }]);
    });

    it('gives up in the end', async () => {
      const file = changing(Infinity);

      await expect(
        countSessionFiles('claude', [file], options),
      ).rejects.toMatchObject({ name: 'NotReadableError' });
      expect(file.open).toHaveBeenCalledTimes(3);
    });
  });
});
