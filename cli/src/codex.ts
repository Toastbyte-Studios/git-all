import { isRecord, type JsonRecord } from './json';
import type { Prompt } from './day-counts';

/** `thread_source` values for sessions Codex starts by itself. */
const AUTOMATED_THREADS = new Set([
  'subagent',
  'guardian_review',
  'memory_consolidation',
]);

/**
 * Finds the prompts a person typed in one Codex session file.
 *
 * Codex has two history formats. One records each prompt as a completed
 * `UserMessage` item, the other as a `user_message` event. A file should only
 * use one; if both turn up, the items win so nothing is counted twice.
 *
 * `response_item` messages with the `user` role are not counted: Codex also
 * uses them for context it adds itself, such as AGENTS.md.
 *
 * @param fallbackSessionId Used when the file has no session metadata.
 */
export function codexPrompts(
  records: Iterable<JsonRecord>,
  fallbackSessionId: string,
): Prompt[] {
  let sessionId: string | undefined;
  const items: Omit<Prompt, 'sessionId'>[] = [];
  const events: Omit<Prompt, 'sessionId'>[] = [];

  for (const record of records) {
    const payload = isRecord(record.payload) ? record.payload : {};

    if (record.type === 'session_meta') {
      // Only the first one describes this file. A fork can also contain a
      // copy of its parent's.
      if (sessionId !== undefined) continue;
      if (isAutomated(payload)) return [];
      sessionId =
        typeof payload.id === 'string' ? payload.id : fallbackSessionId;
      continue;
    }

    if (record.type !== 'event_msg') continue;
    const timestamp = String(record.timestamp);
    if (payload.type === 'user_message') {
      events.push({ timestamp });
    } else if (
      payload.type === 'item_completed' &&
      isRecord(payload.item) &&
      payload.item.type === 'UserMessage'
    ) {
      const id = promptId(payload.turn_id, payload.item.id);
      items.push({ ...(id !== undefined && { id }), timestamp });
    }
  }

  return (items.length > 0 ? items : events).map((prompt) => ({
    ...prompt,
    sessionId: sessionId ?? fallbackSessionId,
  }));
}

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

/**
 * An ID that is the same for copies of a prompt and different otherwise.
 *
 * Item IDs restart at `item-1` in every file, so they only identify a prompt
 * together with its turn. Older files number their turns too. Those get no ID:
 * counting a copied prompt twice is better than dropping a real one.
 */
function promptId(turnId: unknown, itemId: unknown): string | undefined {
  if (typeof turnId !== 'string' || typeof itemId !== 'string')
    return undefined;
  return UUID.test(turnId) ? `${turnId}/${itemId}` : undefined;
}

/**
 * `source` is a string such as `vscode` for sessions a person started, or an
 * object such as `{ subagent: … }`. `{ custom: … }` is another app built on
 * Codex, which is still a person's session.
 */
function isAutomated({ source, thread_source }: JsonRecord): boolean {
  if (isRecord(source) && ('subagent' in source || 'internal' in source)) {
    return true;
  }
  return (
    typeof thread_source === 'string' && AUTOMATED_THREADS.has(thread_source)
  );
}
