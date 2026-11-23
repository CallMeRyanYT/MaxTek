'use strict';

const path = require('node:path');
const { readJson, writeJsonAtomic } = require('../core/storage');

const DEFAULT_PRESETS = [
  {
    id: 'neon-crimson-classic',
    name: 'Neon Crimson Classic',
    color: '#ff1744',
    length: 5,
    thickness: 2,
    gap: 3,
    centerDot: false,
    outline: true,
    opacity: 0.95
  },
  {
    id: 'precision-dot-green',
    name: 'Precision Headshot Dot',
    color: '#39ff14',
    length: 0,
    thickness: 3,
    gap: 0,
    centerDot: true,
    outline: true,
    opacity: 1
  },
  {
    id: 'tactical-white-tight',
    name: 'Tactical White Tight',
    color: '#ffffff',
    length: 4,
    thickness: 1.5,
    gap: 2,
    centerDot: false,
    outline: true,
    opacity: 0.9
  }
];

function clamp(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function normalizeCrosshair(input) {
  const name = String(input.name || 'Custom Crosshair').trim().slice(0, 48) || 'Custom Crosshair';
  const id =
    String(input.id || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')) ||
    `crosshair-${Date.now()}`;
  const color = /^#[0-9a-fA-F]{6}$/.test(String(input.color || '')) ? String(input.color) : '#ff1744';

  return {
    id,
    name,
    color,
    length: clamp(input.length, 0, 20, 4),
    thickness: clamp(input.thickness, 1, 8, 2),
    gap: clamp(input.gap, -4, 20, 3),
    centerDot: Boolean(input.centerDot),
    outline: input.outline !== false,
    opacity: clamp(input.opacity, 0.2, 1, 0.95),
    updatedAt: new Date().toISOString()
  };
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16)
  };
}

function toCs2ConsoleString(preset) {
  const { r, g, b } = hexToRgb(preset.color);
  const alpha = Math.round(preset.opacity * 255);
  return [
    `cl_crosshairsize ${preset.length}`,
    `cl_crosshairthickness ${preset.thickness}`,
    `cl_crosshairgap ${preset.gap - 3}`,
    `cl_crosshairdot ${preset.centerDot ? 1 : 0}`,
    `cl_crosshair_drawoutline ${preset.outline ? 1 : 0}`,
    'cl_crosshaircolor 5',
    `cl_crosshaircolor_r ${r}`,
    `cl_crosshaircolor_g ${g}`,
    `cl_crosshaircolor_b ${b}`,
    `cl_crosshairalpha ${alpha}`
  ].join('; ');
}

function getPresetsFilePath(dataDir) {
  return path.join(dataDir, 'crosshairs.json');
}

function loadCrosshairPresets(dataDir) {
  const filePath = getPresetsFilePath(dataDir);
  const stored = readJson(filePath, null);
  if (Array.isArray(stored) && stored.length > 0) {
    return stored.map((p) => ({ ...p, cs2Command: toCs2ConsoleString(p) }));
  }
  return DEFAULT_PRESETS.map((p) => ({ ...p, cs2Command: toCs2ConsoleString(p) }));
}

function saveCrosshairPreset(dataDir, input) {
  const filePath = getPresetsFilePath(dataDir);
  const existing = readJson(filePath, DEFAULT_PRESETS.slice());
  const normalized = normalizeCrosshair(input);
  const idx = existing.findIndex((p) => p.id === normalized.id);
  if (idx >= 0) {
    existing[idx] = normalized;
  } else {
    existing.push(normalized);
  }
  writeJsonAtomic(filePath, existing);
  return {
    preset: { ...normalized, cs2Command: toCs2ConsoleString(normalized) },
    filePath
  };
}

module.exports = {
  DEFAULT_PRESETS,
  normalizeCrosshair,
  toCs2ConsoleString,
  loadCrosshairPresets,
  saveCrosshairPreset
};
