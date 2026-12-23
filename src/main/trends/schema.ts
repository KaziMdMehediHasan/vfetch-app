// SQL for the Trends store. Each migration runs once, in order; `meta.schema_version` records the last.
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE IF NOT EXISTS items(
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    platform_id TEXT NOT NULL,
    url TEXT NOT NULL,
    author_id TEXT,
    author_name TEXT,
    title TEXT,
    caption TEXT,
    thumb TEXT,
    duration REAL,
    published_at INTEGER,
    format TEXT NOT NULL DEFAULT 'unknown',
    region TEXT,
    source TEXT NOT NULL,
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    views INTEGER,
    likes INTEGER,
    comments INTEGER,
    shares INTEGER,
    saves INTEGER
  );
  CREATE INDEX IF NOT EXISTS items_platform_pub ON items(platform, published_at);
  CREATE INDEX IF NOT EXISTS items_author ON items(author_id);
  CREATE INDEX IF NOT EXISTS items_last_seen ON items(last_seen_at);

  CREATE TABLE IF NOT EXISTS item_niches(
    item_id TEXT NOT NULL,
    niche TEXT NOT NULL,
    PRIMARY KEY(item_id, niche)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS item_niches_niche ON item_niches(niche);

  CREATE TABLE IF NOT EXISTS snapshots(
    item_id TEXT NOT NULL,
    taken_at INTEGER NOT NULL,
    views INTEGER,
    likes INTEGER,
    comments INTEGER,
    shares INTEGER,
    saves INTEGER,
    PRIMARY KEY(item_id, taken_at)
  ) WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS accounts(
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    handle TEXT NOT NULL,
    name TEXT,
    median_views REAL,
    sample_count INTEGER NOT NULL DEFAULT 0,
    computed_at INTEGER,
    niche TEXT,
    seed INTEGER NOT NULL DEFAULT 0,
    uploads_playlist TEXT,
    last_error TEXT
  );

  CREATE TABLE IF NOT EXISTS collections(
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  INSERT OR IGNORE INTO collections(id, name, created_at) VALUES('default', 'Swipe file', 0);

  CREATE TABLE IF NOT EXISTS saved(
    item_id TEXT PRIMARY KEY,
    collection_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    job TEXT,
    format TEXT,
    hook TEXT,
    why TEXT,
    note TEXT,
    saved_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS saved_collection ON saved(collection_id);

  CREATE TABLE IF NOT EXISTS sources(
    platform TEXT PRIMARY KEY,
    last_fetch_at INTEGER,
    last_ok_at INTEGER,
    paused_until INTEGER,
    last_error TEXT,
    items_today INTEGER NOT NULL DEFAULT 0,
    items_day TEXT,
    sweep_last_at INTEGER
  );
  INSERT OR IGNORE INTO sources(platform) VALUES('youtube'),('tiktok'),('instagram'),('facebook'),('x');

  CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);

  CREATE TABLE IF NOT EXISTS analysis(
    item_id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  `
]
