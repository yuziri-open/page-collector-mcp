# page-collector-mcp

An MCP server that stores browsing history in SQLite and exposes targeted query tools, so Claude only fetches the slice of data it needs instead of loading an entire JSON dump into context.

---

## Features

- **Zero native dependencies** — uses Node.js built-in `node:sqlite` (no compilation step)
- **Three focused MCP tools**: keyword search, domain filter, and daily statistics
- **Idempotent import** — re-running the importer on the same data is always safe; duplicates are skipped
- **Subdomain-aware filtering** — `google.com` automatically includes `mail.google.com`, `docs.google.com`, etc.
- **Configurable paths** — DB location and source JSON path are both overridable via CLI flags or environment variable

---

## Requirements

- **Node.js >= 23** — the server uses the built-in `node:sqlite` module introduced in Node 23 (behind `--experimental-sqlite`, enabled automatically when you use `node:sqlite`). No native addon build is required.
- npm (for installing the single dependency)

---

## Installation

```bash
git clone https://github.com/yuziri-open/page-collector-mcp.git
cd page-collector-mcp
npm install
```

---

## Configuration

### Claude Code (`settings.json`)

Add the following entry under `mcpServers` in your Claude Code settings (`~/.claude/settings.json` or the project-level `.claude/settings.json`):

```json
{
  "mcpServers": {
    "page-collector": {
      "command": "node",
      "args": [
        "/absolute/path/to/page-collector-mcp/src/server.js"
      ],
      "env": {
        "PAGE_COLLECTOR_DB": "/absolute/path/to/page-collector-mcp/data/pages.db"
      }
    }
  }
}
```

Replace `/absolute/path/to/page-collector-mcp` with the actual directory where you cloned the repo.

After saving, restart Claude Code. The three tools listed below will appear in the MCP tool list.

### Environment variables

| Variable            | Default                            | Description                     |
|---------------------|------------------------------------|---------------------------------|
| `PAGE_COLLECTOR_DB` | `<package-root>/data/pages.db`     | Override the SQLite database path |

---

## Data import

Before using the MCP server you need to import your browsing history JSON into SQLite.

### JSON format

The importer expects a JSON file keyed by date, where each date contains a `pages` array:

```json
{
  "2026-03-22": {
    "pages": [
      {
        "url": "https://example.com/page",
        "title": "Example Page",
        "domain": "example.com",
        "timestamp": "2026-03-22T10:30:00.000Z",
        "description": "Page summary",
        "wordCount": 512,
        "headingCount": 8,
        "chatMessageCount": 0,
        "headings": [{ "level": "h1", "text": "Main heading" }],
        "chatMessages": []
      }
    ]
  }
}
```

### Running the import

```bash
# Use default source path (<package-root>/page-collector-data.json)
node src/import.js

# Override source and/or database path
node src/import.js --source /path/to/your-data.json --db /path/to/custom.db
```

The import is **idempotent** — running it again on the same data skips duplicates and records a new entry in `import_runs`.

---

## Available tools

### `search_pages`

Full-text keyword search across page title, description, headings, and chat messages.

| Parameter | Type   | Required | Default | Description |
|-----------|--------|----------|---------|-------------|
| `query`   | string | yes      | —       | Substring to search (case-insensitive) |
| `limit`   | number | no       | 20      | Max results (hard cap: 100) |

Returns (newest-first):

```json
[
  {
    "id": 42,
    "url": "https://example.com/page",
    "title": "Example Page",
    "domain": "example.com",
    "date": "2026-03-22",
    "timestamp": "2026-03-22T10:30:00.000Z",
    "word_count": 512,
    "matched_in": ["title/description", "headings"]
  }
]
```

---

### `filter_by_domain`

List pages visited on a specific domain. Automatically includes all subdomains.

| Parameter | Type   | Required | Default | Description |
|-----------|--------|----------|---------|-------------|
| `domain`  | string | yes      | —       | Base domain (e.g. `github.com`) |
| `limit`   | number | no       | 50      | Max results (hard cap: 200) |

Returns (newest-first):

```json
[
  {
    "id": 7,
    "url": "https://github.com/owner/repo",
    "title": "owner/repo",
    "domain": "github.com",
    "date": "2026-03-22",
    "timestamp": "2026-03-22T09:00:00.000Z",
    "word_count": 320
  }
]
```

---

### `stats_by_date`

Aggregate page-visit statistics grouped by calendar day.

| Parameter | Type   | Required | Default   | Description |
|-----------|--------|----------|-----------|-------------|
| `from`    | string | no       | all dates | Start date inclusive (`YYYY-MM-DD`) |
| `to`      | string | no       | all dates | End date inclusive (`YYYY-MM-DD`) |

Returns:

```json
[
  {
    "date": "2026-03-22",
    "page_count": 357,
    "total_words": 183420,
    "total_chat_msgs": 7167
  }
]
```

---

## Usage examples

```
# Find pages about a topic
search_pages query="model context protocol"

# See everything visited on GitHub
filter_by_domain domain="github.com" limit=100

# Get daily visit totals for a week
stats_by_date from="2026-03-20" to="2026-03-26"
```

---

## Database schema

```
pages          — one row per visited page (UNIQUE url + timestamp)
headings       — h1-h6 headings, normalised out of pages
chat_messages  — chat message text per page
import_runs    — audit log of each import execution
```

Full DDL: `src/schema.sql`

---

## Running tests

```bash
node test/smoke.js
```

Expected output: `24 passed, 0 failed`

The smoke tests run the importer against the default source file, verify row counts, and exercise all three tool functions.

---

## License

MIT — Copyright 2026 yuziri-open contributors
