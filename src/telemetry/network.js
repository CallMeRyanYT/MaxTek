'use strict';

const net = require('node:net');
const { roundTo } = require('../core/format');

function probeTcpLatency(host, port = 443, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const start = process.hrtime.bigint();
    const socket = new net.Socket();
    let settled = false;

    const done = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
      done({ ok: true, latencyMs: roundTo(elapsedMs, 2) });
    });
    socket.once('timeout', () => {
      done({ ok: false, latencyMs: null, error: 'timeout' });
    });
    socket.once('error', (err) => {
      done({ ok: false, latencyMs: null, error: err.code || err.message });
    });

    socket.connect(port, host);
  });
}

function summarizeLatencySamples(samples) {
  const total = samples.length;
  const okSamples = samples.filter((s) => s && s.ok && Number.isFinite(s.latencyMs)).map((s) => s.latencyMs);
  const lost = total - okSamples.length;
  const packetLossPct = total > 0 ? roundTo((lost / total) * 100, 1) : 100;

  if (okSamples.length === 0) {
    return {
      minMs: null,
      avgMs: null,
      maxMs: null,
      jitterMs: null,
      packetLossPct,
      quality: 'Offline'
    };
  }

  const minMs = roundTo(Math.min(...okSamples), 2);
  const maxMs = roundTo(Math.max(...okSamples), 2);
  const avgMs = roundTo(okSamples.reduce((a, b) => a + b, 0) / okSamples.length, 2);

  let jitterSum = 0;
  for (let i = 1; i < okSamples.length; i += 1) {
    jitterSum += Math.abs(okSamples[i] - okSamples[i - 1]);
  }
  const jitterMs = okSamples.length > 1 ? roundTo(jitterSum / (okSamples.length - 1), 2) : 0;

  let quality = 'Playable';
  if (packetLossPct > 5 || avgMs > 120 || jitterMs > 30) {
    quality = 'Degraded';
  } else if (packetLossPct === 0 && avgMs <= 30 && jitterMs <= 5) {
    quality = 'Tournament';
  } else if (packetLossPct === 0 && avgMs <= 60 && jitterMs <= 12) {
    quality = 'Competitive';
  }

  return { minMs, avgMs, maxMs, jitterMs, packetLossPct, quality };
}

async function benchmarkTarget(target, options = {}) {
  const count = Math.max(1, Math.min(10, Number(options.count) || 4));
  const timeoutMs = Number(options.timeoutMs) || 1500;
  const samples = [];
  for (let i = 0; i < count; i += 1) {
    const sample = await probeTcpLatency(target.host, target.port || 443, timeoutMs);
    samples.push(sample);
  }
  return {
    id: target.id || target.host,
    name: target.name || target.host,
    host: target.host,
    port: target.port || 443,
    region: target.region || 'Custom',
    timestamp: new Date().toISOString(),
    samples,
    ...summarizeLatencySamples(samples)
  };
}

async function benchmarkTargets(targets, options = {}) {
  const results = await Promise.all(targets.map((target) => benchmarkTarget(target, options)));
  const reachable = results.filter((r) => r.avgMs !== null);
  const bestTarget = reachable.sort((a, b) => a.avgMs - b.avgMs)[0] || null;
  return {
    timestamp: new Date().toISOString(),
    results,
    bestTarget: bestTarget ? { id: bestTarget.id, name: bestTarget.name, avgMs: bestTarget.avgMs, quality: bestTarget.quality } : null
  };
}

module.exports = {
  probeTcpLatency,
  summarizeLatencySamples,
  benchmarkTarget,
  benchmarkTargets
};
