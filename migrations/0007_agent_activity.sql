-- Daily AI coding agent usage, imported by the profile owner.
--
-- This is self-reported: it comes from a file on the owner's own machine (for
-- Claude Code, `~/.claude/stats-cache.json`), not from a verified provider. It
-- is kept apart from commit data so the two are never added together.
--
-- What is stored is deliberately small: session and message counts per day.
-- Tokens, costs, models and prompts are not stored.
--
-- One row per active day, so importing again adds new days without losing old
-- ones. When a day already exists the import keeps the higher count, which
-- means importing the same file twice never double-counts. The trade-off is
-- that someone with two machines sees the busier one for each day, not the sum.

-- Governs what *visitors* see; the owner always sees their own. Separate from
-- `show_agent_attribution` (0005) because agreeing to show agent-attributed
-- commits is not agreeing to show usage. Turning this off hides the rows
-- rather than deleting them, since the owner's file may no longer hold the
-- older days.
ALTER TABLE users ADD COLUMN show_agent_activity INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS agent_activity_days (
  user_id TEXT NOT NULL,
  source TEXT NOT NULL,                 -- 'claude'
  date TEXT NOT NULL,                   -- YYYY-MM-DD
  sessions INTEGER NOT NULL CHECK (sessions >= 0),
  messages INTEGER NOT NULL CHECK (messages >= 0),
  PRIMARY KEY (user_id, source, date),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) WITHOUT ROWID;
