import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { version } from '../../package.json';
import { IMPORT_URL, main, type MainDeps } from '../main';

let home: string;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'gitall-sync-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function write(file: string, contents: string) {
  const target = path.join(home, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, contents);
}

function addClaudePrompts(...timestamps: string[]) {
  write(
    '.claude/projects/app/s1.jsonl',
    timestamps
      .map((timestamp, i) =>
        JSON.stringify({
          type: 'user',
          uuid: `u${i}`,
          sessionId: 's1',
          timestamp,
          origin: { kind: 'human' },
          message: { role: 'user', content: 'PRIVATE PROMPT' },
        }),
      )
      .join('\n'),
  );
}

async function run(args: string[] = [], overrides: Partial<MainDeps> = {}) {
  let out = '';
  let err = '';
  const deps: MainDeps = {
    args,
    home,
    env: {},
    interactive: true,
    timeZone: 'UTC',
    write: (text) => void (out += text),
    writeError: (text) => void (err += text),
    confirm: vi.fn(async () => true),
    copy: vi.fn(async () => true),
    open: vi.fn(async () => true),
    ...overrides,
  };
  const code = await main(deps);
  return { code, out, err, deps };
}

const COPIED =
  'gitall-activity v1\nclaude 2025-12-30 1 1\nclaude 2026-01-02 1 2\n';

describe('main', () => {
  it('summarises, asks, copies the counts and opens GitAll', async () => {
    addClaudePrompts(
      '2025-12-30T12:00:00Z',
      '2026-01-02T12:00:00Z',
      '2026-01-02T13:00:00Z',
    );

    const { code, out, deps } = await run();

    expect(code).toBe(0);
    expect(out).toContain(
      'Claude Code  3 prompts on 2 days, Dec 30, 2025 to Jan 2, 2026',
    );
    expect(out).toContain('Only these dates and counts are shared');
    expect(deps.copy).toHaveBeenCalledExactlyOnceWith(COPIED);
    expect(deps.open).toHaveBeenCalledExactlyOnceWith(IMPORT_URL);
    expect(out).not.toContain('PRIVATE');
  });

  it('never puts the counts in the address it opens', () => {
    expect(IMPORT_URL).toBe('https://gitall.app/whoami?import=agent-activity');
  });

  it('does nothing when the answer is no', async () => {
    addClaudePrompts('2026-01-02T12:00:00Z');

    const { code, out, deps } = await run([], { confirm: async () => false });

    expect(code).toBe(0);
    expect(out).toContain('Nothing was copied');
    expect(deps.copy).not.toHaveBeenCalled();
    expect(deps.open).not.toHaveBeenCalled();
  });

  it('prints the counts to copy by hand when there is no clipboard', async () => {
    addClaudePrompts('2026-01-02T12:00:00Z');

    const { out, deps } = await run([], { copy: async () => false });

    expect(out).toContain('gitall-activity v1\nclaude 2026-01-02 1 1\n');
    expect(out).toContain(IMPORT_URL);
    // Signing in drops the part of the address that opens the paste box.
    expect(out).toContain('asks you to sign in');
    expect(deps.open).not.toHaveBeenCalled();
  });

  it('gives the address when the browser cannot be opened', async () => {
    addClaudePrompts('2026-01-02T12:00:00Z');

    const { out } = await run([], { open: async () => false });

    expect(out).toContain(IMPORT_URL);
  });

  it.each([
    ['--print is used', ['--print'], true],
    ['output is piped', [], false],
  ])('prints only the counts when %s', async (_label, args, interactive) => {
    addClaudePrompts('2026-01-02T12:00:00Z');

    const { code, out, deps } = await run(args, { interactive });

    expect(code).toBe(0);
    expect(out).toBe('gitall-activity v1\nclaude 2026-01-02 1 1\n');
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(deps.copy).not.toHaveBeenCalled();
  });

  it('explains when there is nothing to count', async () => {
    const { code, out, err, deps } = await run();

    expect(code).toBe(1);
    expect(out).toBe('');
    expect(err).toContain('No Claude Code or Codex prompts found');
    expect(deps.confirm).not.toHaveBeenCalled();
  });

  it('warns when files exist but nothing in them could be counted', async () => {
    addClaudePrompts('2026-01-02T12:00:00Z');
    write('.codex/sessions/a.jsonl', '{"type":"something_new"}');

    const { code, out, err } = await run(['--print']);

    expect(code).toBe(0);
    expect(out).not.toContain('codex');
    expect(err).toContain('Found 1 Codex file but no prompts');
    expect(err).toContain('/issues');
  });

  it('reports unreadable files without a stack trace', async () => {
    write('.codex/sessions/a.jsonl.zst', 'damaged');

    const { code, err } = await run();

    expect(code).toBe(1);
    expect(err).toMatch(/^Couldn’t read your session files: /);
    expect(err).not.toContain('    at ');
  });

  it('has help and a version, and rejects unknown options', async () => {
    expect((await run(['--help'])).out).toContain('Usage: gitall-sync');
    expect((await run(['--version'])).out).toBe(`${version}\n`);
    const unknown = await run(['--upload']);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain('--upload');
  });
});
