'use strict';

const path = require('node:path');
const { readJson, writeJsonAtomic } = require('../core/storage');

function getAimBestsFile(dataDir) {
  return path.join(dataDir, 'aim-bests.json');
}

function getSensProfileFile(dataDir) {
  return path.join(dataDir, 'sensitivity.json');
}

function createEmptyBests() {
  return {
    version: 1,
    gridshot: null,
    reaction: null,
    input: null,
    runsLogged: 0,
    updatedAt: null
  };
}

function loadAimBests(dataDir) {
  const data = readJson(getAimBestsFile(dataDir), null);
  if (!data || typeof data !== 'object') {
    return createEmptyBests();
  }
  return { ...createEmptyBests(), ...data };
}

function recordAimResult(dataDir, kind, result) {
  const bests = loadAimBests(dataDir);
  const timestamp = new Date().toISOString();
  let isPersonalBest = false;

  if (kind === 'gridshot') {
    if (!bests.gridshot || Number(result.score) > Number(bests.gridshot.score || 0)) {
      bests.gridshot = { ...result, recordedAt: timestamp };
      isPersonalBest = true;
    }
  } else if (kind === 'reaction') {
    if (!bests.reaction || Number(result.avgMs) < Number(bests.reaction.avgMs || Infinity)) {
      bests.reaction = { ...result, recordedAt: timestamp };
      isPersonalBest = true;
    }
  } else if (kind === 'input') {
    const prevHz = Number((bests.input && bests.input.peakPollingHz) || 0);
    const prevCps = Number((bests.input && bests.input.cps) || 0);
    if (!bests.input || Number(result.peakPollingHz) > prevHz || Number(result.cps) > prevCps) {
      bests.input = {
        ...result,
        peakPollingHz: Math.max(prevHz, Number(result.peakPollingHz) || 0),
        avgPollingHz: Math.max(Number((bests.input && bests.input.avgPollingHz) || 0), Number(result.avgPollingHz) || 0),
        cps: Math.max(prevCps, Number(result.cps) || 0),
        recordedAt: timestamp
      };
      isPersonalBest = true;
    }
  }

  bests.runsLogged = (Number(bests.runsLogged) || 0) + 1;
  bests.updatedAt = timestamp;
  writeJsonAtomic(getAimBestsFile(dataDir), bests);
  return { bests, isPersonalBest };
}

function loadSavedSensitivity(dataDir) {
  return readJson(getSensProfileFile(dataDir), null);
}

function saveSensitivityProfile(dataDir, sourceMetrics) {
  const record = {
    ...sourceMetrics,
    savedAt: new Date().toISOString()
  };
  writeJsonAtomic(getSensProfileFile(dataDir), record);
  return record;
}

module.exports = {
  loadAimBests,
  recordAimResult,
  loadSavedSensitivity,
  saveSensitivityProfile
};
