window.MaxTekHardwareView = (function () {
  function fmtGb(bytes) {
    return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  }

  function fmtUptime(sec) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return `${h}h ${m}m`;
  }

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function renderSnapshot(snap) {
    if (!snap || !snap.system) return;
    const { system, gpu, activity, quickPingMs } = snap;

    const cpuEl = document.getElementById('hw-cpu');
    if (cpuEl) {
      cpuEl.textContent = `${system.cpu.usagePct.toFixed(1)}%`;
      document.getElementById('hw-cpu-meta').textContent = `${system.cpu.cores} threads · ${system.cpu.model}`;
      document.getElementById('hw-cpu-bar').style.width = `${Math.min(100, system.cpu.usagePct)}%`;
    }

    const memEl = document.getElementById('hw-mem');
    if (memEl) {
      memEl.textContent = `${system.memory.usagePct.toFixed(1)}%`;
      document.getElementById('hw-mem-meta').textContent = `${fmtGb(system.memory.usedBytes)} / ${fmtGb(system.memory.totalBytes)}`;
      document.getElementById('hw-mem-bar').style.width = `${Math.min(100, system.memory.usagePct)}%`;
    }

    const gpuEl = document.getElementById('hw-gpu');
    if (gpuEl) {
      if (gpu && gpu.usagePct !== null && gpu.usagePct !== undefined) {
        gpuEl.textContent = `${gpu.usagePct}%`;
        document.getElementById('hw-gpu-meta').textContent =
          `${gpu.name} · ${gpu.tempC ?? '--'}°C · ${gpu.vramUsedMb ?? 0}/${gpu.vramTotalMb ?? 0} MB`;
        document.getElementById('hw-gpu-bar').style.width = `${Math.min(100, gpu.usagePct)}%`;
      } else if (gpu && gpu.name) {
        gpuEl.textContent = 'READY';
        document.getElementById('hw-gpu-meta').textContent =
          `${gpu.name}${gpu.vramTotalMb ? ` · ${gpu.vramTotalMb} MB VRAM` : ''}`;
        document.getElementById('hw-gpu-bar').style.width = '25%';
      }
    }

    const pingEl = document.getElementById('hw-ping');
    if (pingEl) {
      pingEl.textContent = quickPingMs !== null && quickPingMs !== undefined ? `${quickPingMs} ms` : 'N/A';
      document.getElementById('hw-ping-bar').style.width =
        quickPingMs !== null && quickPingMs !== undefined ? `${Math.min(100, (quickPingMs / 120) * 100)}%` : '0%';
    }

    const uptimeLine = document.getElementById('hw-uptime-line');
    if (uptimeLine) {
      uptimeLine.textContent = `System uptime: ${fmtUptime(system.uptimeSec)} · Local hardware snapshot`;
    }

    const gamePillLabel = document.getElementById('active-game-label');
    const gameDot = document.getElementById('active-game-dot');
    if (gamePillLabel && gameDot) {
      if (activity && activity.primaryGame) {
        gamePillLabel.textContent = `Playing: ${activity.primaryGame.name}`;
        gameDot.className = 'dot dot-live';
      } else {
        gamePillLabel.textContent = 'Chilling on Desktop';
        gameDot.className = 'dot dot-idle';
      }
    }

    if (activity) {
      const procTotal = document.getElementById('proc-total');
      if (procTotal) procTotal.textContent = `${activity.totalProcesses} apps running`;
      const tbody = document.getElementById('top-processes-body');
      if (tbody) {
        tbody.innerHTML = (activity.topProcesses || [])
          .slice(0, 6)
          .map((p) => `<tr><td>${escHtml(p.name)}</td><td>${p.instances}</td><td>${p.memMb} MB</td></tr>`)
          .join('');
      }
    }
  }

  async function init() {
    try {
      const initial = await window.MaxTekApi.get('/api/telemetry/live');
      if (initial && initial.latest) renderSnapshot(initial.latest);
    } catch {}

    const auditBtn = document.getElementById('run-audit-btn');
    if (auditBtn) {
      auditBtn.addEventListener('click', async () => {
        auditBtn.disabled = true;
        auditBtn.textContent = 'Checking...';
        try {
          const { audit } = await window.MaxTekApi.post('/api/audit', { includeNetwork: true });
          const container = document.getElementById('audit-output');
          container.innerHTML =
            `<div class="mini-stats" style="margin-top:0;margin-bottom:8px;">
              <div><span>Readiness Score</span><strong>${audit.score} / 100</strong></div>
              <div><span>Grade</span><strong>${escHtml(audit.grade)}</strong></div>
              <div><span>Power Plan</span><strong>${escHtml(audit.powerPlan)}</strong></div>
            </div>` +
            (audit.checks || [])
              .map((c) => `<div class="audit-item ${escHtml(c.status)}"><strong>${escHtml(c.title)}</strong><br/><span class="muted">${escHtml(c.detail)}</span></div>`)
              .join('');
          window.MaxTekApi.toast(`Checkup complete: Grade ${audit.grade} (${audit.score}/100).`);
        } catch (err) {
          window.MaxTekApi.toast(err.message, true);
        } finally {
          auditBtn.disabled = false;
          auditBtn.textContent = 'Run Checkup';
        }
      });
    }
  }

  return { init, renderSnapshot };
})();
