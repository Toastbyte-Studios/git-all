import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import {
  countByDay,
  isCompressed,
  parseRecords,
  PROMPT_FINDERS,
  selectSessionFiles,
  type Prompt,
} from '../../src/lib/agent-sessions';
import type { AgentActivity } from '../../src/lib/types';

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
  ): Promise<CollectedActivity> => {
    const files = selectSessionFiles(
      (await Promise.all(folders.map(filesIn))).flat(),
      // Relative, so that the names of the folders above don't matter.
      ({ name }) => name.split(path.sep).join('/'),
    ).map(({ file }) => file);
    const prompts: Prompt[] = [];
    // One at a time: transcripts can be large.
    for (const file of files) {
      const records = parseRecords(await readText(file));
      prompts.push(...PROMPT_FINDERS[source](records, file));
    }
    return {
      source,
      days: countByDay(prompts, timeZone),
      filesRead: files.length,
    };
  };

  return [
    await read('claude', [path.join(claudeHome, 'projects')]),
    await read('codex', [
      path.join(codexHome, 'sessions'),
      path.join(codexHome, 'archived_sessions'),
    ]),
  ];
}

/** Every file under `folder`, or none if the folder doesn't exist. */
async function filesIn(
  folder: string,
): Promise<{ file: string; name: string }[]> {
  try {
    const names = await readdir(folder, { recursive: true });
    return names.map((name) => ({ file: path.join(folder, name), name }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

async function readText(file: string): Promise<string> {
  const raw = await readFile(file);
  return (isCompressed(file) ? await decompress(raw) : raw).toString('utf8');
}

function decompress(data: Buffer): Promise<Buffer> {
  // Looked up here, not imported by name: older Node versions don't have it,
  // and a missing named import would stop this file from loading at all.
  if (!zlib.zstdDecompress) {
    throw new Error('Reading compressed sessions needs Node 22.15 or later.');
  }
  return promisify(zlib.zstdDecompress)(data);
}
