CREATE TABLE IF NOT EXISTS reviewer_state (
  reviewer TEXT PRIMARY KEY,
  items_json TEXT NOT NULL,
  progress_json TEXT NOT NULL,
  sequence_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
