'use strict';

const COLORS = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m'
};

function timestamp() {
  return new Date().toISOString().slice(11, 19);
}

function createLogger(scope = 'maxtek', options = {}) {
  const silent = Boolean(options.silent);
  const useColor = options.color !== false && process.stdout.isTTY;

  function emit(level, color, message, meta) {
    if (silent) return;
    const tag = `[${timestamp()}] [${scope}] ${level.toUpperCase()}`;
    const prefix = useColor ? `${COLORS[color] || ''}${tag}${COLORS.reset}` : tag;
    const suffix = meta !== undefined ? ` ${typeof meta === 'string' ? meta : JSON.stringify(meta)}` : '';
    const line = `${prefix} ${message}${suffix}`;
    if (level === 'error') {
      console.error(line);
    } else {
      console.log(line);
    }
  }

  return {
    info: (msg, meta) => emit('info', 'cyan', msg, meta),
    ok: (msg, meta) => emit('ok', 'green', msg, meta),
    warn: (msg, meta) => emit('warn', 'yellow', msg, meta),
    error: (msg, meta) => emit('error', 'red', msg, meta),
    event: (msg, meta) => emit('event', 'magenta', msg, meta)
  };
}

module.exports = { createLogger };
