'use strict';

const { loadConfig, loadGamesRegistry, getPluginsDir } = require('./core/config');
const { loadPlugins } = require('./core/plugin-loader');
const { createMaxTekServer } = require('./server/server');
const { convertSensitivity, convertToAllGames } = require('./gaming/sensitivity');
const { evaluateGridshotRun, evaluateReactionRun, evaluateInputRun } = require('./gaming/aimlab');
const { runGamingAudit } = require('./gaming/optimizer');
const { snapshotConfigFile, restoreConfigFile, loadVaultManifest } = require('./gaming/config-vault');
const { logMatch, deleteMatch, loadMatches, normalizeMatchInput, summarizeMatches } = require('./gaming/matches');
const { loadAimBests, recordAimResult, loadSavedSensitivity, saveSensitivityProfile } = require('./gaming/benchmarks');
const { benchmarkTargets } = require('./telemetry/network');

module.exports = {
  loadConfig,
  loadGamesRegistry,
  getPluginsDir,
  loadPlugins,
  createMaxTekServer,
  convertSensitivity,
  convertToAllGames,
  evaluateGridshotRun,
  evaluateReactionRun,
  evaluateInputRun,
  runGamingAudit,
  snapshotConfigFile,
  restoreConfigFile,
  loadVaultManifest,
  logMatch,
  deleteMatch,
  loadMatches,
  normalizeMatchInput,
  summarizeMatches,
  loadAimBests,
  recordAimResult,
  loadSavedSensitivity,
  saveSensitivityProfile,
  benchmarkTargets
};
