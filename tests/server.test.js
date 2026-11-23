'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig, loadGamesRegistry } = require('../src/core/config');
const { createMaxTekServer } = require('../src/server/server');

test('MaxTek HTTP server boots cleanly with no plugins and serves all core local endpoints', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxtek-srv-'));
  try {
    fs.cpSync(path.resolve(__dirname, '..', 'public'), path.join(tmpDir, 'public'), { recursive: true });
    const missingPluginsDir = path.join(tmpDir, 'nonexistent-plugins');

    const baseConfig = loadConfig();
    const games = loadGamesRegistry();
    const config = {
      ...baseConfig,
      rootDir: tmpDir,
      dataDir: path.join(tmpDir, 'data'),
      vaultDir: path.join(tmpDir, 'data', 'vault'),
      pluginsDir: missingPluginsDir,
      telemetry: { ...baseConfig.telemetry, gpuProbeEnabled: false }
    };

    const app = createMaxTekServer({ config, games, silent: true });
    const { url } = await app.start(0);

    try {
      const health = await fetch(`${url}/api/health`).then((r) => r.json());
      assert.equal(health.ok, true);
      assert.equal(health.service, 'maxtek');
      assert.equal(health.pluginsLoaded, 0);

      const pluginsRes = await fetch(`${url}/api/plugins`).then((r) => r.json());
      assert.deepEqual(pluginsRes.plugins, []);

      const html = await fetch(`${url}/`).then((r) => r.text());
      assert.match(html, /Performance Hub · Aim Lab · Game Utilities/);
      assert.match(html, /Match &amp; K\/D Tracker/);
      assert.doesNotMatch(html, /My GitHub|Contribution Tracker|\+1 Contribution|\bGitHub\b/i);

      const matchRes = await fetch(`${url}/api/matches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ game: 'Valorant', result: 'WIN', kills: 22, deaths: 11, assists: 5, score: '13-8' })
      }).then((r) => r.json());
      assert.equal(matchRes.entry.kd, 2);
      assert.equal(matchRes.summary.total, 1);
      assert.equal(matchRes.summary.winRatePct, 100);

      const sensRes = await fetch(`${url}/api/sens/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fromGameId: 'valorant', toGameId: 'cs2', sensitivity: 0.4, dpi: 800, saveProfile: true })
      }).then((r) => r.json());
      assert.equal(sensRes.source.cmPer360, sensRes.target.cmPer360);
      assert.equal(sensRes.saved.gameId, 'valorant');

      const aimRes = await fetch(`${url}/api/aim/gridshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hits: 85, misses: 6, durationSec: 30, avgReactionMs: 250, maxStreak: 22 })
      }).then((r) => r.json());
      assert.equal(aimRes.isPersonalBest, true);
      assert.equal(aimRes.bests.runsLogged, 1);

      const missingRouteResp = await fetch(`${url}/api/unknown-route`);
      assert.equal(missingRouteResp.status, 404);
    } finally {
      await app.stop();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
