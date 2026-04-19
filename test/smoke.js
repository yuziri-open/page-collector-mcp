/**
 * test/smoke.js — smoke tests for page-collector-mcp
 *
 * Purpose : Verify import + all three tool logic functions against real data.
 *           Uses only node:assert and node:child_process — no test framework.
 * Created : 2026-04-14
 * Author  : Dev-Forge (Iori.corp)
 *
 * Usage:
 *   node test/smoke.js
 *
 * Exit codes:
 *   0  all tests passed
 *   1  one or more tests failed
 */

import assert         from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join, dirname }      from 'node:path';
import { fileURLToPath }      from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT  = join(__dirname, '..');
const TEST_DB   = join(PKG_ROOT, 'data', 'pages.test.db');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err.message}`);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err.message}`);
    failed++;
  }
}

// ---------------------------------------------------------------------------
// Setup: run import into test DB
// ---------------------------------------------------------------------------

console.log('\n=== page-collector-mcp smoke tests ===\n');

// Clean previous test DB if exists
if (existsSync(TEST_DB)) rmSync(TEST_DB);

console.log('1. Import ---');

let importOutput = '';
test('import exits with code 0', () => {
  importOutput = execFileSync(
    process.execPath,
    [join(PKG_ROOT, 'src', 'import.js'), '--db', TEST_DB],
    { encoding: 'utf8', env: { ...process.env } }
  ).trim();
  console.log(`     output: ${importOutput}`);
});

test('import inserted 357 pages', () => {
  assert.ok(importOutput.includes('imported=357'), `Got: ${importOutput}`);
});

test('import skipped 0 rows', () => {
  assert.ok(importOutput.includes('skipped=0'), `Got: ${importOutput}`);
});

test('import reports dates=[2026-03-22]', () => {
  assert.ok(importOutput.includes('dates=[2026-03-22]'), `Got: ${importOutput}`);
});

// Idempotency check
let importOutput2 = '';
test('second run is idempotent (0 inserted)', () => {
  importOutput2 = execFileSync(
    process.execPath,
    [join(PKG_ROOT, 'src', 'import.js'), '--db', TEST_DB],
    { encoding: 'utf8', env: { ...process.env } }
  ).trim();
  assert.ok(importOutput2.includes('imported=0'), `Got: ${importOutput2}`);
  assert.ok(importOutput2.includes('skipped=357'), `Got: ${importOutput2}`);
});

// ---------------------------------------------------------------------------
// Verify DB row counts directly
// ---------------------------------------------------------------------------

console.log('\n2. DB row counts ---');

const { DatabaseSync } = await import('node:sqlite');
const db = new DatabaseSync(TEST_DB);

test('pages table has 357 rows', () => {
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM pages').get();
  assert.equal(c, 357, `Got ${c}`);
});

test('headings table has 429 rows', () => {
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM headings').get();
  assert.equal(c, 429, `Got ${c}`);
});

test('chat_messages table has 7167 rows', () => {
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM chat_messages').get();
  assert.equal(c, 7167, `Got ${c}`);
});

test('import_runs has 2 rows after two runs', () => {
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM import_runs').get();
  assert.equal(c, 2, `Got ${c}`);
});

db.close();

// ---------------------------------------------------------------------------
// Tool logic tests (direct ESM import, no MCP transport)
// ---------------------------------------------------------------------------

console.log('\n3. Tool: search_pages ---');

// Override DB path for tool tests
process.env.PAGE_COLLECTOR_DB = TEST_DB;

const { searchPages, filterByDomain, statsByDate, closeDb } = await import('../src/server.js');

test('search_pages returns array', () => {
  const results = searchPages({ query: 'google' });
  assert.ok(Array.isArray(results), 'Expected array');
});

test('search_pages result has expected shape', () => {
  const results = searchPages({ query: 'google', limit: 5 });
  if (results.length > 0) {
    const r = results[0];
    assert.ok('id'         in r, 'missing id');
    assert.ok('url'        in r, 'missing url');
    assert.ok('title'      in r, 'missing title');
    assert.ok('domain'     in r, 'missing domain');
    assert.ok('date'       in r, 'missing date');
    assert.ok('timestamp'  in r, 'missing timestamp');
    assert.ok('word_count' in r, 'missing word_count');
    assert.ok('matched_in' in r, 'missing matched_in');
    assert.ok(Array.isArray(r.matched_in), 'matched_in should be array');
  }
});

test('search_pages respects limit', () => {
  const results = searchPages({ query: 'a', limit: 3 });
  assert.ok(results.length <= 3, `Expected <=3, got ${results.length}`);
});

test('search_pages empty query throws', () => {
  assert.throws(() => searchPages({ query: '' }), /query is required/);
});

test('search_pages no-match returns empty array', () => {
  const results = searchPages({ query: 'ZZZNONEXISTENT_QUERY_XYZ_123' });
  assert.deepEqual(results, []);
});

console.log('\n4. Tool: filter_by_domain ---');

test('filter_by_domain returns array', () => {
  const results = filterByDomain({ domain: 'google.com' });
  assert.ok(Array.isArray(results), 'Expected array');
});

test('filter_by_domain result has expected shape', () => {
  const results = filterByDomain({ domain: 'google.com', limit: 5 });
  if (results.length > 0) {
    const r = results[0];
    assert.ok('id'         in r, 'missing id');
    assert.ok('url'        in r, 'missing url');
    assert.ok('domain'     in r, 'missing domain');
    assert.ok('timestamp'  in r, 'missing timestamp');
  }
});

test('filter_by_domain respects limit', () => {
  const results = filterByDomain({ domain: 'google.com', limit: 2 });
  assert.ok(results.length <= 2, `Expected <=2, got ${results.length}`);
});

test('filter_by_domain missing domain throws', () => {
  assert.throws(() => filterByDomain({ domain: '' }), /domain is required/);
});

test('filter_by_domain unknown domain returns empty array', () => {
  const results = filterByDomain({ domain: 'nonexistent-domain-xyz-999.example' });
  assert.deepEqual(results, []);
});

console.log('\n5. Tool: stats_by_date ---');

test('stats_by_date returns array', () => {
  const results = statsByDate({});
  assert.ok(Array.isArray(results), 'Expected array');
  assert.ok(results.length >= 1, 'Expected at least one date row');
});

test('stats_by_date row has expected shape', () => {
  const results = statsByDate({});
  const r = results[0];
  assert.ok('date'            in r, 'missing date');
  assert.ok('page_count'      in r, 'missing page_count');
  assert.ok('total_words'     in r, 'missing total_words');
  assert.ok('total_chat_msgs' in r, 'missing total_chat_msgs');
});

test('stats_by_date 2026-03-22 has 357 pages', () => {
  const results = statsByDate({ from: '2026-03-22', to: '2026-03-22' });
  assert.equal(results.length, 1, 'Expected exactly one row');
  assert.equal(results[0].page_count, 357, `Got ${results[0].page_count}`);
});

test('stats_by_date from>to returns empty', () => {
  const results = statsByDate({ from: '2030-01-01', to: '2030-01-01' });
  assert.deepEqual(results, []);
});

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

console.log('\n6. Cleanup ---');
test('remove test DB', () => {
  closeDb(); // release file handle before deletion
  if (existsSync(TEST_DB)) rmSync(TEST_DB);
  assert.ok(!existsSync(TEST_DB), 'Test DB should be deleted');
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
