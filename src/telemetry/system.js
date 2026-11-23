'use strict';

const os = require('node:os');
const { roundTo } = require('../core/format');

function captureCpuTotals() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total, count: cpus.length, model: cpus[0] ? cpus[0].model.trim() : 'Unknown CPU', speedMhz: cpus[0] ? cpus[0].speed : 0 };
}

function computeCpuDeltaPercent(prev, curr) {
  if (!prev || !curr) return 0;
  const totalDelta = curr.total - prev.total;
  const idleDelta = curr.idle - prev.idle;
  if (totalDelta <= 0) return 0;
  const busy = Math.max(0, totalDelta - idleDelta);
  return roundTo((busy / totalDelta) * 100, 1);
}

class SystemTelemetry {
  constructor() {
    this.prevCpu = captureCpuTotals();
  }

  sample() {
    const currCpu = captureCpuTotals();
    const cpuUsagePct = computeCpuDeltaPercent(this.prevCpu, currCpu);
    this.prevCpu = currCpu;

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = Math.max(0, totalMem - freeMem);
    const memUsagePct = totalMem > 0 ? roundTo((usedMem / totalMem) * 100, 1) : 0;

    return {
      timestamp: new Date().toISOString(),
      hostname: os.hostname(),
      platform: os.platform(),
      release: os.release(),
      arch: os.arch(),
      uptimeSec: Math.floor(os.uptime()),
      cpu: {
        model: currCpu.model,
        cores: currCpu.count,
        speedMhz: currCpu.speedMhz,
        usagePct: cpuUsagePct
      },
      memory: {
        totalBytes: totalMem,
        usedBytes: usedMem,
        freeBytes: freeMem,
        usagePct: memUsagePct
      }
    };
  }
}

module.exports = {
  SystemTelemetry,
  captureCpuTotals,
  computeCpuDeltaPercent
};
