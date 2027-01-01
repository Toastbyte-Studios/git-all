import { claudePrompts } from './claude';
import { codexPrompts } from './codex';
import type { AgentActivitySource } from '../types';
import type { Prompt } from './day-counts';
import type { JsonRecord } from './json';

// Shared by the website (src/lib/agent-folder.ts) and the gitall-sync command
// (cli/src/collect.ts), so nothing here may use browser or Node.js APIs.

export { countByDay, type Prompt } from './day-counts';
export { isCompressed, parseRecords, selectSessionFiles } from './files';

/** Finds the prompts a person typed in one session file. */
export const PROMPT_FINDERS: Record<
  AgentActivitySource,
  (records: JsonRecord[], fallbackSessionId: string) => Prompt[]
> = {
  claude: claudePrompts,
  codex: codexPrompts,
};
