import { isRecord, type JsonRecord } from './json';

const SESSION = '.jsonl';
const COMPRESSED = `${SESSION}.zst`;

export const isCompressed = (path: string) => path.endsWith(COMPRESSED);

/**
 * Picks the session files out of everything in an agent's folder, in the order
 * they should be read.
 *
 * Codex file names start with a timestamp, so sorting by name across folders
 * reads an original session before any fork that copied it. Codex also
 * compresses old sessions in place, so both copies can exist briefly; only the
 * plain one is kept.
 *
 * @param pathOf Returns a file's path, with `/` between folders.
 */
export function selectSessionFiles<T>(
  files: T[],
  pathOf: (file: T) => string,
): T[] {
  const plain = new Set(
    files.map(pathOf).filter((path) => path.endsWith(SESSION)),
  );
  return files
    .filter((file) => {
      const path = pathOf(file);
      if (path.split('/').includes('subagents')) return false;
      return (
        plain.has(path) ||
        (isCompressed(path) && !plain.has(path.slice(0, -'.zst'.length)))
      );
    })
    .map((file) => ({ file, name: pathOf(file).split('/').pop() ?? '' }))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map(({ file }) => file);
}

/** Parses JSON Lines, skipping lines that aren't JSON objects. */
export function parseRecords(text: string): JsonRecord[] {
  const records: JsonRecord[] = [];
  for (const line of text.split('\n')) {
    try {
      const value: unknown = JSON.parse(line);
      if (isRecord(value)) records.push(value);
    } catch {
      // Blank, or still being written by a running session.
    }
  }
  return records;
}
