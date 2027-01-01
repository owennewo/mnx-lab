-- What the listener hears in a recording (src/follow/hearSound.ts): what a take played in Follow is judged
-- against (docs/play-along.md, Stars). Worked out from the sound, so it can always be made again, and
-- it goes with its recording. `ears`: which listener heard it, and how the recording is tuned.
CREATE TABLE recording_notes (
  recording_id TEXT PRIMARY KEY REFERENCES recordings(id) ON DELETE CASCADE,
  ears         TEXT NOT NULL,
  notes        TEXT NOT NULL,        -- JSON [ms, midi, ms, midi, …]
  created_at   TEXT NOT NULL
);
