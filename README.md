# MaxTek // Gaming Hub

**100% Local Windows Gaming Hub — Match & K/D Tracker, Hardware & Game Checkup, Aim & Speed Lab, 22-Game Sensitivity Converter, Crosshair Maker, Ping Checker, and Config Backup Vault.**

Built on native Node.js (`>= 20`) with zero external npm dependencies, plus an optional standalone `.NET 10` Windows desktop app (`MaxTek.exe` with embedded Edge WebView2), MaxTek runs completely offline/locally on your machine with local JSON storage and quiet UX defaults.

---

## Key Features

- **Match & K/D Tracker (Default Landing Tab)**
  - Log matches with Game, Result (`WIN` / `LOSS` / `DRAW`), Score, Kills/Deaths/Assists, and optional map/mode notes into local JSON storage.
  - Live Win Rate %, Average K/D, Best K/D, current streak, recent match history table, and instant per-game filtering.
- **Hardware & Game Checkup (Local-Only Summary)**
  - Real-time local CPU, RAM, GPU (`nvidia-smi` with Windows WMI fallback), and quick edge ping snapshot, plus active running game detection across 22 popular PC titles.
  - Top RAM apps monitor and one-click Windows Gaming Readiness Checkup (power plan, RAM/CPU headroom, heavy background overlays, edge latency).
- **Aim & Speed Lab**
  - **Target Aim Trainer (30s)** — 3-target Canvas flick arena with accuracy %, targets/sec, streak tracking, and esports ranks (`Bronze` → `Radiant`).
  - **Reaction Speed Test (5 Rounds)** — millisecond precision benchmark with false-start protection.
  - **Mouse Speed (Hz) & Click Speed (CPS)** — measures live pointer polling Hz and clicks per second.
  - Personal bests and ranks are saved locally on your PC.
- **22-Game Sensitivity Converter & Crosshair Maker**
  - Exact yaw-based `cm/360°`, `in/360°`, and `eDPI` conversion matrix across 22 popular titles (`Valorant`, `CS2`, `Apex Legends`, `Fortnite`, `Overwatch 2`, `R6 Siege`, `Marvel Rivals`, `Rust`, `Deadlock`, and more).
  - Visual crosshair studio with live CS2 console string export and local preset library.
- **Ping & Backups**
  - Game server TCP latency, jitter, packet loss %, and connection rating (`Tournament`, `Competitive`, `Playable`, `Degraded`).
  - Local SHA-256 game config backup safe (`.cfg`, `.ini`, `.json`, etc.) with revision tracking and one-click restore.
- **Optional Local Plugin Loader**
  - Checks `%APPDATA%/MaxTek/plugins/` at startup for user-installed local extensions. If the folder is missing or empty, MaxTek runs cleanly with zero errors.

---

## Quick Start

### Option 1: Node.js Local Web App & CLI

```bash
# Start the local Gaming Hub web UI (http://127.0.0.1:7777)
npm start

# Run a local Hardware & Game Readiness Checkup
npm run audit

# Run a live server ping & jitter test
npm run ping

# Convert sensitivity across all 22 games
node src/cli.js sens valorant 0.35 800

# Back up a game config file into the local SHA-256 vault
node src/cli.js backup cs2 "C:\path\to\autoexec.cfg"

# View your local Match & K/D summary
node src/cli.js matches
```

### Option 2: Standalone Windows Desktop App (`MaxTek.exe`)

Build a self-contained single-file Windows executable using `.NET 10` SDK:

```powershell
# Compile dist\MaxTek.exe
npm run build:exe

# Launch MaxTek.exe
.\dist\MaxTek.exe
```

- Embeds the full Neon Red Gaming Hub inside Edge WebView2 with dark titlebar and system tray support (`MaxTek // Gaming Hub`).
- Quiet by default: tray alert balloons are disabled unless explicitly enabled in local settings.

---

## Running Tests

MaxTek uses Node's built-in `node:test` runner with zero external test dependencies:

```bash
npm test
```

---

## Documentation

- [Architecture & Local Plugin Loader](docs/ARCHITECTURE.md)
- [Supported Games & Sensitivity Yaw Reference](docs/GAMES.md)
- [Local Telemetry & Checkup Spec](docs/TELEMETRY.md)

## License

MIT — see [LICENSE](LICENSE).
