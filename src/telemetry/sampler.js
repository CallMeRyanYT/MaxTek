'use strict';

const { EventEmitter } = require('node:events');
const { SystemTelemetry } = require('./system');
const { GpuTelemetry } = require('./gpu');
const { detectGameActivity } = require('./processes');
const { probeTcpLatency } = require('./network');

class TelemetrySampler extends EventEmitter {
  constructor(config, gamesRegistry) {
    super();
    this.config = config;
    this.gamesRegistry = gamesRegistry || [];
    this.system = new SystemTelemetry();
    this.gpu = new GpuTelemetry();
    this.history = [];
    this.latest = null;
    this.timer = null;
    this.tickCount = 0;
    this.lastGpu = null;
    this.lastActivity = { totalProcesses: 0, activeGames: [], primaryGame: null, topProcesses: [] };
    this.lastPingMs = null;
    this.polling = false;
  }

  async sampleOnce() {
    if (this.polling) return this.latest;
    this.polling = true;
    try {
      const sys = this.system.sample();
      const shouldProbeHeavy = this.tickCount % 3 === 0 || !this.lastGpu;
      this.tickCount += 1;

      if (shouldProbeHeavy) {
        const primaryNetTarget = (this.config.network && this.config.network.targets && this.config.network.targets[0]) || {
          host: '1.1.1.1',
          port: 443
        };
        const [gpuData, activityData, pingProbe] = await Promise.all([
          this.config.telemetry.gpuProbeEnabled !== false ? this.gpu.probe() : Promise.resolve(null),
          detectGameActivity(this.gamesRegistry),
          probeTcpLatency(primaryNetTarget.host, primaryNetTarget.port || 443, 1200)
        ]);
        this.lastGpu = gpuData;
        this.lastActivity = activityData;
        this.lastPingMs = pingProbe.ok ? pingProbe.latencyMs : null;
      }

      const snapshot = {
        timestamp: sys.timestamp,
        system: sys,
        gpu: this.lastGpu,
        activity: this.lastActivity,
        quickPingMs: this.lastPingMs
      };

      this.latest = snapshot;
      this.history.push({
        timestamp: snapshot.timestamp,
        cpuPct: sys.cpu.usagePct,
        memPct: sys.memory.usagePct,
        gpuPct: this.lastGpu ? this.lastGpu.usagePct : null,
        gpuTempC: this.lastGpu ? this.lastGpu.tempC : null,
        pingMs: this.lastPingMs,
        activeGame: this.lastActivity.primaryGame ? this.lastActivity.primaryGame.name : null
      });

      const limit = (this.config.telemetry && this.config.telemetry.historyLimit) || 120;
      if (this.history.length > limit) {
        this.history.splice(0, this.history.length - limit);
      }

      this.emit('sample', snapshot);
      return snapshot;
    } finally {
      this.polling = false;
    }
  }

  start() {
    if (this.timer) return;
    const intervalMs = Math.max(1000, (this.config.telemetry && this.config.telemetry.pollIntervalMs) || 2000);
    this.sampleOnce();
    this.timer = setInterval(() => {
      this.sampleOnce();
    }, intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getHistory() {
    return this.history.slice();
  }
}

module.exports = { TelemetrySampler };
