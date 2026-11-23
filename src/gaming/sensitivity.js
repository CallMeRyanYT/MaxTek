'use strict';

const { roundTo } = require('../core/format');

const CM_PER_INCH = 2.54;

function findGame(gamesRegistry, gameId) {
  const key = String(gameId || '').trim().toLowerCase();
  const game = (gamesRegistry || []).find(
    (g) => g.id.toLowerCase() === key || g.name.toLowerCase() === key
  );
  if (!game) {
    throw new Error(`Unknown game "${gameId}". Check config/games.json for supported IDs.`);
  }
  return game;
}

function classifyCm360(cmPer360) {
  if (cmPer360 >= 55) return 'Ultra-Low Arm Tactical';
  if (cmPer360 >= 38) return 'Tactical Competitive';
  if (cmPer360 >= 25) return 'Hybrid All-Rounder';
  if (cmPer360 >= 16) return 'High Tracking';
  return 'Ultra-High Wrist Flick';
}

function computeSensitivityMetrics({ game, sensitivity, dpi }) {
  const sens = Number(sensitivity);
  const mouseDpi = Number(dpi);
  if (!Number.isFinite(sens) || sens <= 0) {
    throw new Error('Sensitivity must be a positive number.');
  }
  if (!Number.isFinite(mouseDpi) || mouseDpi < 50 || mouseDpi > 50000) {
    throw new Error('DPI must be between 50 and 50,000.');
  }
  const degreesPerCount = game.yaw * sens;
  const countsPer360 = 360 / degreesPerCount;
  const inchesPer360 = countsPer360 / mouseDpi;
  const cmPer360 = inchesPer360 * CM_PER_INCH;
  const edpi = sens * mouseDpi;

  return {
    gameId: game.id,
    gameName: game.name,
    genre: game.genre,
    yaw: game.yaw,
    dpi: roundTo(mouseDpi, 0),
    sensitivity: roundTo(sens, 4),
    edpi: roundTo(edpi, 1),
    inchesPer360: roundTo(inchesPer360, 2),
    cmPer360: roundTo(cmPer360, 2),
    style: classifyCm360(cmPer360)
  };
}

function convertSensitivity(gamesRegistry, { fromGameId, toGameId, sensitivity, dpi, targetDpi }) {
  const sourceGame = findGame(gamesRegistry, fromGameId);
  const targetGame = findGame(gamesRegistry, toGameId);
  const sourceMetrics = computeSensitivityMetrics({ game: sourceGame, sensitivity, dpi });
  const outDpi = Number(targetDpi) > 0 ? Number(targetDpi) : Number(dpi);

  // Match exact physical cm/360° across engines:
  // source.yaw * sourceSens * sourceDpi = target.yaw * targetSens * targetDpi
  const targetSens = (sourceGame.yaw * Number(sensitivity) * Number(dpi)) / (targetGame.yaw * outDpi);
  const targetMetrics = computeSensitivityMetrics({
    game: targetGame,
    sensitivity: targetSens,
    dpi: outDpi
  });

  return {
    source: sourceMetrics,
    target: targetMetrics
  };
}

function convertToAllGames(gamesRegistry, { fromGameId, sensitivity, dpi, targetDpi }) {
  const sourceGame = findGame(gamesRegistry, fromGameId);
  const sourceMetrics = computeSensitivityMetrics({ game: sourceGame, sensitivity, dpi });
  const outDpi = Number(targetDpi) > 0 ? Number(targetDpi) : Number(dpi);

  const conversions = gamesRegistry.map((targetGame) => {
    const targetSens = (sourceGame.yaw * Number(sensitivity) * Number(dpi)) / (targetGame.yaw * outDpi);
    return computeSensitivityMetrics({
      game: targetGame,
      sensitivity: targetSens,
      dpi: outDpi
    });
  });

  return {
    source: sourceMetrics,
    conversions
  };
}

module.exports = {
  findGame,
  classifyCm360,
  computeSensitivityMetrics,
  convertSensitivity,
  convertToAllGames
};
