'use strict';

const { execFile } = require('node:child_process');
const { formatBytes, roundTo } = require('../core/format');

function getWindowsPowerPlan() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ supported: false, name: 'Non-Windows OS', optimal: true });
      return;
    }
    execFile('powercfg', ['/getactivescheme'], { timeout: 2500, windowsHide: true }, (err, stdout) => {
      if (err) {
        resolve({ supported: true, name: 'Unknown', optimal: false });
        return;
      }
      const text = String(stdout || '').trim();
      const match = text.match(/\(([^)]+)\)/);
      const name = match ? match[1] : text || 'Unknown';
      const optimal = /high performance|ultimate performance|bitsum|amd ryzen high/i.test(name);
      resolve({ supported: true, name, optimal });
    });
  });
}

async function runGamingAudit({ systemSnapshot, activitySnapshot, networkBenchmark }) {
  const checks = [];
  let score = 100;

  // 1. Power plan check
  const powerPlan = await getWindowsPowerPlan();
  if (powerPlan.supported) {
    if (powerPlan.optimal) {
      checks.push({
        id: 'power-plan',
        title: 'Windows Power Plan',
        status: 'pass',
        detail: `Active plan: ${powerPlan.name}`
      });
    } else {
      score -= 15;
      checks.push({
        id: 'power-plan',
        title: 'Windows Power Plan',
        status: 'warn',
        detail: `Active plan is "${powerPlan.name}". Switch to High or Ultimate Performance for steadier frametimes.`
      });
    }
  }

  // 2. RAM headroom
  const mem = systemSnapshot.memory;
  const freeGb = roundTo(mem.freeBytes / (1024 ** 3), 2);
  if (mem.usagePct >= 85) {
    score -= 22;
    checks.push({
      id: 'memory-headroom',
      title: 'Memory Headroom',
      status: 'fail',
      detail: `${mem.usagePct}% RAM used (${freeGb} GB free). Close heavy background apps before launching AAA/FPS titles.`
    });
  } else if (mem.usagePct >= 70) {
    score -= 10;
    checks.push({
      id: 'memory-headroom',
      title: 'Memory Headroom',
      status: 'warn',
      detail: `${mem.usagePct}% RAM used (${freeGb} GB free of ${formatBytes(mem.totalBytes)}).`
    });
  } else {
    checks.push({
      id: 'memory-headroom',
      title: 'Memory Headroom',
      status: 'pass',
      detail: `${freeGb} GB free (${mem.usagePct}% utilized of ${formatBytes(mem.totalBytes)}).`
    });
  }

  // 3. CPU load headroom
  const cpuPct = systemSnapshot.cpu.usagePct;
  if (cpuPct >= 75) {
    score -= 20;
    checks.push({
      id: 'cpu-headroom',
      title: 'CPU Idle Headroom',
      status: 'fail',
      detail: `CPU load is high at ${cpuPct}% across ${systemSnapshot.cpu.cores} logical cores.`
    });
  } else if (cpuPct >= 45) {
    score -= 8;
    checks.push({
      id: 'cpu-headroom',
      title: 'CPU Idle Headroom',
      status: 'warn',
      detail: `Moderate background CPU load (${cpuPct}%).`
    });
  } else {
    checks.push({
      id: 'cpu-headroom',
      title: 'CPU Idle Headroom',
      status: 'pass',
      detail: `Clean CPU headroom (${cpuPct}% across ${systemSnapshot.cpu.cores} logical cores).`
    });
  }

  // 4. Heavy background RAM hogs (browsers/Electron apps > 1200 MB)
  const hogs = (activitySnapshot && activitySnapshot.topProcesses ? activitySnapshot.topProcesses : []).filter(
    (p) => /chrome|msedge|firefox|opera|brave|discord|spotify|teams/i.test(p.name) && p.memMb >= 1024
  );
  if (hogs.length > 0) {
    score -= Math.min(15, hogs.length * 6);
    checks.push({
      id: 'background-hogs',
      title: 'Background Browser / Overlay Footprint',
      status: 'warn',
      detail: `Heavy background apps detected: ${hogs.map((h) => `${h.name} (${h.memMb} MB)`).join(', ')}.`
    });
  } else {
    checks.push({
      id: 'background-hogs',
      title: 'Background Browser / Overlay Footprint',
      status: 'pass',
      detail: 'No oversized >1 GB browser or overlay memory hogs detected.'
    });
  }

  // 5. Network latency check (optional)
  if (networkBenchmark && networkBenchmark.bestTarget) {
    const best = networkBenchmark.bestTarget;
    if (best.avgMs <= 35) {
      checks.push({
        id: 'network-latency',
        title: 'Gaming Network Latency',
        status: 'pass',
        detail: `Best edge ${best.name}: ${best.avgMs} ms (${best.quality}).`
      });
    } else if (best.avgMs <= 80) {
      score -= 8;
      checks.push({
        id: 'network-latency',
        title: 'Gaming Network Latency',
        status: 'warn',
        detail: `Best edge ${best.name}: ${best.avgMs} ms. Wired Ethernet recommended for lowest jitter.`
      });
    } else {
      score -= 18;
      checks.push({
        id: 'network-latency',
        title: 'Gaming Network Latency',
        status: 'fail',
        detail: `High latency detected (${best.avgMs} ms to ${best.name}).`
      });
    }
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  const grade = finalScore >= 90 ? 'S' : finalScore >= 80 ? 'A' : finalScore >= 65 ? 'B' : finalScore >= 50 ? 'C' : 'D';

  return {
    timestamp: new Date().toISOString(),
    score: finalScore,
    grade,
    powerPlan: powerPlan.name,
    activeGame: activitySnapshot && activitySnapshot.primaryGame ? activitySnapshot.primaryGame.name : null,
    checks
  };
}

module.exports = {
  getWindowsPowerPlan,
  runGamingAudit
};
