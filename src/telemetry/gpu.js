'use strict';

const { execFile } = require('node:child_process');
const { roundTo } = require('../core/format');

function execFileAsync(command, args, timeout = 3000) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout, windowsHide: true }, (err, stdout) => {
      if (err) return reject(err);
      resolve(String(stdout || '').trim());
    });
  });
}

function parseNvidiaSmiCsv(output) {
  const lines = String(output || '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) return null;
  const parts = lines[0].split(',').map((s) => s.trim());
  if (parts.length < 5) return null;
  const [name, utilStr, tempStr, memUsedStr, memTotalStr, powerStr] = parts;
  const vramUsedMb = Number.parseFloat(memUsedStr) || 0;
  const vramTotalMb = Number.parseFloat(memTotalStr) || 0;
  return {
    source: 'nvidia-smi',
    name,
    usagePct: Number.isFinite(Number.parseFloat(utilStr)) ? roundTo(Number.parseFloat(utilStr), 1) : null,
    tempC: Number.isFinite(Number.parseFloat(tempStr)) ? roundTo(Number.parseFloat(tempStr), 1) : null,
    vramUsedMb: roundTo(vramUsedMb, 0),
    vramTotalMb: roundTo(vramTotalMb, 0),
    vramUsagePct: vramTotalMb > 0 ? roundTo((vramUsedMb / vramTotalMb) * 100, 1) : null,
    powerWatts: powerStr && Number.isFinite(Number.parseFloat(powerStr)) ? roundTo(Number.parseFloat(powerStr), 1) : null
  };
}

function parseCimGpuJson(output) {
  if (!output) return null;
  const parsed = JSON.parse(output);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const valid = list.filter((item) => item && item.Name);
  if (valid.length === 0) return null;
  // Prefer discrete NVIDIA/AMD/Intel Arc over generic display adapters
  const preferred =
    valid.find((g) => /nvidia|geforce|rtx|gtx|radeon|rx\s?\d|arc/i.test(g.Name)) ||
    valid[0];
  const adapterRamBytes = Number(preferred.AdapterRAM) || 0;
  return {
    source: 'wmi-cim',
    name: String(preferred.Name).trim(),
    driverVersion: preferred.DriverVersion ? String(preferred.DriverVersion).trim() : null,
    usagePct: null,
    tempC: null,
    vramUsedMb: null,
    vramTotalMb: adapterRamBytes > 0 ? roundTo(adapterRamBytes / (1024 * 1024), 0) : null,
    vramUsagePct: null,
    powerWatts: null
  };
}

class GpuTelemetry {
  constructor() {
    this.cachedStatic = null;
    this.nvidiaAvailable = null;
  }

  async probe() {
    if (this.nvidiaAvailable !== false) {
      try {
        const out = await execFileAsync(
          'nvidia-smi',
          [
            '--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw',
            '--format=csv,noheader,nounits'
          ],
          2500
        );
        const parsed = parseNvidiaSmiCsv(out);
        if (parsed) {
          this.nvidiaAvailable = true;
          return parsed;
        }
      } catch {
        this.nvidiaAvailable = false;
      }
    }

    if (this.cachedStatic) {
      return this.cachedStatic;
    }

    if (process.platform === 'win32') {
      try {
        const out = await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            'Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,AdapterRAM | ConvertTo-Json -Compress'
          ],
          4000
        );
        const parsed = parseCimGpuJson(out);
        if (parsed) {
          this.cachedStatic = parsed;
          return parsed;
        }
      } catch {
        // Ignore WMI failure
      }
    }

    return {
      source: 'unavailable',
      name: 'GPU probe unavailable',
      usagePct: null,
      tempC: null,
      vramUsedMb: null,
      vramTotalMb: null,
      vramUsagePct: null,
      powerWatts: null
    };
  }
}

module.exports = {
  GpuTelemetry,
  parseNvidiaSmiCsv,
  parseCimGpuJson
};
