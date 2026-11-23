'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig, loadGamesRegistry } = require('../src/core/config');
const { resolveSafePath } = require('../src/core/plugin-loader');
const { createMaxTekServer } = require('../src/server/server');

test('resolveSafePath prevents path traversal outside plugin directory', () => {
  const base = path.resolve(os.tmpdir(), 'maxtek-safe-check');
  assert.equal(resolveSafePath(base, '../secret.txt'), null);
  assert.equal(resolveSafePath(base, 'frontend/../../secret.txt'), null);
  assert.ok(resolveSafePath(base, 'frontend/plugin.js').startsWith(base));
});

test('optional plugin loader mounts valid plugins and skips broken folders cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxtek-plug-'));
  try {
    fs.cpSync(path.resolve(__dirname, '..', 'public'), path.join(tmpDir, 'public'), { recursive: true });
    const pluginsDir = path.join(tmpDir, 'plugins');
    const demoDir = path.join(pluginsDir, 'demo-ext');
    fs.mkdirSync(path.join(demoDir, 'backend'), { recursive: true });
    fs.mkdirSync(path.join(demoDir, 'frontend'), { recursive: true });
    fs.mkdirSync(path.join(pluginsDir, 'broken-ext'), { recursive: true });

    // Broken manifest should be skipped without throwing
    fs.writeFileSync(path.join(pluginsDir, 'broken-ext', 'plugin.json'), '{ invalid json', 'utf8');

    // Valid sample plugin
    fs.writeFileSync(
      path.join(demoDir, 'plugin.json'),
      JSON.stringify({
        id: 'demo-ext',
        name: 'Demo Extension',
        version: '1.2.3',
        backend: { nodeEntry: 'backend/index.js' },
        frontend: { styles: ['frontend/demo.css'], scripts: ['frontend/demo.js'] }
      }),
      'utf8'
    );
    fs.writeFileSync(path.join(demoDir, 'frontend', 'demo.css'), 'body.demo { color: red; }\n', 'utf8');
    fs.writeFileSync(path.join(demoDir, 'frontend', 'demo.js'), 'window.__DEMO_LOADED = true;\n', 'utf8');
    fs.writeFileSync(
      path.join(demoDir, 'backend', 'index.js'),
      `module.exports = {
        register({ router, sendJson }) {
          router.get('/ping', ({ res }) => sendJson(res, 200, { pong: true }));
          return () => {};
        }
      };`,
      'utf8'
    );

    const baseConfig = loadConfig();
    const games = loadGamesRegistry();
    const config = {
      ...baseConfig,
      rootDir: tmpDir,
      dataDir: path.join(tmpDir, 'data'),
      vaultDir: path.join(tmpDir, 'data', 'vault'),
      pluginsDir,
      telemetry: { ...baseConfig.telemetry, gpuProbeEnabled: false }
    };

    const app = createMaxTekServer({ config, games, silent: true });
    const { url } = await app.start(0);

    try {
      const pluginsRes = await fetch(`${url}/api/plugins`).then((r) => r.json());
      assert.equal(pluginsRes.plugins.length, 1);
      assert.equal(pluginsRes.plugins[0].id, 'demo-ext');
      assert.deepEqual(pluginsRes.plugins[0].styles, ['/plugins/demo-ext/frontend/demo.css']);
      assert.deepEqual(pluginsRes.plugins[0].scripts, ['/plugins/demo-ext/frontend/demo.js']);

      const apiRes = await fetch(`${url}/api/plugins/demo-ext/ping`).then((r) => r.json());
      assert.equal(apiRes.pong, true);

      const cssRes = await fetch(`${url}/plugins/demo-ext/frontend/demo.css`).then((r) => r.text());
      assert.match(cssRes, /body\.demo/);

      const traversalResp = await fetch(`${url}/plugins/demo-ext/../../package.json`);
      assert.equal(traversalResp.status, 404);
    } finally {
      await app.stop();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
