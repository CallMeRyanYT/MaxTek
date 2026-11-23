'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..', '..');

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(base, override) {
  const result = { ...base };
  for (const [key, val] of Object.entries(override || {})) {
    if (isPlainObject(val) && isPlainObject(result[key])) {
      result[key] = deepMerge(result[key], val);
    } else {
      result[key] = val;
    }
  }
  return result;
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

function getAppDataDir() {
  if (process.env.MAXTEK_APPDATA_DIR) {
    return path.resolve(process.env.MAXTEK_APPDATA_DIR);
  }
  if (process.platform === 'win32') {
    const base = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(base, 'MaxTek');
  }
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'MaxTek');
}

function getPluginsDir() {
  if (process.env.MAXTEK_PLUGINS_DIR) {
    return path.resolve(process.env.MAXTEK_PLUGINS_DIR);
  }
  return path.join(getAppDataDir(), 'plugins');
}

function loadConfig(rootDir = ROOT_DIR) {
  const defaultPath = path.join(rootDir, 'config', 'default.json');
  const localPath = path.join(rootDir, 'config', 'local.json');
  const base = readJsonIfExists(defaultPath);
  if (!base) {
    throw new Error(`Missing default config at ${defaultPath}`);
  }
  const local = readJsonIfExists(localPath);
  const merged = deepMerge(base, local || {});
  const storage = merged.storage || {};
  merged.rootDir = rootDir;
  merged.dataDir = path.resolve(rootDir, storage.dataDir || 'data');
  merged.vaultDir = path.resolve(rootDir, storage.vaultDir || path.join(storage.dataDir || 'data', 'vault'));
  merged.appDataDir = getAppDataDir();
  merged.pluginsDir = getPluginsDir();
  return merged;
}

function saveLocalOverrides(overrides, rootDir = ROOT_DIR) {
  const localPath = path.join(rootDir, 'config', 'local.json');
  const existing = readJsonIfExists(localPath) || {};
  const merged = deepMerge(existing, overrides);
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  fs.writeFileSync(localPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
  return loadConfig(rootDir);
}

function loadGamesRegistry(rootDir = ROOT_DIR) {
  const gamesPath = path.join(rootDir, 'config', 'games.json');
  const parsed = readJsonIfExists(gamesPath);
  if (!parsed || !Array.isArray(parsed.games)) {
    throw new Error(`Invalid games registry at ${gamesPath}`);
  }
  return parsed.games;
}

module.exports = {
  ROOT_DIR,
  deepMerge,
  getAppDataDir,
  getPluginsDir,
  loadConfig,
  saveLocalOverrides,
  loadGamesRegistry
};
