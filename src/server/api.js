'use strict';

const { execFileSync, execFile } = require('node:child_process');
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

function parseReleaseRepoFromRemote(rootDir) {
  if (!rootDir) return '';
  try {
    const out = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: rootDir,
      timeout: 2500,
      windowsHide: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    const match = out.match(/github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?$/i);
    return match ? match[1] : '';
  } catch {
    return '';
  }
}

function resolveReleaseRepo(config) {
  const envRepo = String(process.env.MAXTEK_UPDATE_REPO || '').trim();
  if (envRepo && envRepo.includes('/')) return envRepo;
  const cfgRepo = String((config && config.updates && config.updates.releaseRepo) || '').trim();
  if (cfgRepo && cfgRepo.includes('/')) return cfgRepo;
  return parseReleaseRepoFromRemote(config && config.rootDir);
}

function isNewerSemver(currentStr, latestStr) {
  const parse = (v) =>
    String(v || '')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10));
  const c = parse(currentStr);
  const l = parse(latestStr);
  if (c.some(Number.isNaN) || l.some(Number.isNaN)) {
    return String(currentStr || '').replace(/^v/i, '') !== String(latestStr || '').replace(/^v/i, '');
  }
  const len = Math.max(c.length, l.length, 3);
  for (let i = 0; i < len; i += 1) {
    const cv = c[i] || 0;
    const lv = l[i] || 0;
    if (lv > cv) return true;
    if (lv < cv) return false;
  }
  return false;
}

function tryReadGhAuthToken() {
  const envTok = String(process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  if (envTok) return Promise.resolve(envTok);
  return new Promise((resolve) => {
    execFile('gh', ['auth', 'token'], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const tok = String(stdout || '').trim();
      resolve(tok || null);
    });
  });
}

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

  const detectedReleaseRepo = resolveReleaseRepo(config);
  const updateState = {
    supported: true,
    canAutoInstall: false,
    currentVersion: APP_VERSION,
    latestVersion: null,
    latestTag: null,
    releaseUrl: null,
    releaseNotes: null,
    releaseRepo: detectedReleaseRepo,
    updateAvailable: false,
    autoUpdate: false,
    state: 'idle',
    progressPct: 0,
    message: detectedReleaseRepo
      ? `Running MaxTek v${APP_VERSION}.`
      : `Running MaxTek v${APP_VERSION} (local build).`,
    checkedAt: null
  };

  async function checkGithubReleases() {
    const repo = resolveReleaseRepo(config);
    updateState.releaseRepo = repo;
    if (!repo || !repo.includes('/')) {
      updateState.updateAvailable = false;
      updateState.state = 'up_to_date';
      updateState.message = `Running local MaxTek v${APP_VERSION}.`;
      updateState.checkedAt = new Date().toISOString();
      return updateState;
    }

    const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': `MaxTek/${APP_VERSION}`
    };

    try {
      let resp = await fetch(apiUrl, { headers });
      if (resp.status === 404 || resp.status === 403) {
        const token = await tryReadGhAuthToken();
        if (token) {
          resp = await fetch(apiUrl, {
            headers: { ...headers, Authorization: `Bearer ${token}` }
          });
        }
      }

      if (!resp.ok) {
        updateState.state = 'error';
        updateState.message = `Could not reach GitHub Releases (HTTP ${resp.status}).`;
        updateState.checkedAt = new Date().toISOString();
        return updateState;
      }

      const data = await resp.json();
      const tag = String(data.tag_name || '').trim();
      const cleanVer = tag.replace(/^v/i, '');
      const htmlUrl = data.html_url || null;
      const body = data.body || null;

      updateState.latestTag = tag || null;
      updateState.latestVersion = cleanVer || null;
      updateState.releaseUrl = htmlUrl;
      updateState.releaseNotes = body;
      updateState.checkedAt = new Date().toISOString();

      if (cleanVer && isNewerSemver(APP_VERSION, cleanVer)) {
        updateState.updateAvailable = true;
        updateState.state = 'available';
        updateState.message = `New update ${tag} is available on GitHub!`;
      } else {
        updateState.updateAvailable = false;
        updateState.state = 'up_to_date';
        updateState.message = `You're on the latest version (v${APP_VERSION}).`;
      }
      return updateState;
    } catch (err) {
      updateState.state = 'error';
      updateState.message = `Update check failed: ${err.message}`;
      updateState.checkedAt = new Date().toISOString();
      return updateState;
    }
  }

  router.get('/api/updates/status', ({ res }) => {
    sendJson(res, 200, updateState);
  });

  router.post('/api/updates/check', async ({ res }) => {
    const st = await checkGithubReleases();
    sendJson(res, 200, st);
  });

  router.post('/api/updates/install', ({ res }) => {
    sendJson(res, 200, {
      ...updateState,
      message: updateState.releaseUrl
        ? `Open ${updateState.releaseUrl} to download ${updateState.latestTag || 'the latest release'}.`
        : 'In-app auto-install is available in the standalone MaxTek.exe desktop build.'
    });
  });
}

module.exports = { registerApiRoutes, APP_VERSION };
