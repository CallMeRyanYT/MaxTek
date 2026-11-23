'use strict';

const path = require('node:path');
const { readJson, writeJsonAtomic } = require('../core/storage');
const { roundTo } = require('../core/format');

function getMatchesFile(dataDir) {
  return path.join(dataDir, 'matches.json');
}

function readAllMatches(dataDir) {
  const stored = readJson(getMatchesFile(dataDir), null);
  if (stored && Array.isArray(stored.matches)) {
    return stored.matches;
  }
  if (Array.isArray(stored)) {
    return stored;
  }
  return [];
}

function saveAllMatches(dataDir, matches) {
  const filePath = getMatchesFile(dataDir);
  writeJsonAtomic(filePath, {
    version: 1,
    updatedAt: new Date().toISOString(),
    matches
  });
  return filePath;
}

function normalizeMatchInput(input) {
  const game = String((input && input.game) || 'PC Gaming').trim().slice(0, 40) || 'PC Gaming';
  const resultRaw = String((input && input.result) || 'WIN').trim().toUpperCase();
  const result = ['WIN', 'LOSS', 'DRAW'].includes(resultRaw) ? resultRaw : 'WIN';
  const kills = Math.max(0, Math.min(999, Math.floor(Number(input && input.kills) || 0)));
  const deaths = Math.max(0, Math.min(999, Math.floor(Number(input && input.deaths) || 0)));
  const assists = Math.max(0, Math.min(999, Math.floor(Number(input && input.assists) || 0)));
  const kd = deaths > 0 ? roundTo(kills / deaths, 2) : roundTo(kills, 2);
  const score = String((input && input.score) || '').trim().slice(0, 24);
  const note = String((input && input.note) || '').trim().slice(0, 100);

  return {
    id: `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    game,
    result,
    kills,
    deaths,
    assists,
    kd,
    score,
    note
  };
}

function summarizeMatches(matches) {
  const list = Array.isArray(matches) ? matches : [];
  const total = list.length;
  const wins = list.filter((m) => m.result === 'WIN').length;
  const losses = list.filter((m) => m.result === 'LOSS').length;
  const draws = list.filter((m) => m.result === 'DRAW').length;
  const totalKills = list.reduce((a, m) => a + (Number(m.kills) || 0), 0);
  const totalDeaths = list.reduce((a, m) => a + (Number(m.deaths) || 0), 0);
  const totalAssists = list.reduce((a, m) => a + (Number(m.assists) || 0), 0);
  const winRatePct = total > 0 ? roundTo((wins / total) * 100, 1) : 0;
  const avgKd = totalDeaths > 0 ? roundTo(totalKills / totalDeaths, 2) : roundTo(totalKills, 2);
  const bestKd = total > 0 ? roundTo(Math.max(...list.map((m) => Number(m.kd) || 0)), 2) : 0;

  let streakCount = 0;
  let streakType = null;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const res = list[i].result;
    if (streakType === null) {
      streakType = res;
      streakCount = 1;
    } else if (res === streakType) {
      streakCount += 1;
    } else {
      break;
    }
  }

  return {
    total,
    wins,
    losses,
    draws,
    winRatePct,
    avgKd,
    bestKd,
    totalKills,
    totalDeaths,
    totalAssists,
    streakType,
    streakCount
  };
}

function logMatch(dataDir, input) {
  const entry = normalizeMatchInput(input);
  const all = readAllMatches(dataDir);
  all.push(entry);
  const filePath = saveAllMatches(dataDir, all);
  return { entry, filePath };
}

function deleteMatch(dataDir, matchId) {
  const all = readAllMatches(dataDir);
  const filtered = all.filter((m) => m.id !== matchId);
  const removed = filtered.length !== all.length;
  if (removed) {
    saveAllMatches(dataDir, filtered);
  }
  return { removed };
}

function loadMatches(dataDir, options = {}) {
  const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0 ? Number(options.limit) : 100;
  const gameFilter = String(options.game || '').trim();
  const all = readAllMatches(dataDir);

  const gameCounts = new Map();
  for (const m of all) {
    const g = String(m.game || '').trim();
    if (!g) continue;
    gameCounts.set(g, (gameCounts.get(g) || 0) + 1);
  }
  const games = Array.from(gameCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ name, count }));

  const filtered = gameFilter && gameFilter.toLowerCase() !== 'all'
    ? all.filter((m) => String(m.game || '').toLowerCase() === gameFilter.toLowerCase())
    : all;

  const recent = filtered.slice(-limit).reverse();

  return {
    filter: gameFilter || 'all',
    games,
    summary: summarizeMatches(filtered),
    overallSummary: summarizeMatches(all),
    recent
  };
}

module.exports = {
  getMatchesFile,
  normalizeMatchInput,
  summarizeMatches,
  logMatch,
  deleteMatch,
  loadMatches
};
