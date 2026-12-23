-- Matches played on the arena are kept beside the published ones and open by link; the catalogue lists only
-- online = 0. Publishing one of them clears the mark.
ALTER TABLE replays ADD COLUMN online INTEGER NOT NULL DEFAULT 0;
CREATE INDEX replays_catalogue ON replays(online, saved_at DESC, id);
