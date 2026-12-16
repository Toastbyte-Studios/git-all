import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { build } from '../../build.mjs';

// Runs the file people will actually get from npm.

let folder: string;
let command: string;

beforeAll(async () => {
  folder = mkdtempSync(path.join(tmpdir(), 'gitall-sync-'));
  command = path.join(folder, 'index.js');
  // Packages declare `"type": "module"`; so must this copy.
  writeFileSync(path.join(folder, 'package.json'), '{"type":"module"}');
  await build(command);
});
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe('published command', () => {
  it('counts prompts on its own, with no installed packages', () => {
    const projects = path.join(folder, '.claude/projects/app');
    mkdirSync(projects, { recursive: true });
    writeFileSync(
      path.join(projects, 's1.jsonl'),
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        sessionId: 's1',
        timestamp: '2026-01-02T12:00:00Z',
        origin: { kind: 'human' },
        message: { role: 'user', content: 'PRIVATE PROMPT' },
      }),
    );

    const output = execFileSync(process.execPath, [command], {
      encoding: 'utf8',
      env: {
        HOME: folder,
        USERPROFILE: folder,
        TZ: 'UTC',
        NODE_ENV: 'production',
      },
    });

    expect(output).toBe('gitall-activity v1\nclaude 2026-01-02 1 1\n');
  });

  it('can be run directly and makes no network requests', () => {
    const code = readFileSync(command, 'utf8');

    expect(code.startsWith('#!/usr/bin/env node\n')).toBe(true);
    expect(code).not.toMatch(
      /\bfetch\(|["'](?:node:)?(?:https?|http2|net|tls|dgram|dns)["']/,
    );
  });
});
