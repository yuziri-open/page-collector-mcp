-- page-collector-mcp schema
-- Purpose: Normalised storage for browsing history exported by page-collector-data.json
-- Created: 2026-04-14
-- Author: Dev-Forge (Iori.corp)

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS pages (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  url                TEXT    NOT NULL,
  title              TEXT,
  domain             TEXT,
  timestamp          TEXT    NOT NULL,   -- ISO 8601
  date               TEXT    NOT NULL,   -- YYYY-MM-DD (derived)
  heading_count      INTEGER,
  word_count         INTEGER,
  description        TEXT,
  chat_message_count INTEGER,
  imported_at        TEXT    NOT NULL,
  UNIQUE(url, timestamp)
);

CREATE INDEX IF NOT EXISTS idx_pages_domain    ON pages(domain);
CREATE INDEX IF NOT EXISTS idx_pages_date      ON pages(date);
CREATE INDEX IF NOT EXISTS idx_pages_timestamp ON pages(timestamp);

CREATE TABLE IF NOT EXISTS headings (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id  INTEGER NOT NULL,
  position INTEGER NOT NULL,   -- order in source array
  level    TEXT,               -- h1..h6
  text     TEXT,
  FOREIGN KEY(page_id) REFERENCES pages(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_headings_page ON headings(page_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id   INTEGER NOT NULL,
  msg_index INTEGER,           -- 'index' value from JSON
  text      TEXT,
  timestamp TEXT,
  FOREIGN KEY(page_id) REFERENCES pages(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_chat_page ON chat_messages(page_id);

CREATE TABLE IF NOT EXISTS import_runs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  source_path     TEXT    NOT NULL,
  dates_seen      TEXT,            -- JSON array string
  pages_inserted  INTEGER,
  pages_skipped   INTEGER,
  ran_at          TEXT    NOT NULL
);
