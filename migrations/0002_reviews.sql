-- The reviews a read was based on. Kept so a better way of counting can be applied
-- to places already read without asking the review source again.
CREATE TABLE reviews (
  cid TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
