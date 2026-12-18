import {
  countByDay,
  isCompressed,
  parseRecords,
  PROMPT_FINDERS,
  selectSessionFiles,
  type Prompt,
} from './agent-sessions';
import { parseDateInput } from './contribution-period';
import type { AgentActivityDay, AgentActivitySource } from './types';

// Reads an agent's session files in the browser, from a folder the owner picks.
// File contents must never leave this module: it returns dates and counts only.

type ReadPermission = { mode: 'read' };

/** Chromium's directory handle, with the parts TypeScript doesn't know yet. */
export interface FolderHandle extends FileSystemDirectoryHandle {
  values(): AsyncIterable<FolderHandle | FileSystemFileHandle>;
  queryPermission(descriptor: ReadPermission): Promise<PermissionState>;
  requestPermission(descriptor: ReadPermission): Promise<PermissionState>;
}

type FolderPicker = (
  options: ReadPermission & { id: string },
) => Promise<FolderHandle>;

/** Chromium's folder picker, or undefined in other browsers. */
export function getFolderPicker(): FolderPicker | undefined {
  return (window as unknown as { showDirectoryPicker?: FolderPicker })
    .showDirectoryPicker;
}

/**
 * The folders that hold sessions, inside the agent's own folder. People are
 * asked for the first one, because the agent's folder can also hold sign-in
 * credentials.
 */
const SESSION_FOLDERS: Record<AgentActivitySource, string[]> = {
  claude: ['projects'],
  codex: ['sessions', 'archived_sessions'],
};

/** The path to paste into the folder window. */
export function sessionFolderPath(
  source: AgentActivitySource,
  platform: Platform,
): string {
  const folders = [`.${source}`, SESSION_FOLDERS[source][0]];
  return platform === 'windows'
    ? ['%USERPROFILE%', ...folders].join('\\')
    : ['~', ...folders].join('/');
}

export type Platform = 'mac' | 'windows' | 'linux' | 'mobile';

export function getPlatform(): Platform {
  const agent = navigator.userAgent;
  // iPads identify as Macs, but Macs have no touch screen.
  if (
    /Android|iPhone|iPad|Mobi/.test(agent) ||
    (/Mac/.test(agent) && navigator.maxTouchPoints > 1)
  ) {
    return 'mobile';
  }
  if (/Mac/.test(agent)) return 'mac';
  return /Windows/.test(agent) ? 'windows' : 'linux';
}

export const isNamed = (error: unknown, name: string) =>
  error instanceof DOMException && error.name === name;

export interface SessionFile {
  /** Relative to the picked folder, with `/` between folders. */
  path: string;
  open: () => Promise<File>;
}

/** Enough for `.codex/sessions/<year>/<month>/<day>/<file>`. */
const MAX_DEPTH = 5;

/**
 * Keeps to the session folders when the agent's whole folder was picked, even
 * if they are empty or missing: what else is in there is none of our business.
 */
function inSessionFolders(
  source: AgentActivitySource,
  pickedName: string,
  files: SessionFile[],
): SessionFile[] {
  const within = files.filter(({ path }) =>
    SESSION_FOLDERS[source].some((folder) => path.startsWith(`${folder}/`)),
  );
  return selectSessionFiles(
    within.length > 0 || pickedName === `.${source}` ? within : files,
    ({ path }) => path,
  );
}

/** Lists the session files in a folder picked with Chromium's picker. */
export async function filesFromHandle(
  source: AgentActivitySource,
  handle: FolderHandle,
  signal?: AbortSignal,
): Promise<SessionFile[]> {
  const files: SessionFile[] = [];
  // Saves time, and the agent's other folders may not be readable.
  const canHoldSessions = (name: string, depth: number) =>
    name !== 'subagents' &&
    (depth > 1 ||
      handle.name !== `.${source}` ||
      SESSION_FOLDERS[source].includes(name));
  const walk = async (folder: FolderHandle, prefix: string, depth: number) => {
    for await (const entry of folder.values()) {
      signal?.throwIfAborted();
      const path = prefix + entry.name;
      if (entry.kind === 'file') {
        files.push({ path, open: () => entry.getFile() });
      } else if (depth < MAX_DEPTH && canHoldSessions(entry.name, depth)) {
        try {
          await walk(entry, `${path}/`, depth + 1);
        } catch (error) {
          // The agent deleted it while this ran. Unlike the picked folder
          // itself going missing, that is nothing to report.
          if (!isNamed(error, 'NotFoundError')) throw error;
        }
      }
    }
  };
  await walk(handle, '', 1);
  return inSessionFolders(source, handle.name, files);
}

/** Lists the session files in a folder picked with a folder input. */
export function filesFromInput(
  source: AgentActivitySource,
  list: Iterable<File>,
): SessionFile[] {
  let pickedName = '';
  const files = Array.from(list, (file) => {
    const [first, ...rest] = file.webkitRelativePath.split('/');
    pickedName = first;
    return { path: rest.join('/'), open: async () => file };
  });
  return inSessionFolders(source, pickedName, files);
}

export interface CountOptions {
  /**
   * Only count days from this local date (`YYYY-MM-DD`) on. Files that haven't
   * changed since then are skipped, because they can't hold a later prompt.
   */
  since?: string;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
  /** IANA name. Defaults to the browser's own time zone. */
  timeZone?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Counts prompts and sessions per day. Reads one file at a time. */
export async function countSessionFiles(
  source: AgentActivitySource,
  files: SessionFile[],
  { since, onProgress, signal, timeZone }: CountOptions = {},
): Promise<AgentActivityDay[]> {
  // A day early, so that no time zone can make this later than local midnight.
  const changedAfter = since
    ? (parseDateInput(since)?.getTime() ?? 0) - DAY_MS
    : 0;
  const prompts: Prompt[] = [];

  for (const [index, file] of files.entries()) {
    signal?.throwIfAborted();
    onProgress?.(index, files.length);
    const text = await readSession(file, changedAfter);
    prompts.push(...PROMPT_FINDERS[source](parseRecords(text), file.path));
  }
  signal?.throwIfAborted();
  onProgress?.(files.length, files.length);

  const days = countByDay(prompts, timeZone);
  return since ? days.filter(({ date }) => date >= since) : days;
}

const READ_ATTEMPTS = 3;

/** Resolves to nothing if it hasn't changed, or is gone. */
async function readSession(
  { path, open }: SessionFile,
  changedAfter: number,
): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const file = await open();
      if (file.lastModified < changedAfter) return '';
      return isCompressed(path) ? await decompress(file) : await file.text();
    } catch (error) {
      // The agent deletes old sessions, possibly while this runs.
      if (isNamed(error, 'NotFoundError')) return '';
      // A session in use was written to between opening and reading it.
      // Opening it again gets the new version.
      if (isNamed(error, 'NotReadableError') && attempt < READ_ATTEMPTS) {
        continue;
      }
      throw error;
    }
  }
}

/** Codex compresses older sessions with Zstandard, which Chrome can't read. */
async function decompress(file: File): Promise<string> {
  // Most people have no compressed sessions, so it isn't loaded up front.
  const [{ decompress }, data] = await Promise.all([
    import('fzstd'),
    file.arrayBuffer(),
  ]);
  return new TextDecoder().decode(decompress(new Uint8Array(data)));
}
