'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { sendJson } = require('../server/router');

const VALID_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/i;

function resolveSafePath(baseDir, relPath) {
  if (!relPath || typeof relPath !== 'string') return null;
  const cleaned = relPath.replace(/^[/\\]+/, '');
  const resolvedBase = path.resolve(baseDir);
  const fullPath = path.resolve(resolvedBase, cleaned);
  if (fullPath !== resolvedBase && !fullPath.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return fullPath;
}

function loadPlugins({ pluginsDir, appDataDir, router, sampler, config, eventBus, logger }) {
  const loaded = [];
  const disposers = [];
  const dirById = new Map();

  if (!pluginsDir || !fs.existsSync(pluginsDir)) {
    return {
      plugins: [],
      resolvePluginAsset: () => null,
      disposeAll: () => {}
    };
  }

  let entries = [];
  try {
    entries = fs.readdirSync(pluginsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return {
      plugins: [],
      resolvePluginAsset: () => null,
      disposeAll: () => {}
    };
  }

  for (const entry of entries) {
    const pluginDir = path.join(pluginsDir, entry.name);
    const manifestPath = path.join(pluginDir, 'plugin.json');
    if (!fs.existsSync(manifestPath)) continue;

    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (err) {
      if (logger) logger.warn(`Skipping invalid plugin manifest at ${manifestPath}: ${err.message}`);
      continue;
    }

    const id = String(manifest.id || entry.name).trim();
    if (!VALID_ID.test(id) || dirById.has(id)) continue;

    const apiPrefix = `/api/plugins/${id}`;
    const frontend = manifest.frontend || {};
    const styles = (Array.isArray(frontend.styles) ? frontend.styles : [])
      .filter((rel) => {
        const full = resolveSafePath(pluginDir, rel);
        return Boolean(full && fs.existsSync(full) && fs.statSync(full).isFile());
      })
      .map((rel) => `/plugins/${id}/${rel.replace(/\\/g, '/').replace(/^\/+/, '')}`);

    const scripts = (Array.isArray(frontend.scripts) ? frontend.scripts : [])
      .filter((rel) => {
        const full = resolveSafePath(pluginDir, rel);
        return Boolean(full && fs.existsSync(full) && fs.statSync(full).isFile());
      })
      .map((rel) => `/plugins/${id}/${rel.replace(/\\/g, '/').replace(/^\/+/, '')}`);

    const backend = manifest.backend || {};
    const nodeEntry = backend.nodeEntry || backend.entry;
    if (nodeEntry) {
      const entryFullPath = resolveSafePath(pluginDir, nodeEntry);
      if (entryFullPath && fs.existsSync(entryFullPath)) {
        try {
          const mod = require(entryFullPath);
          const registerFn = typeof mod === 'function' ? mod : mod && mod.register;
          if (typeof registerFn === 'function') {
            const scopedRouter = {
              get: (subPath, handler) => router.get(`${apiPrefix}${subPath}`, handler),
              post: (subPath, handler) => router.post(`${apiPrefix}${subPath}`, handler),
              delete: (subPath, handler) => router.delete(`${apiPrefix}${subPath}`, handler)
            };
            const cleanup = registerFn({
              id,
              pluginDir,
              appDataDir,
              apiPrefix,
              router: scopedRouter,
              sampler,
              config,
              eventBus,
              sendJson,
              logger
            });
            if (typeof cleanup === 'function') {
              disposers.push(cleanup);
            } else if (cleanup && typeof cleanup.dispose === 'function') {
              disposers.push(() => cleanup.dispose());
            }
          }
        } catch (err) {
          if (logger) logger.warn(`Plugin "${id}" backend failed to load: ${err.message}`);
          continue;
        }
      }
    }

    dirById.set(id, pluginDir);
    loaded.push({
      id,
      name: String(manifest.name || id),
      version: String(manifest.version || '1.0.0'),
      apiPrefix,
      styles,
      scripts
    });
  }

  function resolvePluginAsset(pluginId, relPath) {
    const pluginDir = dirById.get(pluginId);
    if (!pluginDir) return null;
    const full = resolveSafePath(pluginDir, relPath);
    if (!full || !fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
    return full;
  }

  function disposeAll() {
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        // Ignore cleanup errors during shutdown
      }
    }
  }

  return {
    plugins: loaded,
    resolvePluginAsset,
    disposeAll
  };
}

module.exports = {
  loadPlugins,
  resolveSafePath
};
