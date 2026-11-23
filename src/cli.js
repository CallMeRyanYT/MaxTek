#!/usr/bin/env node
'use strict';

const { loadConfig, loadGamesRegistry } = require('./core/config');
const { createLogger } = require('./core/logger');
const { formatBytes, formatDuration } = require('./core/format');
const { TelemetrySampler } = require('./telemetry/sampler');
const { benchmarkTargets } = require('./telemetry/network');
const { convertSensitivity, convertToAllGames } = require('./gaming/sensitivity');
const { runGamingAudit } = require('./gaming/optimizer');
const { snapshotConfigFile } = require('./gaming/config-vault');
const { loadMatches } = require('./gaming/matches');
const { createMaxTekServer } = require('./server/server');

function parseFlags(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

function printHelp() {
  console.log(`
MaxTek v2.0.0 — Local Gaming Hub & Utilities

Usage:
  node src/cli.js <command> [options]

Commands:
  start [--port 7777]                   Start the local MaxTek Gaming Hub web app
  audit                                 Run a local Hardware & Gaming Readiness Checkup
  ping [--host <ip>] [--count 4]        Benchmark game server latency & jitter
  sens <from> <sens> <dpi> [toGame]     Convert mouse sensitivity & cm/360 across 22 games
  backup <gameId> <filePath>            Snapshot a game config file into the local SHA-256 vault
  matches [--game <name>]               Show local Match & K/D Tracker summary
  help                                  Show this help text
`);
}

async function main() {
  const { positionals, flags } = parseFlags(process.argv.slice(2));
  const cmd = (positionals[0] || 'help').toLowerCase();
  const logger = createLogger('cli');
  const config = loadConfig();
  const games = loadGamesRegistry(config.rootDir);

  if (cmd === 'help' || cmd === '-h' || cmd === '--help') {
    printHelp();
    return;
  }

  if (cmd === 'start') {
    const app = createMaxTekServer({ config, games });
    const info = await app.start(flags.port !== undefined ? Number(flags.port) : undefined);
    console.log(`MAXTEK_READY ${info.url}`);
    logger.info(`Open ${info.url} in your browser. Press Ctrl+C to stop.`);
    const shutdown = async () => {
      logger.warn('Shutting down MaxTek...');
      await app.stop();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  if (cmd === 'audit') {
    const sampler = new TelemetrySampler(config, games);
    const snap = await sampler.sampleOnce();
    const net = await benchmarkTargets(config.network.targets, { count: 2, timeoutMs: 1200 });
    const audit = await runGamingAudit({
      systemSnapshot: snap.system,
      activitySnapshot: snap.activity,
      networkBenchmark: net
    });
    console.log(`\nMaxTek Hardware & Game Checkup — Score: ${audit.score}/100 (Grade ${audit.grade})`);
    console.log(`Power Plan: ${audit.powerPlan} | Uptime: ${formatDuration(snap.system.uptimeSec)} | RAM: ${formatBytes(snap.system.memory.usedBytes)} / ${formatBytes(snap.system.memory.totalBytes)}\n`);
    for (const check of audit.checks) {
      const icon = check.status === 'pass' ? '[PASS]' : check.status === 'warn' ? '[WARN]' : '[FAIL]';
      console.log(`  ${icon} ${check.title}: ${check.detail}`);
    }
    return;
  }

  if (cmd === 'ping') {
    const targets = flags.host
      ? [{ id: 'custom', name: flags.host, host: flags.host, port: Number(flags.port) || 443, region: 'Custom' }]
      : config.network.targets;
    const result = await benchmarkTargets(targets, { count: Number(flags.count) || 4 });
    console.log('\nMaxTek Network Latency & Jitter Benchmark\n');
    for (const r of result.results) {
      console.log(
        `  ${r.name.padEnd(22)} avg=${r.avgMs ?? 'ERR'}ms  min=${r.minMs ?? '-'}ms  max=${r.maxMs ?? '-'}ms  jitter=${r.jitterMs ?? '-'}ms  loss=${r.packetLossPct}%  [${r.quality}]`
      );
    }
    return;
  }

  if (cmd === 'sens') {
    const [, fromGameId, sensStr, dpiStr, toGameId] = positionals;
    if (!fromGameId || !sensStr || !dpiStr) {
      console.error('Usage: node src/cli.js sens <fromGame> <sensitivity> <dpi> [toGame]');
      process.exit(1);
    }
    if (toGameId) {
      const out = convertSensitivity(games, { fromGameId, toGameId, sensitivity: Number(sensStr), dpi: Number(dpiStr) });
      console.log(`\n${out.source.gameName} (${out.source.sensitivity} @ ${out.source.dpi} DPI) -> ${out.target.gameName}: ${out.target.sensitivity}`);
      console.log(`Physical 360°: ${out.source.cmPer360} cm (${out.source.inchesPer360} in) | eDPI: ${out.source.edpi} | Style: ${out.source.style}\n`);
    } else {
      const out = convertToAllGames(games, { fromGameId, sensitivity: Number(sensStr), dpi: Number(dpiStr) });
      console.log(`\nSource: ${out.source.gameName} (${out.source.sensitivity} @ ${out.source.dpi} DPI) | ${out.source.cmPer360} cm/360° (${out.source.style})\n`);
      for (const row of out.conversions) {
        console.log(`  ${row.gameName.padEnd(28)} sens=${String(row.sensitivity).padEnd(8)} eDPI=${row.edpi}`);
      }
    }
    return;
  }

  if (cmd === 'backup') {
    const [, gameId, sourcePath] = positionals;
    if (!gameId || !sourcePath) {
      console.error('Usage: node src/cli.js backup <gameId> <filePath>');
      process.exit(1);
    }
    const snap = snapshotConfigFile({ vaultDir: config.vaultDir, gameId, sourcePath });
    if (!snap.changed) {
      logger.info(`No config changes detected for ${snap.entry.id} (${snap.entry.shortHash}).`);
      return;
    }
    logger.ok(`Backed up ${snap.entry.id} rev ${snap.entry.revision} (${snap.entry.shortHash}) locally.`);
    return;
  }

  if (cmd === 'matches') {
    const data = loadMatches(config.dataDir, { game: flags.game || 'all', limit: 15 });
    const s = data.summary;
    console.log(`\nMaxTek Match & K/D Summary (${data.filter === 'all' ? 'All Games' : data.filter})`);
    console.log(`  Matches: ${s.total} (${s.wins}W / ${s.losses}L / ${s.draws}D) | Win Rate: ${s.winRatePct}% | Avg K/D: ${s.avgKd}\n`);
    for (const m of data.recent) {
      console.log(`  [${m.result.padEnd(4)}] ${m.game.padEnd(18)} ${m.kills}-${m.deaths}-${m.assists} (${m.kd} KD)${m.score ? ` · ${m.score}` : ''}`);
    }
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`MaxTek error: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { parseFlags, main };
