-- Places people have searched for. Lets a lookup start from our short id alone.
CREATE TABLE places (
  cid TEXT PRIMARY KEY,
  data_id TEXT NOT NULL,
  name TEXT NOT NULL,
  json TEXT NOT NULL,
  seen_at TEXT NOT NULL
);

-- The finished read of a restaurant: ranked dishes, quotes, photos, tips.
CREATE TABLE analyses (
  cid TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  top_dish TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX analyses_created ON analyses (created_at);

-- Search results, kept so the same search doesn't spend another request.
CREATE TABLE searches (
  key TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Counters: requests to the review source per month, and lookups per visitor per day.
CREATE TABLE usage (
  bucket TEXT NOT NULL,
  who TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, who)
);

-- Restaurants being read right now, so two people asking at once share one read.
CREATE TABLE running (
  cid TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL
);
