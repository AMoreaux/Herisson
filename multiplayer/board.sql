-- Public projections only. A null summary is a withdrawal tombstone.
CREATE TABLE IF NOT EXISTS results (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  summary TEXT
);
