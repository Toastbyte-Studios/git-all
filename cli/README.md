# gitall-sync

Counts the prompts you typed into Claude Code and Codex each day, so you can add them to your [GitAll](https://gitall.app) profile.

```bash
npx gitall-sync
```

It shows you the totals, asks before doing anything, then copies the dates and counts and opens GitAll. Paste them into the box, check the preview and save.

## What is shared

Only this, one line per agent and day:

```
gitall-activity v1
claude 2026-12-03 2 5
codex 2026-12-04 1 3
```

Each line is the agent, the date, the number of sessions and the number of prompts. Run `npx gitall-sync --print` to see yours without copying anything.

Your prompts, the agent's replies, and the names of your files and projects stay on your computer. The command makes no network requests itself. On GitAll, only you can see imported activity, and you can remove it at any time.

## What is counted

- **Prompts** are messages you typed. Replies, tool results, subagents and Claude Code slash commands don't count.
- **Sessions** are conversations with at least one prompt that day.
- **Days** use your computer's time zone.

It reads `~/.claude/projects`, `~/.codex/sessions` and `~/.codex/archived_sessions`, or the folders set in `CLAUDE_CONFIG_DIR` and `CODEX_HOME`.

Claude Code deletes old transcripts, after 30 days by default, so run this every few weeks to keep your history. Importing the same days again is safe: GitAll keeps the higher count for each day and never adds them together. That also means that if you use two computers, each day shows the busier one.

Work done in cloud sessions isn't on your computer, so it isn't counted.

## Requirements

Node.js 20.9 or later. Reading Codex sessions that Codex has compressed needs Node.js 22.15 or later.

## License

[AGPL-3.0-only](https://github.com/Toastbyte-Studios/git-all/blob/main/LICENSE)
