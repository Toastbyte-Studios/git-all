import { isRecord, type JsonRecord } from './json';
import type { Prompt } from './day-counts';

/**
 * A complete tagged note at the start of a text block. Claude Code and its IDE
 * extensions attach these in front of what the person typed, for example
 * `<ide_opened_file>`. Every tag seen so far contains `_` or `-`, and requiring
 * one keeps a prompt that starts with pasted HTML from being mistaken for a
 * note.
 */
const ATTACHED_NOTE = /^\s*<([a-z]+(?:[_-][a-z]+)+)\b[^>]*>[\s\S]*?<\/\1>/i;

/** How Claude Code records a slash command, such as `/clear`. */
const SLASH_COMMAND = /^\s*<command-(?:name|message)>/;

/**
 * Finds the prompts a person typed in one Claude Code transcript.
 *
 * The format is undocumented. Replies, tool results, subagents and slash
 * commands are all excluded, because one request can produce dozens of them.
 *
 * @param fallbackSessionId Used when a record doesn't name its session.
 */
export function claudePrompts(
  records: Iterable<JsonRecord>,
  fallbackSessionId: string,
): Prompt[] {
  const prompts: Prompt[] = [];
  for (const record of records) {
    if (!isTypedPrompt(record)) continue;
    prompts.push({
      ...(typeof record.uuid === 'string' && { id: record.uuid }),
      sessionId:
        typeof record.sessionId === 'string'
          ? record.sessionId
          : fallbackSessionId,
      timestamp: String(record.timestamp),
    });
  }
  return prompts;
}

function isTypedPrompt(record: JsonRecord): boolean {
  if (record.type !== 'user') return false;
  if (record.isSidechain || record.isMeta || record.isCompactSummary) {
    return false;
  }

  const blocks = contentBlocks(record);
  // Tool results are recorded as `user` too.
  if (blocks.some((block) => block.type === 'tool_result')) return false;

  if (blocks.some((block) => SLASH_COMMAND.test(String(block.text ?? '')))) {
    return false;
  }

  // Current versions say who wrote the record, so trust that when it's there.
  if (isRecord(record.origin) && typeof record.origin.kind === 'string') {
    return record.origin.kind === 'human';
  }

  return blocks.some((block) => {
    if (block.type !== 'text') return block.type === 'image';
    const typed = stripAttachedNotes(String(block.text ?? ''));
    return typed !== '' && !typed.startsWith('[Request interrupted by user');
  });
}

function contentBlocks(record: JsonRecord): JsonRecord[] {
  const content = isRecord(record.message) ? record.message.content : undefined;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content.filter(isRecord) : [];
}

function stripAttachedNotes(text: string): string {
  let rest = text;
  for (
    let note = ATTACHED_NOTE.exec(rest);
    note;
    note = ATTACHED_NOTE.exec(rest)
  ) {
    rest = rest.slice(note[0].length);
  }
  return rest.trim();
}
