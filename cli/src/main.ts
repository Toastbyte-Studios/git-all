import { parseArgs } from 'node:util';
import { version } from '../package.json';
import { collectAgentActivity, type CollectedActivity } from './collect';
import { formatActivity } from './format';

/** Opens the paste box. The counts must never be added to this address. */
export const IMPORT_URL = 'https://gitall.app/whoami?import=agent-activity';
const ISSUES_URL = 'https://github.com/Toastbyte-Studios/git-all/issues';

const NAMES: Record<CollectedActivity['source'], string> = {
  claude: 'Claude Code',
  codex: 'Codex',
};

const HELP = `Usage: gitall-sync [--print]

Counts the prompts you typed into Claude Code and Codex each day, then copies
the dates and counts so you can paste them into your GitAll profile.

  --print    Print the counts and stop, without copying or opening anything
  --version  Print the version
  --help     Print this help

It reads the session files both tools keep on this computer. Your prompts,
files and project names are never shown, copied or sent.
`;

export interface MainDeps {
  args: string[];
  home: string;
  env: Record<string, string | undefined>;
  /** Whether a person is at the terminal to answer a question. */
  interactive: boolean;
  timeZone?: string;
  write: (text: string) => void;
  writeError: (text: string) => void;
  confirm: (question: string) => Promise<boolean>;
  /** Resolves to false if there is no clipboard. */
  copy: (text: string) => Promise<boolean>;
  /** Resolves to false if there is no browser to open. */
  open: (url: string) => Promise<boolean>;
}

/** Runs the command and returns its exit code. */
export async function main(deps: MainDeps): Promise<number> {
  const { write, writeError } = deps;

  let options: { print?: boolean; help?: boolean; version?: boolean };
  try {
    options = parseArgs({
      args: deps.args,
      options: {
        print: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    }).values;
  } catch (error) {
    writeError(`${messageOf(error)}\n\n${HELP}`);
    return 2;
  }
  if (options.help) {
    write(HELP);
    return 0;
  }
  if (options.version) {
    write(`${version}\n`);
    return 0;
  }

  let collected: CollectedActivity[];
  try {
    collected = await collectAgentActivity(deps);
  } catch (error) {
    writeError(`Couldn’t read your session files: ${messageOf(error)}\n`);
    return 1;
  }

  for (const { source, days, filesRead } of collected) {
    if (filesRead > 0 && days.length === 0) {
      writeError(
        `Found ${plural(filesRead, `${NAMES[source]} file`)} but no prompts. ` +
          `If that’s wrong, its format may have changed: ${ISSUES_URL}\n`,
      );
    }
  }

  const activity = collected.filter(({ days }) => days.length > 0);
  if (activity.length === 0) {
    writeError('No Claude Code or Codex prompts found on this computer.\n');
    return 1;
  }

  const text = formatActivity(activity);
  if (options.print || !deps.interactive) {
    write(text);
    return 0;
  }

  write(`\n${activity.map(summaryLine).join('\n')}\n\n`);
  write(
    'Only these dates and counts are shared, and only you see them on GitAll.\n' +
      'To see exactly what is copied, run this again with --print.\n\n',
  );
  if (!(await deps.confirm('Copy them and open GitAll? (Y/n) '))) {
    write('Nothing was copied.\n');
    return 0;
  }

  if (!(await deps.copy(text))) {
    write(
      `Couldn’t reach the clipboard. Copy everything between the lines:\n\n` +
        `---\n${text}---\n\nThen paste it at ${IMPORT_URL}\n`,
    );
    return 0;
  }
  const opened = await deps.open(IMPORT_URL);
  write(
    opened
      ? `Copied. Paste it into the box on the page that just opened, or at:\n${IMPORT_URL}\n`
      : `Copied. Paste it into the box at:\n${IMPORT_URL}\n`,
  );
  write('If GitAll asks you to sign in, open that address again afterwards.\n');
  return 0;
}

function summaryLine({ source, days }: CollectedActivity): string {
  const prompts = days.reduce((total, day) => total + day.messages, 0);
  const from = formatDate(days[0].date);
  const to = formatDate(days[days.length - 1].date);
  return (
    `${NAMES[source].padEnd(11)}  ${plural(prompts, 'prompt')} on ` +
    `${plural(days.length, 'day')}, ${from === to ? from : `${from} to ${to}`}`
  );
}

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function plural(count: number, noun: string): string {
  return `${count.toLocaleString('en-US')} ${noun}${count === 1 ? '' : 's'}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
