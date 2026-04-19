/**
 * db.js — thin wrapper around node:sqlite
 *
 * Purpose : open (or create) the SQLite database and initialise schema.
 * Created : 2026-04-14
 * Author  : Dev-Forge (Iori.corp)
 *
 * Note: uses Node.js built-in `node:sqlite` (available Node ≥ 23, experimental).
 *       No native addon build required — zero extra dependencies.
 *
 * Usage:
 *   import { openDb } from './db.js';
 *   const db = openDb('/absolute/path/to/pages.db');
 */

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = join(__dirname, 'schema.sql');

/**
 * Open (or create) the database at `dbPath`, execute the schema DDL, and
 * return the DatabaseSync instance.
 *
 * @param {string} dbPath  Absolute path to the SQLite file (use ':memory:' for tests)
 * @returns {DatabaseSync}
 */
export function openDb(dbPath) {
  const db = new DatabaseSync(dbPath);

  // Apply schema (all statements are IF NOT EXISTS — idempotent)
  const schema = readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schema);

  return db;
}

/**
 * Prepare a set of commonly-used statements and return them.
 * Call once after openDb(); reuse the returned object for performance.
 *
 * @param {DatabaseSync} db
 */
export function prepareStatements(db) {
  return {
    // pages
    insertPage: db.prepare(`
      INSERT OR IGNORE INTO pages
        (url, title, domain, timestamp, date, heading_count, word_count,
         description, chat_message_count, imported_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)
    `),
    selectPageByUrlTs: db.prepare(
      'SELECT id FROM pages WHERE url = ? AND timestamp = ?'
    ),
    countPages: db.prepare('SELECT COUNT(*) AS c FROM pages'),

    // headings
    insertHeading: db.prepare(`
      INSERT INTO headings (page_id, position, level, text)
      VALUES (?,?,?,?)
    `),

    // chat_messages
    insertChatMessage: db.prepare(`
      INSERT INTO chat_messages (page_id, msg_index, text, timestamp)
      VALUES (?,?,?,?)
    `),

    // import_runs
    insertImportRun: db.prepare(`
      INSERT INTO import_runs
        (source_path, dates_seen, pages_inserted, pages_skipped, ran_at)
      VALUES (?,?,?,?,?)
    `),
  };
}
