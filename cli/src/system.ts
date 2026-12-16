import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

type Command = [program: string, ...args: string[]];

const CLIPBOARDS: Partial<Record<NodeJS.Platform, Command[]>> = {
  darwin: [['pbcopy']],
  win32: [['clip']],
};
const LINUX_CLIPBOARDS: Command[] = [
  ['wl-copy'],
  ['xclip', '-selection', 'clipboard'],
  ['xsel', '--clipboard', '--input'],
  // Windows Subsystem for Linux.
  ['clip.exe'],
];

/** Copies `text` with the first clipboard program that works. */
export async function copy(text: string): Promise<boolean> {
  for (const command of CLIPBOARDS[process.platform] ?? LINUX_CLIPBOARDS) {
    if (await run(command, text)) return true;
  }
  return false;
}

/** Opens `url` in the default browser. Only call this with a fixed address. */
export async function open(url: string): Promise<boolean> {
  if (process.platform === 'darwin') return run(['open', url]);
  if (process.platform === 'win32') {
    return run(['cmd', '/c', 'start', '', url]);
  }
  return run(['xdg-open', url]);
}

/** Asks a yes/no question. Enter means yes; Ctrl+C or end of input means no. */
export function confirm(question: string): Promise<boolean> {
  return new Promise((resolve) => {
    const prompt = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const leave = () => {
      process.stdout.write('\n');
      resolve(false);
    };
    prompt.once('close', leave);
    prompt.question(question, (answer) => {
      prompt.off('close', leave);
      prompt.close();
      resolve(/^(y|yes)?$/i.test(answer.trim()));
    });
  });
}

function run([program, ...args]: Command, input?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(program, args, {
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    child.once('error', () => resolve(false));
    child.once('exit', (code) => resolve(code === 0));
    // A program that quits early closes its end; `exit` already covers that.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
