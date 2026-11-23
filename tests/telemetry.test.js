'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeCpuDeltaPercent, SystemTelemetry } = require('../src/telemetry/system');
const { parseNvidiaSmiCsv, parseCimGpuJson } = require('../src/telemetry/gpu');
const { parseTasklistCsv, matchRunningGames, aggregateTopMemoryProcesses } = require('../src/telemetry/processes');
const { summarizeLatencySamples } = require('../src/telemetry/network');

test('computeCpuDeltaPercent accurately computes busy percentage', () => {
  const prev = { idle: 1000, total: 2000 };
  const curr = { idle: 1250, total: 3000 };
  // total delta = 1000, idle delta = 250 -> busy = 750 -> 75.0%
  assert.equal(computeCpuDeltaPercent(prev, curr), 75);
});

test('SystemTelemetry returns valid hardware structure', () => {
  const sys = new SystemTelemetry();
  const snap = sys.sample();
  assert.ok(snap.cpu.cores >= 1);
  assert.ok(snap.memory.totalBytes > 0);
  assert.ok(snap.memory.usagePct >= 0 && snap.memory.usagePct <= 100);
});

test('GPU parsers handle nvidia-smi CSV and Windows WMI JSON', () => {
  const nv = parseNvidiaSmiCsv('NVIDIA GeForce RTX 4080, 68, 63, 6144, 16384, 215.4');
  assert.equal(nv.source, 'nvidia-smi');
  assert.equal(nv.usagePct, 68);
  assert.equal(nv.tempC, 63);
  assert.equal(nv.vramUsagePct, 37.5);

  const wmi = parseCimGpuJson(
    JSON.stringify([
      { Name: 'Microsoft Basic Display Adapter', AdapterRAM: 0 },
      { Name: 'AMD Radeon RX 7900 XTX', DriverVersion: '31.0.1', AdapterRAM: 4294967296 }
    ])
  );
  assert.equal(wmi.name, 'AMD Radeon RX 7900 XTX');
  assert.equal(wmi.vramTotalMb, 4096);
});

test('tasklist CSV parser detects active games and aggregates RAM hogs', () => {
  const csv = [
    '"VALORANT-Win64-Shipping.exe","4120","Console","1","3,450,880 K"',
    '"chrome.exe","812","Console","1","512,000 K"',
    '"chrome.exe","914","Console","1","768,000 K"'
  ].join('\n');
  const procs = parseTasklistCsv(csv);
  assert.equal(procs.length, 3);

  const matched = matchRunningGames(procs, [
    { id: 'valorant', name: 'Valorant', genre: 'Tactical FPS', processes: ['VALORANT-Win64-Shipping'] }
  ]);
  assert.equal(matched.length, 1);
  assert.equal(matched[0].id, 'valorant');

  const top = aggregateTopMemoryProcesses(procs, 5);
  assert.equal(top[0].name, 'VALORANT-Win64-Shipping');
  assert.equal(top[1].name, 'chrome');
  assert.equal(top[1].instances, 2);
});

test('summarizeLatencySamples computes min, avg, max, jitter, packet loss, and tier', () => {
  const summary = summarizeLatencySamples([
    { ok: true, latencyMs: 12 },
    { ok: true, latencyMs: 14 },
    { ok: true, latencyMs: 13 },
    { ok: true, latencyMs: 15 }
  ]);
  assert.equal(summary.minMs, 12);
  assert.equal(summary.maxMs, 15);
  assert.equal(summary.avgMs, 13.5);
  assert.equal(summary.jitterMs, 1.67);
  assert.equal(summary.packetLossPct, 0);
  assert.equal(summary.quality, 'Tournament');

  const offline = summarizeLatencySamples([{ ok: false, latencyMs: null }]);
  assert.equal(offline.quality, 'Offline');
  assert.equal(offline.packetLossPct, 100);
});
