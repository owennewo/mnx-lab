-- What the owner played with the microphone in Follow (docs/play-along.md). One FLAC per row, which
-- carries its own log. Unlike everything else here these are really deleted, file and row: 30 days
-- after they were played, unless pinned (`expires_at` null), or when the owner says so.
CREATE TABLE performances (
  id           TEXT PRIMARY KEY,
  owner        TEXT NOT NULL,
  piece_id     TEXT NOT NULL REFERENCES pieces(id),
  rendition_id TEXT REFERENCES renditions(id),
  r2_key       TEXT NOT NULL,
  sha256       TEXT NOT NULL,
  bytes        INTEGER NOT NULL,
  duration_s   REAL NOT NULL,
  played_at    TEXT NOT NULL,
  expires_at   TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX performances_by_piece ON performances (owner, piece_id, played_at);
CREATE INDEX performances_by_expiry ON performances (owner, expires_at) WHERE expires_at IS NOT NULL;
