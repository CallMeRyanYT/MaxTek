# MaxTek Architecture

MaxTek is designed as a modular, zero-dependency local application split into clean, isolated layers — with both a native Node.js backend (`src/`) and an optional standalone `.NET 10` WinForms + WebView2 desktop host (`desktop/MaxTek.Desktop/`) sharing the same `public/` UI.

```text
+-----------------------------------------------------------------------+
|                Local Esports HUD (public/index.html)                  |
|  Match & K/D Tracker | Aim & Speed Lab | Sens/Xhair | Ping & Backups  |
+----------------------------------+------------------------------------+
                                   | HTTP REST + SSE (/api/telemetry/stream)
+----------------------------------v------------------------------------+
|       Local HTTP Server (src/server/ or EmbeddedServer.cs)            |
|             Core REST API + Optional Local Plugin Loader              |
+------------+---------------------+--------------------+---------------+
             |                     |                    |
+------------v--------+  +---------v---------+  +-------v---------------+
| Hardware Collectors |  |  Gaming Utilities |  | Local JSON Data Store |
| - CPU / RAM delta   |  | - matches.js      |  | - matches.json        |
| - GPU (NVML / WMI)  |  | - aimlab.js       |  | - aim-bests.json      |
| - Active games/RAM  |  | - sensitivity.js  |  | - sensitivity.json    |
| - TCP ping / jitter |  | - crosshair.js    |  | - crosshairs.json     |
| - Readiness audit   |  | - config-vault.js |  | - vault/ (SHA-256)    |
+---------------------+  +-------------------+  +-----------------------+
```

## Local-First Design

1. **100% Localhost Binding:** Both the Node.js server and the desktop host bind exclusively to `127.0.0.1`.
2. **Local JSON Persistence:** Match history, Aim Lab personal bests, sensitivity profiles, crosshair presets, and config vault backups are stored purely locally (`data/` in Node mode or `%LOCALAPPDATA%\MaxTek\data\` in desktop mode).
3. **Quiet UX by Default:** No intrusive background toast spam or desktop tray alert balloons by default.

## Optional Local Plugin Loader

At startup, MaxTek checks `%APPDATA%/MaxTek/plugins/` (overridable via `MAXTEK_PLUGINS_DIR`). If the directory does not exist or is empty, the core app runs normally with zero errors.

Each plugin lives in its own subdirectory with a `plugin.json` manifest:

```json
{
  "id": "my-plugin",
  "name": "My Local Plugin",
  "version": "1.0.0",
  "backend": {
    "nodeEntry": "backend/index.js",
    "bridgeEntry": "backend/bridge.js"
  },
  "frontend": {
    "styles": ["frontend/plugin.css"],
    "scripts": ["frontend/plugin.js"]
  }
}
```

Loaded plugins receive scoped routes under `/api/plugins/<id>/*`, static asset serving under `/plugins/<id>/*`, and access to `window.MaxTekHost` in the browser.
