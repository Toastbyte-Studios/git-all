-- How many times someone has removed all of their agent activity.
--
-- A browser can remember a connected folder and add new days from it without
-- being asked. It stores this number alongside the folder. If the two no longer
-- match, the activity was removed from another browser since, so the folder is
-- forgotten instead of quietly adding everything back.
ALTER TABLE users ADD COLUMN agent_activity_removals INTEGER NOT NULL DEFAULT 0;
