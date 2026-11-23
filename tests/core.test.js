'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { deepMerge, loadConfig, loadGamesRegistry } = require('../src/core/config');
const { formatBytes, formatDuration, formatMs, formatPercent, sparkline, roundTo } = require('../src/core/format');
const { writeJsonAtomic, readJson, appendJsonLine, readJsonLines } = require('../src/core/storage');

test('deepMerge combines nested objects without mutating base', () => {
  const base = { a: 1, nested: { x: 10, y: 20 } };
  const merged = deepMerge(base, { nested: { y: 99, z: 30 } });
  assert.deepEqual(merged, { a: 1, nested: { x: 10, y: 99, z: 30 } });
  assert.equal(base.nested.y, 20);
});

test('loadConfig and loadGamesRegistry load repository defaults cleanly', () => {
  const cfg = loadConfig();
  const games = loadGamesRegistry();
  assert.equal(cfg.server.port, 7777);
  assert.ok(games.length >= 20);
  assert.ok(games.some((g) => g.id === 'valorant'));
});

test('format utilities format bytes, durations, latencies, and sparklines', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1024 * 1024), '1.0 MB');
  assert.equal(formatDuration(3665), '1h 1m 5s');
  assert.equal(formatMs(14.26), '14.3 ms');
  assert.equal(formatPercent(0.845, true), '84.5%');
  assert.equal(sparkline([0, 50, 100]).length, 3);
  assert.equal(roundTo(3.14159, 2), 3.14);
});

test('storage helpers atomically write JSON and append/read JSONL', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxtek-core-'));
  try {
    const jsonFile = path.join(dir, 'sample.json');
    writeJsonAtomic(jsonFile, { ok: true, count: 42 });
    assert.deepEqual(readJson(jsonFile), { ok: true, count: 42 });

    const logFile = path.join(dir, 'events.jsonl');
    appendJsonLine(logFile, { id: 1 });
    appendJsonLine(logFile, { id: 2 });
    appendJsonLine(logFile, { id: 3 });
    assert.deepEqual(readJsonLines(logFile, 2), [{ id: 2 }, { id: 3 }]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
