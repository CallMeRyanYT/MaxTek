'use strict';

const { sendJson } = require('./router');
const { benchmarkTargets } = require('../telemetry/network');
const { convertSensitivity, convertToAllGames } = require('../gaming/sensitivity');
const { loadCrosshairPresets, saveCrosshairPreset } = require('../gaming/crosshair');
const { evaluateGridshotRun, evaluateReactionRun, evaluateInputRun } = require('../gaming/aimlab');
const { runGamingAudit } = require('../gaming/optimizer');
const { loadVaultManifest, snapshotConfigFile, restoreConfigFile } = require('../gaming/config-vault');
const { logMatch, deleteMatch, loadMatches } = require('../gaming/matches');
const { loadAimBests, recordAimResult, loadSavedSensitivity, saveSensitivityProfile } = require('../gaming/benchmarks');

const APP_VERSION = '2.0.0';

function registerApiRoutes(router, ctx) {
  const { config, games, sampler, pluginRegistry, eventBus } = ctx;

  function emitCoreEvent(type, data) {
    if (eventBus) {
      eventBus.emit('core', { type, data, timestamp: new Date().toISOString() });
    }
  }

  router.get('/api/health', ({ res }) => {
    sendJson(res, 200, {
      ok: true,
      service: 'maxtek',
      version: APP_VERSION,
      uptimeSec: Math.floor(process.uptime()),
      pluginsLoaded: pluginRegistry ? pluginRegistry.plugins.length : 0
    });
  });

  router.get('/api/plugins', ({ res }) => {
    sendJson(res, 200, {
      plugins: pluginRegistry ? pluginRegistry.plugins : []
    });
  });

  router.get('/api/games', ({ res }) => {
    sendJson(res, 200, { games });
  });

  router.get('/api/telemetry/live', async ({ res }) => {
    const latest = sampler.latest || (await sampler.sampleOnce());
    sendJson(res, 200, {
      latest,
      history: sampler.getHistory()
    });
  });

  router.get('/api/telemetry/stream', ({ req, res }) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });

    const pushEvent = (event, data) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    if (sampler.latest) {
      pushEvent('telemetry', sampler.latest);
    }

    const onSample = (sample) => pushEvent('telemetry', sample);
    sampler.on('sample', onSample);

    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15000);
    heartbeat.unref();

    req.on('close', () => {
      clearInterval(heartbeat);
      sampler.off('sample', onSample);
    });
  });

  router.get('/api/matches', ({ query, res }) => {
    const game = query.get('game') || 'all';
    const limit = Number(query.get('limit')) || 100;
    sendJson(res, 200, loadMatches(config.dataDir, { game, limit }));
  });

  router.post('/api/matches', ({ body, res }) => {
    const { entry } = logMatch(config.dataDir, body);
    emitCoreEvent('match_logged', entry);
    const data = loadMatches(config.dataDir, { game: body.filterGame || 'all', limit: 100 });
    sendJson(res, 200, { entry, ...data });
  });

  router.post('/api/matches/delete', ({ body, res }) => {
    const { removed } = deleteMatch(config.dataDir, String(body.id || ''));
    const data = loadMatches(config.dataDir, { game: body.filterGame || 'all', limit: 100 });
    sendJson(res, 200, { removed, ...data });
  });

  router.delete('/api/matches', ({ query, body, res }) => {
    const id = query.get('id') || (body && body.id) || '';
    const { removed } = deleteMatch(config.dataDir, String(id));
    const data = loadMatches(config.dataDir, { game: query.get('game') || 'all', limit: 100 });
    sendJson(res, 200, { removed, ...data });
  });

  router.post('/api/audit', async ({ body, res }) => {
    const latest = sampler.latest || (await sampler.sampleOnce());
    const netBench = body.includeNetwork !== false
      ? await benchmarkTargets((config.network && config.network.targets) || [], { count: 2, timeoutMs: 1200 })
      : null;
    const audit = await runGamingAudit({
      systemSnapshot: latest.system,
      activitySnapshot: latest.activity,
      networkBenchmark: netBench
    });
    emitCoreEvent('gaming_audit', audit);
    sendJson(res, 200, { audit });
  });

  router.get('/api/aim/bests', ({ res }) => {
    sendJson(res, 200, { bests: loadAimBests(config.dataDir) });
  });

  router.post('/api/aim/gridshot', ({ body, res }) => {
    const result = evaluateGridshotRun(body);
    const { bests, isPersonalBest } = recordAimResult(config.dataDir, 'gridshot', result);
    emitCoreEvent('aim_gridshot', result);
    sendJson(res, 200, { result, bests, isPersonalBest });
  });

  router.post('/api/aim/reaction', ({ body, res }) => {
    const result = evaluateReactionRun(body.trials);
    const { bests, isPersonalBest } = recordAimResult(config.dataDir, 'reaction', result);
    emitCoreEvent('aim_reaction', result);
    sendJson(res, 200, { result, bests, isPersonalBest });
  });

  router.post('/api/aim/input', ({ body, res }) => {
    const result = evaluateInputRun(body);
    const { bests, isPersonalBest } = recordAimResult(config.dataDir, 'input', result);
    emitCoreEvent('aim_input', result);
    sendJson(res, 200, { result, bests, isPersonalBest });
  });

  router.get('/api/sens/saved', ({ res }) => {
    sendJson(res, 200, { profile: loadSavedSensitivity(config.dataDir) });
  });

  router.post('/api/sens/convert', ({ body, res }) => {
    const { fromGameId, toGameId, sensitivity, dpi, targetDpi, saveProfile } = body;
    const data = toGameId
      ? convertSensitivity(games, { fromGameId, toGameId, sensitivity, dpi, targetDpi })
      : convertToAllGames(games, { fromGameId, sensitivity, dpi, targetDpi });

    let saved = null;
    if (saveProfile) {
      saved = saveSensitivityProfile(config.dataDir, data.source);
      emitCoreEvent('sensitivity_profile', data.source);
    }
    sendJson(res, 200, { ...data, saved });
  });

  router.get('/api/crosshairs', ({ res }) => {
    sendJson(res, 200, { presets: loadCrosshairPresets(config.dataDir) });
  });

  router.post('/api/crosshairs', ({ body, res }) => {
    const { preset } = saveCrosshairPreset(config.dataDir, body);
    emitCoreEvent('crosshair_preset', preset);
    sendJson(res, 200, { preset });
  });

  router.post('/api/network/benchmark', async ({ body, res }) => {
    const baseTargets = (config.network && config.network.targets) || [];
    const customTargets = Array.isArray(body.customTargets)
      ? body.customTargets
          .filter((t) => t && typeof t.host === 'string' && /^[a-zA-Z0-9.-]+$/.test(t.host.trim()))
          .map((t) => ({
            id: `custom-${t.host.trim()}`,
            name: String(t.name || t.host).slice(0, 48),
            host: t.host.trim(),
            port: Math.max(1, Math.min(65535, Number(t.port) || 443)),
            region: 'Custom'
          }))
      : [];
    const targets = customTargets.length > 0 ? [...baseTargets, ...customTargets] : baseTargets;
    const benchmark = await benchmarkTargets(targets, {
      count: Math.max(1, Math.min(8, Number(body.count) || 4)),
      timeoutMs: (config.network && config.network.timeoutMs) || 1500
    });
    emitCoreEvent('network_benchmark', benchmark);
    sendJson(res, 200, { benchmark });
  });

  router.get('/api/vault', ({ res }) => {
    sendJson(res, 200, loadVaultManifest(config.vaultDir));
  });

  router.post('/api/vault/snapshot', ({ body, res }) => {
    const snap = snapshotConfigFile({
      vaultDir: config.vaultDir,
      gameId: body.gameId,
      sourcePath: body.sourcePath,
      label: body.label
    });
    if (snap.changed) {
      emitCoreEvent('config_snapshot', snap.entry);
    }
    sendJson(res, 200, { changed: snap.changed, entry: snap.entry });
  });

  router.post('/api/vault/restore', ({ body, res }) => {
    const restored = restoreConfigFile({
      vaultDir: config.vaultDir,
      entryId: body.entryId,
      targetPath: body.targetPath
    });
    sendJson(res, 200, restored);
  });

  router.get('/api/updates/status', ({ res }) => {
    sendJson(res, 200, {
      supported: false,
      currentVersion: APP_VERSION,
      autoUpdate: false,
      state: 'idle',
      message: `Running MaxTek v${APP_VERSION} (local Node server).`
    });
  });

  router.post('/api/updates/check', ({ res }) => {
    sendJson(res, 200, {
      supported: false,
      currentVersion: APP_VERSION,
      autoUpdate: false,
      state: 'up_to_date',
      message: `Running MaxTek v${APP_VERSION} (local build).`
    });
  });
}

module.exports = { registerApiRoutes, APP_VERSION };
