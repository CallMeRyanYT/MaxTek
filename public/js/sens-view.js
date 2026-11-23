window.MaxTekSensView = (function () {
  function getCurrentCrosshair() {
    return {
      name: document.getElementById('xhair-name').value.trim() || 'Custom Crosshair',
      color: document.getElementById('xhair-color').value,
      length: Number(document.getElementById('xhair-length').value),
      thickness: Number(document.getElementById('xhair-thickness').value),
      gap: Number(document.getElementById('xhair-gap').value),
      centerDot: document.getElementById('xhair-dot').checked,
      outline: document.getElementById('xhair-outline').checked,
      opacity: 0.95
    };
  }

  function renderCrosshairCanvas() {
    const cfg = getCurrentCrosshair();
    document.getElementById('xhair-length-val').textContent = String(cfg.length);
    document.getElementById('xhair-thickness-val').textContent = String(cfg.thickness);
    document.getElementById('xhair-gap-val').textContent = String(cfg.gap);

    const canvas = document.getElementById('crosshair-canvas');
    const ctx = canvas.getContext('2d');
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    grad.addColorStop(0, '#1c0910');
    grad.addColorStop(0.5, '#2b0e18');
    grad.addColorStop(1, '#12060a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 34, 0, Math.PI * 2);
    ctx.stroke();

    const len = cfg.length * 3;
    const thick = cfg.thickness * 2;
    const gap = cfg.gap * 2;

    const drawRect = (x, y, w, h) => {
      if (cfg.outline) {
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
      }
      ctx.fillStyle = cfg.color;
      ctx.fillRect(x, y, w, h);
    };

    if (len > 0) {
      drawRect(cx - gap - len, cy - thick / 2, len, thick);
      drawRect(cx + gap, cy - thick / 2, len, thick);
      drawRect(cx - thick / 2, cy - gap - len, thick, len);
      drawRect(cx - thick / 2, cy + gap, thick, len);
    }

    if (cfg.centerDot) {
      drawRect(cx - thick / 2, cy - thick / 2, thick, thick);
    }

    const r = Number.parseInt(cfg.color.slice(1, 3), 16);
    const g = Number.parseInt(cfg.color.slice(3, 5), 16);
    const b = Number.parseInt(cfg.color.slice(5, 7), 16);
    document.getElementById('xhair-cs2-output').textContent =
      `cl_crosshairsize ${cfg.length}; cl_crosshairthickness ${cfg.thickness}; cl_crosshairgap ${cfg.gap - 3}; cl_crosshairdot ${cfg.centerDot ? 1 : 0}; cl_crosshair_drawoutline ${cfg.outline ? 1 : 0}; cl_crosshaircolor 5; cl_crosshaircolor_r ${r}; cl_crosshaircolor_g ${g}; cl_crosshaircolor_b ${b}`;
  }

  async function refreshSens(saveProfile = false) {
    const fromGameId = document.getElementById('sens-game').value;
    const sensitivity = Number(document.getElementById('sens-value').value);
    const dpi = Number(document.getElementById('sens-dpi').value);
    if (!fromGameId || !sensitivity || !dpi) return;

    try {
      const data = await window.MaxTekApi.post('/api/sens/convert', {
        fromGameId,
        sensitivity,
        dpi,
        saveProfile
      });
      document.getElementById('sens-cm360').textContent = `${data.source.cmPer360} cm`;
      document.getElementById('sens-edpi').textContent = String(data.source.edpi);
      document.getElementById('sens-style').textContent = data.source.style;
      document.getElementById('sens-table-body').innerHTML = data.conversions
        .map(
          (row) => `<tr>
            <td><strong>${row.gameName}</strong></td>
            <td class="muted">${row.genre}</td>
            <td><code>${row.sensitivity}</code></td>
            <td>${row.edpi}</td>
          </tr>`
        )
        .join('');
      if (saveProfile) {
        window.MaxTekApi.toast(`Sensitivity profile (${data.source.cmPer360} cm/360°) saved locally.`);
      }
    } catch (err) {
      window.MaxTekApi.toast(err.message, true);
    }
  }

  async function loadPresets() {
    const { presets } = await window.MaxTekApi.get('/api/crosshairs');
    const container = document.getElementById('xhair-presets-list');
    container.innerHTML = '';
    for (const preset of presets) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = preset.name;
      btn.addEventListener('click', () => {
        document.getElementById('xhair-name').value = preset.name;
        document.getElementById('xhair-color').value = preset.color;
        document.getElementById('xhair-length').value = preset.length;
        document.getElementById('xhair-thickness').value = preset.thickness;
        document.getElementById('xhair-gap').value = preset.gap;
        document.getElementById('xhair-dot').checked = Boolean(preset.centerDot);
        document.getElementById('xhair-outline').checked = Boolean(preset.outline);
        renderCrosshairCanvas();
      });
      container.appendChild(btn);
    }
  }

  async function init() {
    const { games } = await window.MaxTekApi.get('/api/games');
    const select = document.getElementById('sens-game');
    select.innerHTML = games.map((g) => `<option value="${g.id}">${g.name}</option>`).join('');

    try {
      const { profile } = await window.MaxTekApi.get('/api/sens/saved');
      if (profile && profile.gameId) {
        select.value = profile.gameId;
        if (profile.sensitivity) document.getElementById('sens-value').value = profile.sensitivity;
        if (profile.dpi) document.getElementById('sens-dpi').value = profile.dpi;
      }
    } catch {}

    ['sens-game', 'sens-value', 'sens-dpi'].forEach((id) => {
      document.getElementById(id).addEventListener('input', () => refreshSens(false));
    });
    document.getElementById('sens-save-btn').addEventListener('click', () => refreshSens(true));

    ['xhair-name', 'xhair-color', 'xhair-length', 'xhair-thickness', 'xhair-gap', 'xhair-dot', 'xhair-outline'].forEach((id) => {
      document.getElementById(id).addEventListener('input', renderCrosshairCanvas);
    });

    document.getElementById('xhair-save-btn').addEventListener('click', async () => {
      try {
        const res = await window.MaxTekApi.post('/api/crosshairs', getCurrentCrosshair());
        window.MaxTekApi.toast(`Saved "${res.preset.name}" preset locally.`);
        await loadPresets();
      } catch (err) {
        window.MaxTekApi.toast(err.message, true);
      }
    });

    await refreshSens(false);
    await loadPresets();
    renderCrosshairCanvas();
  }

  return { init };
})();
