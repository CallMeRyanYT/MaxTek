'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadGamesRegistry } = require('../src/core/config');
const { convertSensitivity, convertToAllGames } = require('../src/gaming/sensitivity');
const { normalizeCrosshair, toCs2ConsoleString } = require('../src/gaming/crosshair');
const { evaluateGridshotRun, evaluateReactionRun, evaluateInputRun } = require('../src/gaming/aimlab');
const { snapshotConfigFile, restoreConfigFile, loadVaultManifest } = require('../src/gaming/config-vault');
const { logMatch, deleteMatch, loadMatches } = require('../src/gaming/matches');
const { loadAimBests, recordAimResult, loadSavedSensitivity, saveSensitivityProfile } = require('../src/gaming/benchmarks');

test('sensitivity conversion preserves exact physical cm/360 across games', () => {
  const games = loadGamesRegistry();
  const res = convertSensitivity(games, {
    fromGameId: 'valorant',
    toGameId: 'cs2',
    sensitivity: 0.35,
    dpi: 800
  });
  assert.equal(res.source.edpi, 280);
  assert.equal(res.source.cmPer360, res.target.cmPer360);
  assert.ok(Math.abs(res.target.sensitivity - 1.1136) < 0.002);

  const matrix = convertToAllGames(games, { fromGameId: 'cs2', sensitivity: 1.0, dpi: 800 });
  assert.equal(matrix.conversions.length, games.length);
});

test('crosshair preset normalization and CS2 console export work accurately', () => {
  const preset = normalizeCrosshair({
    name: 'Pro Cyan',
    color: '#00f5d4',
    length: 4,
    thickness: 2,
    gap: 2,
    centerDot: true,
    outline: true
  });
  const cmd = toCs2ConsoleString(preset);
  assert.match(cmd, /cl_crosshairsize 4/);
  assert.match(cmd, /cl_crosshairdot 1/);
  assert.match(cmd, /cl_crosshaircolor_g 245/);
});

test('Aim Lab scoring evaluates gridshot, reaction trials, and polling rate', () => {
  const gs = evaluateGridshotRun({ hits: 105, misses: 5, durationSec: 30, avgReactionMs: 240, maxStreak: 35 });
  assert.equal(gs.accuracyPct, 95.5);
  assert.equal(gs.targetsPerSec, 3.5);
  assert.equal(gs.rank, 'Radiant');

  const rt = evaluateReactionRun([175, 182, 168, 190, 180]);
  assert.equal(rt.bestMs, 168);
  assert.equal(rt.rank, 'Immortal');

  const inp = evaluateInputRun({ avgPollingHz: 1000, peakPollingHz: 1040, clickCount: 45, durationSec: 5 });
  assert.equal(inp.cps, 9);
  assert.equal(inp.pollingGrade, '1000Hz Tournament Standard');
});

test('Match & K/D Tracker stores local JSON, filters per game, and deletes matches cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxtek-matches-'));
  try {
    const r1 = logMatch(tmpDir, { game: 'Valorant', result: 'WIN', kills: 24, deaths: 12, assists: 6, score: '13-7' });
    const r2 = logMatch(tmpDir, { game: 'Valorant', result: 'LOSS', kills: 16, deaths: 8, assists: 2, score: '9-13' });
    const r3 = logMatch(tmpDir, { game: 'Counter-Strike 2', result: 'WIN', kills: 20, deaths: 10, assists: 4, score: '13-5' });

    const all = loadMatches(tmpDir);
    assert.equal(all.summary.total, 3);
    assert.equal(all.summary.wins, 2);
    assert.equal(all.summary.losses, 1);
    assert.equal(all.summary.avgKd, 2);
    assert.equal(all.games.length, 2);

    const valOnly = loadMatches(tmpDir, { game: 'Valorant' });
    assert.equal(valOnly.summary.total, 2);
    assert.equal(valOnly.summary.winRatePct, 50);
    assert.equal(valOnly.recent.length, 2);

    const del = deleteMatch(tmpDir, r2.entry.id);
    assert.equal(del.removed, true);
    assert.equal(loadMatches(tmpDir).summary.total, 2);
    assert.ok(r1.entry.id && r3.entry.id);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Aim Lab personal bests and sensitivity profiles persist locally in JSON', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxtek-bests-'));
  try {
    assert.equal(loadAimBests(tmpDir).runsLogged, 0);

    const first = recordAimResult(tmpDir, 'gridshot', { score: 52000, rank: 'Platinum', accuracyPct: 91, targetsPerSec: 2.1 });
    assert.equal(first.isPersonalBest, true);
    assert.equal(first.bests.gridshot.score, 52000);

    const lower = recordAimResult(tmpDir, 'gridshot', { score: 41000, rank: 'Gold', accuracyPct: 86, targetsPerSec: 1.8 });
    assert.equal(lower.isPersonalBest, false);
    assert.equal(lower.bests.gridshot.score, 52000);
    assert.equal(lower.bests.runsLogged, 2);

    const saved = saveSensitivityProfile(tmpDir, { gameId: 'valorant', sensitivity: 0.35, dpi: 800, cmPer360: 46.65 });
    assert.equal(saved.gameId, 'valorant');
    assert.equal(loadSavedSensitivity(tmpDir).dpi, 800);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('config vault snapshots changes by SHA-256 and restores cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxtek-vault-'));
  try {
    const srcFile = path.join(tmpDir, 'autoexec.cfg');
    const vaultDir = path.join(tmpDir, 'vault');
    fs.writeFileSync(srcFile, 'fps_max 400\ncl_interp 0\n', 'utf8');

    const first = snapshotConfigFile({ vaultDir, gameId: 'cs2', sourcePath: srcFile });
    assert.equal(first.changed, true);
    assert.equal(first.entry.revision, 1);

    const dup = snapshotConfigFile({ vaultDir, gameId: 'cs2', sourcePath: srcFile });
    assert.equal(dup.changed, false);
    assert.equal(dup.entry.revision, 1);

    fs.writeFileSync(srcFile, 'fps_max 0\n', 'utf8');
    const second = snapshotConfigFile({ vaultDir, gameId: 'cs2', sourcePath: srcFile });
    assert.equal(second.changed, true);
    assert.equal(second.entry.revision, 2);

    const restoreDest = path.join(tmpDir, 'restored.cfg');
    restoreConfigFile({ vaultDir, entryId: 'cs2/autoexec.cfg', targetPath: restoreDest });
    assert.equal(fs.readFileSync(restoreDest, 'utf8'), 'fps_max 0\n');
    assert.equal(loadVaultManifest(vaultDir).entries.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
