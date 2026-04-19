#!/usr/bin/env node
/**
 * server.js — MCP stdio server for page-collector SQLite data
 *
 * Purpose : Expose browsing history as queryable MCP tools so Claude Code can
 *           answer questions about visited pages without loading the entire
 *           1.98 MB JSON file into context.
 * Created : 2026-04-14
 * Author  : Dev-Forge (Iori.corp)
 *
 * Tools exposed:
 *   search_pages      — full-text LIKE search across title/description/headings/chat
 *   filter_by_domain  — list pages matching a domain (subdomains included)
 *   stats_by_date     — aggregate stats (page count, words, chat messages) per day
 *
 * Environment:
 *   PAGE_COLLECTOR_DB   override database path (default: <package>/data/pages.db)
 *
 * Usage (manual smoke):
 *   node src/server.js
 *   then pipe JSON-RPC requests on stdin
 *
 * Registration in Claude Code (~/.claude.json mcpServers section):
 *   "page-collector": {
 *     "command": "node",
 *     "args": ["/path/to/page-collector-mcp/src/server.js"],
 *     "env": { "PAGE_COLLECTOR_DB": "/path/to/page-collector-mcp/data/pages.db" }
 *   }
 */

import { Server }              from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { join, dirname } from 'node:path';
import { fileURLToPath }  from 'node:url';
import { openDb }         from './db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT  = join(__dirname, '..');

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

const DB_PATH = process.env.PAGE_COLLECTOR_DB
  ?? join(PKG_ROOT, 'data', 'pages.db');

let _db = null;
function getDb() {
  if (!_db) _db = openDb(DB_PATH);
  return _db;
}

/** Close the database connection (used in tests for clean teardown). */
export function closeDb() {
  if (_db) {
    _db.close();
    _db = null;
  }
}

// ---------------------------------------------------------------------------
// Tool: search_pages
// ---------------------------------------------------------------------------

/**
 * Search pages whose title, description, headings, or chat messages contain
 * the query string (case-insensitive SQLite LIKE).
 *
 * @param {object} params
 * @param {string} params.query
 * @param {number} [params.limit=20]
 * @returns {Array<{id, url, title, domain, date, timestamp, word_count, matched_in}>}
 */
export function searchPages({ query, limit = 20 }) {
  if (!query || typeof query !== 'string') throw new Error('query is required');
  const cap = Math.min(Number(limit) || 20, 100);
  const db  = getDb();
  const pat = `%${query}%`;

  // Collect matching page IDs from each source separately so we know
  // which field(s) matched.  Then merge and de-duplicate.
  const matchTitle = db.prepare(
    "SELECT id FROM pages WHERE title LIKE ? OR description LIKE ?"
  ).all(pat, pat).map(r => ({ id: r.id, fields: [] }));

  const matchHeadings = db.prepare(`
    SELECT DISTINCT page_id AS id FROM headings WHERE text LIKE ?
  `).all(pat).map(r => ({ id: r.id, fields: [] }));

  const matchChat = db.prepare(`
    SELECT DISTINCT page_id AS id FROM chat_messages WHERE text LIKE ?
  `).all(pat).map(r => ({ id: r.id, fields: [] }));

  // Build map: page_id → Set of matched fields
  const matchMap = new Map();
  for (const { id } of matchTitle)    { if (!matchMap.has(id)) matchMap.set(id, new Set()); matchMap.get(id).add('title/description'); }
  for (const { id } of matchHeadings) { if (!matchMap.has(id)) matchMap.set(id, new Set()); matchMap.get(id).add('headings'); }
  for (const { id } of matchChat)     { if (!matchMap.has(id)) matchMap.set(id, new Set()); matchMap.get(id).add('chat_messages'); }

  if (matchMap.size === 0) return [];

  // Fetch page rows for matched IDs, ordered newest first, up to cap
  const ids        = Array.from(matchMap.keys());
  const placeholders = ids.map(() => '?').join(',');
  const rows       = db.prepare(`
    SELECT id, url, title, domain, date, timestamp, word_count
    FROM pages
    WHERE id IN (${placeholders})
    ORDER BY timestamp DESC
    LIMIT ${cap}
  `).all(...ids);

  return rows.map(r => ({
    id:         r.id,
    url:        r.url,
    title:      r.title,
    domain:     r.domain,
    date:       r.date,
    timestamp:  r.timestamp,
    word_count: r.word_count,
    matched_in: Array.from(matchMap.get(r.id) ?? []),
  }));
}

// ---------------------------------------------------------------------------
// Tool: filter_by_domain
// ---------------------------------------------------------------------------

/**
 * List pages belonging to a domain or any of its subdomains.
 *
 * @param {object} params
 * @param {string} params.domain
 * @param {number} [params.limit=50]
 * @returns {Array<{id, url, title, domain, date, timestamp, word_count}>}
 */
