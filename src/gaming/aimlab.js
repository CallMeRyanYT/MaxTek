'use strict';

const { roundTo } = require('../core/format');

function classifyAimRank(score) {
  if (score >= 95000) return 'Radiant';
  if (score >= 78000) return 'Immortal';
  if (score >= 62000) return 'Diamond';
  if (score >= 48000) return 'Platinum';
  if (score >= 34000) return 'Gold';
  if (score >= 20000) return 'Silver';
  return 'Bronze';
}

function evaluateGridshotRun({ hits, misses, durationSec = 30, avgReactionMs = 0, maxStreak = 0 }) {
  const h = Math.max(0, Math.floor(Number(hits) || 0));
  const m = Math.max(0, Math.floor(Number(misses) || 0));
  const duration = Math.max(5, Number(durationSec) || 30);
  const totalShots = h + m;
  const accuracyPct = totalShots > 0 ? roundTo((h / totalShots) * 100, 1) : 0;
  const targetsPerSec = roundTo(h / duration, 2);

  // Normalized 60s-equivalent esports score rewarding both speed and high precision
  const paceComponent = targetsPerSec * 24000;
  const accuracyMultiplier = 0.5 + (accuracyPct / 100) * 0.65;
  const streakBonus = Math.min(8000, Math.max(0, Number(maxStreak) || 0) * 120);
  const score = Math.round(paceComponent * accuracyMultiplier + streakBonus);

  return {
    mode: 'gridshot',
    hits: h,
    misses: m,
    durationSec: roundTo(duration, 1),
    accuracyPct,
    targetsPerSec,
    avgReactionMs: roundTo(Number(avgReactionMs) || 0, 1),
    maxStreak: Math.max(0, Math.floor(Number(maxStreak) || 0)),
    score,
    rank: classifyAimRank(score)
  };
}

function classifyReactionRank(avgMs) {
  if (avgMs <= 165) return { rank: 'Pro Reflex', percentile: 99 };
  if (avgMs <= 190) return { rank: 'Immortal', percentile: 95 };
  if (avgMs <= 215) return { rank: 'Diamond', percentile: 85 };
  if (avgMs <= 245) return { rank: 'Platinum', percentile: 68 };
  if (avgMs <= 280) return { rank: 'Gold', percentile: 48 };
  return { rank: 'Warmup', percentile: 25 };
}

function evaluateReactionRun(trialsMs) {
  const valid = (Array.isArray(trialsMs) ? trialsMs : [])
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && v >= 80 && v <= 2000);

  if (valid.length === 0) {
    throw new Error('At least one valid reaction trial (80ms - 2000ms) is required.');
  }

  const sorted = valid.slice().sort((a, b) => a - b);
  const avgMs = valid.reduce((a, b) => a + b, 0) / valid.length;
  const mid = Math.floor(sorted.length / 2);
  const medianMs = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  const variance = valid.reduce((acc, v) => acc + (v - avgMs) ** 2, 0) / valid.length;
  const stdDevMs = Math.sqrt(variance);
  const tier = classifyReactionRank(avgMs);

  return {
    mode: 'reaction',
    trials: valid.map((v) => roundTo(v, 1)),
    trialCount: valid.length,
    bestMs: roundTo(sorted[0], 1),
    worstMs: roundTo(sorted[sorted.length - 1], 1),
    avgMs: roundTo(avgMs, 1),
    medianMs: roundTo(medianMs, 1),
    consistencyStdMs: roundTo(stdDevMs, 1),
    percentile: tier.percentile,
    rank: tier.rank
  };
}

function classifyPollingGrade(avgHz) {
  if (avgHz >= 3500) return 'Ultra 4K-8K Esports';
  if (avgHz >= 1800) return 'Pro 2K Wireless';
  if (avgHz >= 850) return '1000Hz Tournament Standard';
  if (avgHz >= 420) return '500Hz Competitive';
  if (avgHz >= 200) return '250Hz Casual';
  return '125Hz Office / Power-Save';
}

function evaluateInputRun({ avgPollingHz = 0, peakPollingHz = 0, cps = 0, clickCount = 0, durationSec = 5 }) {
  const hz = Math.max(0, roundTo(Number(avgPollingHz) || 0, 0));
  const peak = Math.max(hz, roundTo(Number(peakPollingHz) || 0, 0));
  const clicks = Math.max(0, Math.floor(Number(clickCount) || 0));
  const dur = Math.max(1, Number(durationSec) || 5);
  const computedCps = cps > 0 ? roundTo(Number(cps), 2) : roundTo(clicks / dur, 2);

  return {
    mode: 'input',
    avgPollingHz: hz,
    peakPollingHz: peak,
    pollingGrade: classifyPollingGrade(hz),
    clickCount: clicks,
    durationSec: roundTo(dur, 1),
    cps: computedCps
  };
}

module.exports = {
  classifyAimRank,
  evaluateGridshotRun,
  classifyReactionRank,
  evaluateReactionRun,
  classifyPollingGrade,
  evaluateInputRun
};
