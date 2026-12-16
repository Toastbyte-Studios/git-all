import { homedir } from 'node:os';
import { main } from './main';
import { confirm, copy, open } from './system';

process.exitCode = await main({
  args: process.argv.slice(2),
  home: homedir(),
  env: process.env,
  interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  write: (text) => void process.stdout.write(text),
  writeError: (text) => void process.stderr.write(text),
  confirm,
  copy,
  open,
});
