'use strict';

const { execFile } = require('node:child_process');
const { roundTo } = require('../core/format');

function parseTasklistCsv(csvText) {
  const lines = String(csvText || '').trim().split(/\r?\n/).filter(Boolean);
  const processes = [];
  for (const line of lines) {
    // Format: "Image Name","PID","Session Name","Session#","Mem Usage"
    const cols = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cols.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    cols.push(current);
    if (cols.length < 5) continue;

    const imageName = cols[0].trim();
    const pid = Number.parseInt(cols[1].trim(), 10) || 0;
    const memDigits = cols[4].replace(/[^0-9]/g, '');
    const memKb = Number.parseInt(memDigits, 10) || 0;
    const normalized = imageName.replace(/\.exe$/i, '');

    processes.push({
      imageName,
      name: normalized,
      pid,
      memMb: roundTo(memKb / 1024, 1)
    });
  }
  return processes;
}

function matchRunningGames(processes, gamesRegistry) {
  const byName = new Map();
  for (const proc of processes) {
    const key = proc.name.toLowerCase();
    const existing = byName.get(key);
    if (!existing || proc.memMb > existing.memMb) {
      byName.set(key, proc);
    }
  }

  const detected = [];
  for (const game of gamesRegistry || []) {
    for (const sig of game.processes || []) {
      const match = byName.get(sig.toLowerCase().replace(/\.exe$/i, ''));
      if (match) {
        detected.push({
          id: game.id,
          name: game.name,
          genre: game.genre,
          processName: match.imageName,
          pid: match.pid,
          memMb: match.memMb
        });
        break;
      }
    }
  }
  return detected;
}

function aggregateTopMemoryProcesses(processes, limit = 8) {
  const grouped = new Map();
  for (const proc of processes) {
    const key = proc.name.toLowerCase();
    const entry = grouped.get(key) || { name: proc.name, instances: 0, memMb: 0 };
    entry.instances += 1;
    entry.memMb = roundTo(entry.memMb + proc.memMb, 1);
    grouped.set(key, entry);
  }
  return Array.from(grouped.values())
    .sort((a, b) => b.memMb - a.memMb)
    .slice(0, limit);
}

function scanWindowsProcesses(timeout = 3000) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve([]);
      return;
    }
    execFile('tasklist', ['/FO', 'CSV', '/NH'], { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (err) {
        resolve([]);
        return;
      }
      resolve(parseTasklistCsv(stdout));
    });
  });
}

async function detectGameActivity(gamesRegistry) {
  const processes = await scanWindowsProcesses();
  const activeGames = matchRunningGames(processes, gamesRegistry);
  const topProcesses = aggregateTopMemoryProcesses(processes, 8);
  return {
    totalProcesses: processes.length,
    activeGames,
    primaryGame: activeGames[0] || null,
    topProcesses
  };
}

module.exports = {
  parseTasklistCsv,
  matchRunningGames,
  aggregateTopMemoryProcesses,
  scanWindowsProcesses,
  detectGameActivity
};
