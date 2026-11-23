'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error('Request body exceeds 1 MB limit.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON payload.'));
      }
    });
    req.on('error', reject);
  });
}

function sendStaticFile(fullPath, res) {
  const ext = path.extname(fullPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const data = fs.readFileSync(fullPath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': data.length,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'no-store'
  });
  res.end(data);
  return true;
}

function serveStaticFile(reqPath, publicDir, res) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const decoded = decodeURIComponent(cleanPath.split('?')[0]);
  const resolvedRoot = path.resolve(publicDir);
  const fullPath = path.resolve(resolvedRoot, `.${decoded}`);

  if (fullPath !== resolvedRoot && !fullPath.startsWith(resolvedRoot + path.sep)) {
    sendJson(res, 403, { error: 'Forbidden path.' });
    return true;
  }
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return false;
  }

  return sendStaticFile(fullPath, res);
}

class Router {
  constructor() {
    this.routes = [];
    this.pluginAssetResolver = null;
  }

  setPluginAssetResolver(fn) {
    this.pluginAssetResolver = fn;
  }

  add(method, pathname, handler) {
    this.routes.push({ method: method.toUpperCase(), pathname, handler });
  }

  get(pathname, handler) {
    this.add('GET', pathname, handler);
  }

  post(pathname, handler) {
    this.add('POST', pathname, handler);
  }

  delete(pathname, handler) {
    this.add('DELETE', pathname, handler);
  }

  async handle(req, res, publicDir) {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    for (const route of this.routes) {
      if (route.method === method && route.pathname === pathname) {
        try {
          const body = method === 'POST' || method === 'PUT' || method === 'DELETE' ? await readJsonBody(req) : {};
          await route.handler({ req, res, url, query: url.searchParams, body });
        } catch (err) {
          if (!res.headersSent) {
            sendJson(res, 400, { error: err.message || 'Request failed.' });
          }
        }
        return;
      }
    }

    if (method === 'GET' && pathname.startsWith('/plugins/') && typeof this.pluginAssetResolver === 'function') {
      const rest = decodeURIComponent(pathname.slice('/plugins/'.length));
      const slashIdx = rest.indexOf('/');
      if (slashIdx > 0) {
        const pluginId = rest.slice(0, slashIdx);
        const relPath = rest.slice(slashIdx + 1);
        const fullPath = this.pluginAssetResolver(pluginId, relPath);
        if (fullPath) {
          sendStaticFile(fullPath, res);
          return;
        }
      }
    }

    if (method === 'GET' && publicDir && serveStaticFile(pathname, publicDir, res)) {
      return;
    }

    sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
  }
}

module.exports = {
  Router,
  sendJson,
  readJsonBody,
  serveStaticFile,
  sendStaticFile
};
