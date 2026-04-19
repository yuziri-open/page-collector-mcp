#!/usr/bin/env node
/**
 * import.js — CLI: import page-collector-data.json into SQLite
 *
 * Purpose : One-shot idempotent importer.  Re-running is safe; duplicates are
 *           skipped via UNIQUE(url, timestamp).
 * Created : 2026-04-14
 * Author  : Dev-Forge (Iori.corp)
 *
 * Usage:
 *   node src/import.js [--source <json-path>] [--db <sqlite-path>]
 *
 * Defaults:
 *   --source  <package-root>/page-collector-data.json
 *   --db      <package-root>/data/pages.db
 *
 * Exit codes:
 *   0  success
 *   1  error (details on stderr)
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { openDb, prepareStatements } from './db.js';

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT  = join(__dirname, '..');

const DEFAULT_SOURCE = join(PKG_ROOT, 'page-collector-data.json');
const DEFAULT_DB     = join(PKG_ROOT, 'data', 'pages.db');

// ---------------------------------------------------------------------------
// Argument parsing (minimal, no external deps)
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { source: DEFAULT_SOURCE, db: DEFAULT_DB };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source' && argv[i + 1]) args.source = argv[++i];
    if (argv[i] === '--db'     && argv[i + 1]) args.db     = argv[++i];
  }
  return args;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Extract YYYY-MM-DD from an ISO timestamp string. */
function dateOf(ts) {
  return ts ? ts.slice(0, 10) : '';
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));

  // --- Load JSON -----------------------------------------------------------
  let raw;
  try {
    raw = readFileSync(args.source, 'utf8');
  } catch (err) {
    process.stderr.write(`[import] ERROR: Cannot read source file: ${args.source}\n${err.message}\n`);
    process.exit(1);
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    process.stderr.write(`[import] ERROR: Invalid JSON in source file\n${err.message}\n`);
    process.exit(1);
  }

  // --- Open DB -------------------------------------------------------------
  let db;
  try {
    db = openDb(args.db);
  } catch (err) {
    process.stderr.write(`[import] ERROR: Cannot open database: ${args.db}\n${err.message}\n`);
    process.exit(1);
  }

  const stmts = prepareStatements(db);
  const importedAt = new Date().toISOString();

  let totalInserted = 0;
  let totalSkipped  = 0;
  const datesSeen   = [];

  // --- Process each date key -----------------------------------------------
  // Wrap the entire multi-date import in one transaction for speed.
  db.exec('BEGIN');
  try {
    for (const [dateKey, dayData] of Object.entries(data)) {
      datesSeen.push(dateKey);

      const pages = dayData.pages;
      if (!Array.isArray(pages)) {
        process.stderr.write(`[import] WARN: No pages array for date ${dateKey}, skipping.\n`);
        continue;
      }

      for (const page of pages) {
        const url = page.url ?? '';
        const ts  = page.timestamp ?? '';

        if (!url || !ts) {
          // Cannot form UNIQUE key — skip silently
          totalSkipped++;
          continue;
        }

        // Try insert
        stmts.insertPage.run(
          url,
          page.title        ?? null,
          page.domain       ?? null,
          ts,
          dateOf(ts),
          page.headingCount     ?? null,
          page.wordCount        ?? null,
          page.description  ?? null,
          page.chatMessageCount ?? null,
          importedAt
        );

        // Check if row was actually inserted (vs. ignored due to UNIQUE)
        const existing = stmts.selectPageByUrlTs.get(url, ts);
        if (!existing) {
          // Should not happen, but guard defensively
          totalSkipped++;
          continue;
        }

        // node:sqlite INSERT OR IGNORE: if row already existed the lastInsertRowid
        // still equals the *existing* row id — we cannot distinguish insert vs skip
        // by rowid alone.  Instead we keep a fast counter by checking whether the
        // row was pre-existing before we started this run.
        // Strategy: if imported_at equals our importedAt it's new; otherwise skip.
        const check = db.prepare(
          'SELECT id FROM pages WHERE url = ? AND timestamp = ? AND imported_at = ?'
        ).get(url, ts, importedAt);

        if (!check) {
          // Row existed before this run
          totalSkipped++;
          continue;
        }

        const pageId = check.id;
        totalInserted++;

        // Insert headings
        const headings = page.headings;
        if (Array.isArray(headings)) {
          headings.forEach((h, pos) => {
            stmts.insertHeading.run(pageId, pos, h.level ?? null, h.text ?? null);
          });
        }

        // Insert chat messages
        const msgs = page.chatMessages;
        if (Array.isArray(msgs)) {
          for (const m of msgs) {
            stmts.insertChatMessage.run(
              pageId,
              m.index     ?? null,
              m.text      ?? null,
              m.timestamp ?? null
            );
          }
        }
      }
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    process.stderr.write(`[import] ERROR: Transaction failed\n${err.message}\n${err.stack}\n`);
    process.exit(1);
  }

  // --- Log import run ------------------------------------------------------
  stmts.insertImportRun.run(
    args.source,
    JSON.stringify(datesSeen),
    totalInserted,
    totalSkipped,
    importedAt
  );

  // --- Summary -------------------------------------------------------------
  const totalPages = stmts.countPages.get();
  process.stdout.write(
    `imported=${totalInserted} skipped=${totalSkipped} dates=[${datesSeen.join(',')}] total_in_db=${totalPages.c}\n`
  );
}

main().catch((err) => {
  process.stderr.write(`[import] FATAL: ${err.message}\n${err.stack}\n`);
  process.exit(1);
});
