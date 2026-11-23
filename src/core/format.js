'use strict';

const SPARK_BARS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0s';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const parts = [];
  if (hrs > 0) parts.push(`${hrs}h`);
  if (mins > 0 || hrs > 0) parts.push(`${mins}m`);
  parts.push(`${secs}s`);
  return parts.join(' ');
}

function formatMs(ms) {
  if (!Number.isFinite(ms)) return 'n/a';
  return `${ms.toFixed(1)} ms`;
}

function formatPercent(ratioOrPct, isRatio = false) {
  if (!Number.isFinite(ratioOrPct)) return '0.0%';
  const pct = isRatio ? ratioOrPct * 100 : ratioOrPct;
  return `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
}

function sparkline(values) {
  if (!Array.isArray(values) || values.length === 0) return '';
  const nums = values.filter((n) => Number.isFinite(n));
  if (nums.length === 0) return '';
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = max - min || 1;
  return nums
    .map((v) => {
      const idx = Math.round(((v - min) / span) * (SPARK_BARS.length - 1));
      return SPARK_BARS[Math.max(0, Math.min(SPARK_BARS.length - 1, idx))];
    })
    .join('');
}

function roundTo(num, decimals = 2) {
  if (!Number.isFinite(num)) return 0;
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

function formatLocalDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatLocalMidnightIso(date = new Date()) {
  const d = date instanceof Date ? new Date(date.getFullYear(), date.getMonth(), date.getDate()) : new Date(date);
  const datePart = formatLocalDate(d);
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const offH = String(Math.floor(absMin / 60)).padStart(2, '0');
  const offM = String(absMin % 60).padStart(2, '0');
  return `${datePart}T00:00:00${sign}${offH}:${offM}`;
}

module.exports = {
  formatBytes,
  formatDuration,
  formatMs,
  formatPercent,
  sparkline,
  roundTo,
  formatLocalDate,
  formatLocalMidnightIso
};
