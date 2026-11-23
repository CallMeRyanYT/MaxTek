# Local Telemetry & Hardware Checkup Spec

All telemetry collectors run strictly locally in memory and power the **Hardware & Game Checkup** summary card and header active-game status pill. No telemetry data is transmitted externally or logged to Git by the core app.

## Collectors

- **CPU & Memory (`src/telemetry/system.js` / `NativeTelemetry.cs`):** Computes real-time CPU load deltas and physical RAM usage with minimal overhead.
- **GPU (`src/telemetry/gpu.js` / `NativeTelemetry.cs`):** Queries `nvidia-smi` CSV when available (utilization %, temperature °C, VRAM used/total) and falls back to cached Windows `Win32_VideoController` CIM metadata on AMD/Intel GPUs.
- **Active Game & RAM Monitor (`src/telemetry/processes.js` / `NativeTelemetry.cs`):** Matches running process names against `config/games.json` (22 supported games) and aggregates top memory consumers.
- **Latency & Jitter (`src/telemetry/network.js` / `NativeTelemetry.cs`):** Measures real TCP connect handshakes, computing `min`, `avg`, `max`, inter-sample jitter, packet loss %, and connection rating.

## Gaming Readiness Checkup

The on-demand **Run Checkup** (`POST /api/audit` or `npm run audit`) performs a read-only local diagnostic scored 0–100 (`S`–`D`):

1. **Windows Power Plan:** Checks `powercfg /getactivescheme` for High/Ultimate Performance modes.
2. **Memory Headroom:** Evaluates free physical RAM and utilization %.
3. **CPU Idle Headroom:** Flags high background CPU contention.
4. **Background Browser / Overlay Footprint:** Identifies browsers or overlays using over 1 GB RAM.
5. **Edge Latency:** Runs a quick TCP latency probe to verify responsive routing.
