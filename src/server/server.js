'use strict';

const http = require('node:http');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { loadConfig, loadGamesRegistry } = require('../core/config');
const { createLogger } = require('../core/logger');
const { loadPlugins } = require('../core/plugin-loader');
const { TelemetrySampler } = require('../telemetry/sampler');
const { Router } = require('./router');
const { registerApiRoutes } = require('./api');

function createMaxTekServer(options = {}) {
  const config = options.config || loadConfig(options.rootDir);
  const games = options.games || loadGamesRegistry(config.rootDir);
  const logger = createLogger('server', { silent: Boolean(options.silent) });
  const publicDir = path.join(config.rootDir, 'public');
  const pluginsDir = options.pluginsDir !== undefined ? options.pluginsDir : config.pluginsDir;

  const sampler = new TelemetrySampler(config, games);
  const eventBus = new EventEmitter();
  const router = new Router();

  const pluginRegistry = loadPlugins({
    pluginsDir,
    appDataDir: config.appDataDir,
    router,
    sampler,
    config,
    eventBus,
    logger
  });
  router.setPluginAssetResolver(pluginRegistry.resolvePluginAsset);

  registerApiRoutes(router, { config, games, sampler, pluginRegistry, eventBus, logger });

  const server = http.createServer((req, res) => {
    router.handle(req, res, publicDir).catch((err) => {
      logger.error('Unhandled request error', err.message);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Internal server error' }));
      }
    });
  });

  async function start(portOverride) {
    const host = (config.server && config.server.host) || '127.0.0.1';
    const port = portOverride !== undefined ? Number(portOverride) : (config.server && config.server.port) || 7777;
    sampler.start();
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    const addr = server.address();
    logger.ok(`MaxTek Gaming Hub online at http://${host}:${addr.port}`);
    return { host, port: addr.port, url: `http://${host}:${addr.port}` };
  }

  async function stop() {
    pluginRegistry.disposeAll();
    sampler.stop();
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return {
    config,
    games,
    sampler,
    plugins: pluginRegistry.plugins,
    server,
    start,
    stop
  };
}

module.exports = { createMaxTekServer };