export function filterByDomain({ domain, limit = 50 }) {
  if (!domain || typeof domain !== 'string') throw new Error('domain is required');
  const cap = Math.min(Number(limit) || 50, 200);
  const db  = getDb();

  const rows = db.prepare(`
    SELECT id, url, title, domain, date, timestamp, word_count
    FROM pages
    WHERE domain = ? OR domain LIKE ?
    ORDER BY timestamp DESC
    LIMIT ${cap}
  `).all(domain, `%.${domain}`);

  return rows.map(r => ({
    id:         r.id,
    url:        r.url,
    title:      r.title,
    domain:     r.domain,
    date:       r.date,
    timestamp:  r.timestamp,
    word_count: r.word_count,
  }));
}

// ---------------------------------------------------------------------------
// Tool: stats_by_date
// ---------------------------------------------------------------------------

/**
 * Aggregate statistics per day.
 *
 * @param {object} params
 * @param {string} [params.from]  YYYY-MM-DD (inclusive)
 * @param {string} [params.to]    YYYY-MM-DD (inclusive)
 * @returns {Array<{date, page_count, total_words, total_chat_msgs}>}
 */
export function statsByDate({ from, to } = {}) {
  const db = getDb();

  let sql, bindArgs;
  if (from && to) {
    sql = `
      SELECT date,
             COUNT(*)                  AS page_count,
             SUM(word_count)           AS total_words,
             SUM(chat_message_count)   AS total_chat_msgs
      FROM pages
      WHERE date BETWEEN ? AND ?
      GROUP BY date
      ORDER BY date
    `;
    bindArgs = [from, to];
  } else if (from) {
    sql = `
      SELECT date,
             COUNT(*)                  AS page_count,
             SUM(word_count)           AS total_words,
             SUM(chat_message_count)   AS total_chat_msgs
      FROM pages
      WHERE date >= ?
      GROUP BY date
      ORDER BY date
    `;
    bindArgs = [from];
  } else if (to) {
    sql = `
      SELECT date,
             COUNT(*)                  AS page_count,
             SUM(word_count)           AS total_words,
             SUM(chat_message_count)   AS total_chat_msgs
      FROM pages
      WHERE date <= ?
      GROUP BY date
      ORDER BY date
    `;
    bindArgs = [to];
  } else {
    sql = `
      SELECT date,
             COUNT(*)                  AS page_count,
             SUM(word_count)           AS total_words,
             SUM(chat_message_count)   AS total_chat_msgs
      FROM pages
      GROUP BY date
      ORDER BY date
    `;
    bindArgs = [];
  }

  const rows = db.prepare(sql).all(...bindArgs);
  return rows.map(r => ({
    date:            r.date,
    page_count:      r.page_count,
    total_words:     r.total_words,
    total_chat_msgs: r.total_chat_msgs,
  }));
}

// ---------------------------------------------------------------------------
// Tool definitions (MCP schema)
// ---------------------------------------------------------------------------

const TOOL_DEFINITIONS = [
  {
    name: 'search_pages',
    description:
      'Search browsing history by keyword. Searches page title, description, headings, and chat messages. Returns matching pages newest-first.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Keyword to search for (case-insensitive substring match)',
        },
        limit: {
          type: 'number',
          description: 'Max results to return (default 20, max 100)',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'filter_by_domain',
    description:
      'List visited pages for a specific domain. Includes all subdomains (e.g. "google.com" also matches "mail.google.com").',
    inputSchema: {
      type: 'object',
      properties: {
        domain: {
          type: 'string',
          description: 'Base domain to filter by (e.g. "github.com")',
        },
        limit: {
          type: 'number',
          description: 'Max results to return (default 50, max 200)',
        },
      },
      required: ['domain'],
    },
  },
  {
    name: 'stats_by_date',
    description:
      'Get aggregate page-visit statistics grouped by date. Shows page count, total words, and total chat messages per day.',
    inputSchema: {
      type: 'object',
      properties: {
        from: {
          type: 'string',
          description: 'Start date inclusive (YYYY-MM-DD). Omit for all dates.',
        },
        to: {
          type: 'string',
          description: 'End date inclusive (YYYY-MM-DD). Omit for all dates.',
        },
      },
      required: [],
    },
  },
];

// ---------------------------------------------------------------------------
// MCP server wiring
// ---------------------------------------------------------------------------

async function main() {
  const server = new Server(
    { name: 'page-collector', version: '0.1.0' },
    { capabilities: { tools: {} } }
  );

  // List tools
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOL_DEFINITIONS,
  }));

  // Call tool
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    let result;

    try {
      switch (name) {
        case 'search_pages':
          result = searchPages(args ?? {});
          break;
        case 'filter_by_domain':
          result = filterByDomain(args ?? {});
          break;
        case 'stats_by_date':
          result = statsByDate(args ?? {});
          break;
        default:
          return {
            content: [{ type: 'text', text: `Unknown tool: ${name}` }],
            isError: true,
          };
      }

      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Error: ${err.message}` }],
        isError: true,
      };
    }
  });

  // Connect stdio transport
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // server runs until stdin closes
}

main().catch((err) => {
  process.stderr.write(`[page-collector-mcp] FATAL: ${err.message}\n${err.stack}\n`);
  process.exit(1);
});
