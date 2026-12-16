import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { claudePrompts } from './claude';
import { codexPrompts } from './codex';
import { countByDay, type Prompt } from './day-counts';
import { isRecord, type JsonRecord } from './json';
import type { AgentActivity } from '../../src/lib/types';

const COMPRESSED = '.zst';

export interface CollectedActivity extends AgentActivity {
  /**
   * Session files read. Files but no days means the agent's format has
   * probably changed, which is different from not using the agent.
   */
  filesRead: number;
}

export interface CollectOptions {
  /** The person's home folder. */
  home: string;
  env: Record<string, string | undefined>;
  /** IANA name. Defaults to the machine's own time zone. */
  timeZone?: string;
}

type PromptFinder = (records: JsonRecord[], fallbackId: string) => Prompt[];

/**
 * Counts each agent's prompts and sessions per day from the files it keeps on
 * this machine. Only dates and counts leave this function.
 *
 * Rejects if a session file can't be read, rather than quietly undercounting.
 */
export async function collectAgentActivity({
  home,
  env,
  timeZone,
}: CollectOptions): Promise<CollectedActivity[]> {
  const claudeHome = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const codexHome = env.CODEX_HOME || path.join(home, '.codex');

  const read = async (
    source: AgentActivity['source'],
    folders: string[],
    findPrompts: PromptFinder,
  ): Promise<CollectedActivity> => {
    // Codex file names start with a timestamp, so sorting by name across
    // folders reads an original session before any fork that copied it.
    const files = (await Promise.all(folders.map(sessionFiles)))
      .flat()
      .sort((a, b) => (path.basename(a) < path.basename(b) ? -1 : 1));
    const prompts: Prompt[] = [];
    // One at a time: transcripts can be large.
    for (const file of files) {
      prompts.push(...findPrompts(await readRecords(file), file));
    }
    return {
      source,
      days: countByDay(prompts, timeZone),
      filesRead: files.length,
    };
  };

  return [
    await read('claude', [path.join(claudeHome, 'projects')], claudePrompts),
    await read(
      'codex',
      [
        path.join(codexHome, 'sessions'),
        path.join(codexHome, 'archived_sessions'),
      ],
      codexPrompts,
    ),
  ];
}

/** Session files under `folder`, or none if the folder doesn't exist. */
async function sessionFiles(folder: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(folder, { recursive: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }

  const plain = new Set(names.filter((name) => name.endsWith('.jsonl')));
  // Codex compresses old sessions in place, so both copies can exist briefly.
  const compressed = names.filter(
    (name) =>
      name.endsWith(`.jsonl${COMPRESSED}`) &&
      !plain.has(name.slice(0, -COMPRESSED.length)),
  );

  return [...plain, ...compressed]
    .filter((name) => !name.split(path.sep).includes('subagents'))
    .map((name) => path.join(folder, name));
}

/** Parses a JSON Lines file, skipping lines that aren't JSON objects. */
async function readRecords(file: string): Promise<JsonRecord[]> {
  const raw = await readFile(file);
  const contents = file.endsWith(COMPRESSED) ? await decompress(raw) : raw;

  const records: JsonRecord[] = [];
  for (const line of contents.toString('utf8').split('\n')) {
    try {
      const value: unknown = JSON.parse(line);
      if (isRecord(value)) records.push(value);
    } catch {
      // Blank, or still being written by a running session.
    }
  }
  return records;
}

function decompress(data: Buffer): Promise<Buffer> {
  // Looked up here, not imported by name: older Node versions don't have it,
  // and a missing named import would stop this file from loading at all.
  if (!zlib.zstdDecompress) {
    throw new Error('Reading compressed sessions needs Node 22.15 or later.');
  }
  return promisify(zlib.zstdDecompress)(data);
}
