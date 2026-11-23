'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureDir, readJson, writeJsonAtomic } = require('../core/storage');

const ALLOWED_EXTENSIONS = new Set(['.cfg', '.ini', '.json', '.txt', '.xml', '.yaml', '.yml', '.properties', '.toml', '.conf']);
const MAX_CONFIG_FILE_BYTES = 2 * 1024 * 1024; // 2 MB cap to keep git clean

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sanitizeSegment(str) {
  return String(str || 'custom')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'custom';
}

function getManifestPath(vaultDir) {
  return path.join(vaultDir, 'manifest.json');
}

function loadVaultManifest(vaultDir) {
  return readJson(getManifestPath(vaultDir), { entries: [] });
}

function snapshotConfigFile({ vaultDir, gameId, sourcePath, label }) {
  const resolvedSource = path.resolve(sourcePath);
  if (!fs.existsSync(resolvedSource)) {
    throw new Error(`Config file not found: ${resolvedSource}`);
  }
  const stat = fs.statSync(resolvedSource);
  if (!stat.isFile()) {
    throw new Error(`Path is not a file: ${resolvedSource}`);
  }
  if (stat.size > MAX_CONFIG_FILE_BYTES) {
    throw new Error(`File exceeds 2 MB vault limit (${stat.size} bytes).`);
  }

  const ext = path.extname(resolvedSource).toLowerCase();
  if (ext && !ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported config extension "${ext}". Supported: ${Array.from(ALLOWED_EXTENSIONS).join(', ')}`);
  }

  const content = fs.readFileSync(resolvedSource);
  const hash = sha256(content);
  const safeGame = sanitizeSegment(gameId);
  const baseName = path.basename(resolvedSource);
  const destDir = path.join(vaultDir, safeGame);
  ensureDir(destDir);
  const destPath = path.join(destDir, baseName);

  const manifest = loadVaultManifest(vaultDir);
  const id = `${safeGame}/${baseName}`;
  const existing = manifest.entries.find((e) => e.id === id);
  const changed = !existing || existing.sha256 !== hash || !fs.existsSync(destPath);

  if (changed) {
    fs.writeFileSync(destPath, content);
  }

  const entry = {
    id,
    gameId: safeGame,
    fileName: baseName,
    label: label || baseName,
    sourcePath: resolvedSource,
    vaultRelativePath: path.posix.join(safeGame, baseName),
    bytes: content.length,
    sha256: hash,
    shortHash: hash.slice(0, 12),
    revision: existing ? (changed ? existing.revision + 1 : existing.revision) : 1,
    updatedAt: new Date().toISOString()
  };

  if (existing) {
    Object.assign(existing, entry);
  } else {
    manifest.entries.push(entry);
  }

  writeJsonAtomic(getManifestPath(vaultDir), manifest);

  return {
    changed,
    entry,
    destPath,
    manifestPath: getManifestPath(vaultDir)
  };
}

function restoreConfigFile({ vaultDir, entryId, targetPath }) {
  const manifest = loadVaultManifest(vaultDir);
  const entry = manifest.entries.find((e) => e.id === entryId);
  if (!entry) {
    throw new Error(`Vault entry "${entryId}" not found.`);
  }
  const sourceVaultPath = path.join(vaultDir, entry.vaultRelativePath);
  if (!fs.existsSync(sourceVaultPath)) {
    throw new Error(`Backed-up file missing at ${sourceVaultPath}`);
  }
  const dest = path.resolve(targetPath || entry.sourcePath);
  ensureDir(path.dirname(dest));
  fs.copyFileSync(sourceVaultPath, dest);
  return { restoredTo: dest, entry };
}

module.exports = {
  ALLOWED_EXTENSIONS,
  MAX_CONFIG_FILE_BYTES,
  sha256,
  loadVaultManifest,
  snapshotConfigFile,
  restoreConfigFile
};
