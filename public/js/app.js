(function () {
  const DEFAULT_TAB = 'matches';
  const telemetrySubscribers = new Set();
  const tabActivateHandlers = new Map();
  let lastSnapshot = null;
  let latestUpdateStatus = null;

  function activateTab(tabId) {
    const buttons = document.querySelectorAll('#main-nav-tabs .tab-btn');
    const panels = document.querySelectorAll('#main-content .tab-panel');
    buttons.forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === tabId));
    panels.forEach((p) => p.classList.toggle('active', p.id === `tab-${tabId}`));
    const hook = tabActivateHandlers.get(tabId);
    if (typeof hook === 'function') {
      try {
        hook();
      } catch {}
    }
  }

  function initTabs() {
    const nav = document.getElementById('main-nav-tabs');
    if (!nav) return;
    nav.addEventListener('click', (evt) => {
      const btn = evt.target.closest('.tab-btn');
      if (!btn || !nav.contains(btn)) return;
      const target = btn.getAttribute('data-tab');
      if (target) activateTab(target);
    });
  }

  function initSessionTimer() {
    let startMs = Date.now();
    const label = document.getElementById('session-timer-label');
    const pill = document.getElementById('session-timer-pill');

    function render() {
      if (!label) return;
      const elapsedSec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
      const h = String(Math.floor(elapsedSec / 3600)).padStart(2, '0');
      const m = String(Math.floor((elapsedSec % 3600) / 60)).padStart(2, '0');
      const s = String(elapsedSec % 60).padStart(2, '0');
      label.textContent = `Session ${h}:${m}:${s}`;
    }

    if (pill) {
      pill.addEventListener('click', () => {
        startMs = Date.now();
        render();
      });
    }

    render();
    setInterval(render, 1000);
  }

  function renderUpdateStatus(st) {
    if (!st) return;
    latestUpdateStatus = st;

    const verText = st.currentVersion ? `v${st.currentVersion}` : 'v2.0.0';
    const checkBtn = document.getElementById('check-updates-btn');
    if (checkBtn) {
      checkBtn.classList.remove('btn-primary', 'btn-secondary', 'btn-update-ready');
      if (st.state === 'ready') {
        checkBtn.classList.add('btn-primary', 'btn-update-ready');
        checkBtn.disabled = false;
        checkBtn.textContent = `Update & Restart (${st.latestTag || 'New'})`;
        checkBtn.title = `Install MaxTek ${st.latestTag || ''} and restart now`;
      } else if (st.state === 'available') {
        checkBtn.classList.add('btn-primary', 'btn-update-ready');
        checkBtn.disabled = false;
        checkBtn.textContent = `Update to ${st.latestTag || 'Latest'}`;
        checkBtn.title = st.canAutoInstall
          ? `Download and install MaxTek ${st.latestTag || ''}`
          : `Open release page to download MaxTek ${st.latestTag || ''}`;
      } else if (st.state === 'downloading') {
        checkBtn.classList.add('btn-primary');
        checkBtn.disabled = true;
        checkBtn.textContent = `Downloading ${st.progressPct || 0}%...`;
        checkBtn.title = st.message || 'Downloading update...';
      } else if (st.state === 'installing') {
        checkBtn.classList.add('btn-primary');
        checkBtn.disabled = true;
        checkBtn.textContent = 'Restarting...';
        checkBtn.title = st.message || 'Installing update...';
      } else {
        checkBtn.classList.add('btn-secondary');
        checkBtn.disabled = false;
        checkBtn.innerHTML = `Check Updates <span class="ver-pill" id="app-version-label">${verText}</span>`;
        checkBtn.title = 'Check for a newer release of MaxTek';
      }
    } else {
      const verLabel = document.getElementById('app-version-label');
      if (verLabel && st.currentVersion) {
        verLabel.textContent = verText;
      }
    }

    const banner = document.getElementById('update-banner');
    const title = document.getElementById('update-banner-title');
    const msg = document.getElementById('update-banner-msg');
    const progWrap = document.getElementById('update-progress-wrap');
    const progBar = document.getElementById('update-progress-bar');
    const installBtn = document.getElementById('update-install-btn');
    if (!banner) return;

    if (st.state === 'available' || st.state === 'downloading' || st.state === 'ready' || st.state === 'installing') {
      banner.style.display = 'flex';
      title.textContent = st.state === 'ready'
        ? `MaxTek ${st.latestTag || ''} Ready to Install!`
        : st.state === 'downloading'
          ? `Downloading MaxTek ${st.latestTag || ''}...`
          : st.state === 'installing'
            ? `Restarting to Install ${st.latestTag || ''}...`
            : `New MaxTek Update (${st.latestTag || ''}) Available!`;
      msg.textContent = st.message || '';

      if (st.state === 'downloading') {
        progWrap.style.display = 'block';
        progBar.style.width = `${Math.max(5, st.progressPct || 0)}%`;
        installBtn.disabled = true;
        installBtn.textContent = `Downloading ${st.progressPct || 0}%...`;
      } else if (st.state === 'installing') {
        progWrap.style.display = 'block';
        progBar.style.width = '100%';
        installBtn.disabled = true;
        installBtn.textContent = 'Restarting...';
      } else {
        progWrap.style.display = 'none';
        installBtn.disabled = false;
        if (st.state === 'ready') {
          installBtn.textContent = 'Restart & Update Now';
        } else if (st.canAutoInstall === false) {
          installBtn.textContent = `Download ${st.latestTag || 'Update'}`;
        } else {
          installBtn.textContent = 'Download & Update Now';
        }
      }
    } else {
      banner.style.display = 'none';
    }
  }

  async function triggerInstallOrOpenRelease() {
    const st = latestUpdateStatus;
    if (st && st.canAutoInstall === false && st.releaseUrl) {
      window.open(st.releaseUrl, '_blank', 'noopener');
      window.MaxTekApi.toast(`Opened ${st.latestTag || 'latest'} release download page.`);
      return;
    }
    const installBtn = document.getElementById('update-install-btn');
    const checkBtn = document.getElementById('check-updates-btn');
    if (installBtn) {
      installBtn.disabled = true;
      installBtn.textContent = 'Updating...';
    }
    if (checkBtn) {
      checkBtn.disabled = true;
      checkBtn.textContent = 'Updating...';
    }
    try {
      const next = await window.MaxTekApi.post('/api/updates/install');
      renderUpdateStatus(next);
      window.MaxTekApi.toast(next.message || 'Installing update & restarting MaxTek...');
    } catch (err) {
      window.MaxTekApi.toast(err.message || 'Update install failed.', true);
      if (latestUpdateStatus) renderUpdateStatus(latestUpdateStatus);
    }
  }

  function initUpdaterControls() {
    const checkBtn = document.getElementById('check-updates-btn');
    const installBtn = document.getElementById('update-install-btn');
    const dismissBtn = document.getElementById('update-dismiss-btn');

    if (checkBtn) {
      checkBtn.addEventListener('click', async () => {
        if (latestUpdateStatus && (latestUpdateStatus.state === 'ready' || latestUpdateStatus.state === 'available')) {
          await triggerInstallOrOpenRelease();
          return;
        }
        checkBtn.disabled = true;
        try {
          const st = await window.MaxTekApi.post('/api/updates/check', { autoDownload: true });
          renderUpdateStatus(st);
          window.MaxTekApi.toast(st.message || 'Checked for updates.');
        } catch (err) {
          window.MaxTekApi.toast(err.message || 'Update check unavailable in this build.', true);
          checkBtn.disabled = false;
        }
      });
    }

    if (installBtn) {
      installBtn.addEventListener('click', () => {
        triggerInstallOrOpenRelease();
      });
    }

    if (dismissBtn) {
      dismissBtn.addEventListener('click', () => {
        document.getElementById('update-banner').style.display = 'none';
      });
    }

    window.MaxTekApi.get('/api/updates/status')
      .then((st) => {
        renderUpdateStatus(st);
        if (st && st.supported && st.state === 'idle' && !st.checkedAt && st.releaseRepo && st.canAutoInstall === false) {
          window.MaxTekApi.post('/api/updates/check', { autoDownload: false })
            .then(renderUpdateStatus)
            .catch(() => {});
        }
      })
      .catch(() => {});
  }

  function registerTab({ id, label, badgeId, panelHtml, className, onActivate }) {
    const nav = document.getElementById('main-nav-tabs');
    const main = document.getElementById('main-content');
    if (!nav || !main || !id) return null;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tab-btn${className ? ` ${className}` : ''}`;
    btn.setAttribute('data-tab', id);
    btn.setAttribute('role', 'tab');
    btn.innerHTML = badgeId ? `${label} <span class="badge" id="${badgeId}">0</span>` : label;
    nav.appendChild(btn);

    const panel = document.createElement('section');
    panel.className = `tab-panel${className ? ` ${className}` : ''}`;
    panel.id = `tab-${id}`;
    panel.innerHTML = panelHtml || '';
    main.appendChild(panel);

    if (typeof onActivate === 'function') {
      tabActivateHandlers.set(id, onActivate);
    }
    return { button: btn, panel };
  }

  window.MaxTekHost = {
    api: window.MaxTekApi,
    getDefaultTab: () => DEFAULT_TAB,
    activateTab,
    clearToasts: () => window.MaxTekApi.clearToasts(),
    registerTab,
    onTelemetry: (fn) => {
      if (typeof fn === 'function') {
        telemetrySubscribers.add(fn);
        if (lastSnapshot) fn(lastSnapshot);
      }
      return () => telemetrySubscribers.delete(fn);
    }
  };

  async function loadOptionalPlugins() {
    try {
      const data = await window.MaxTekApi.get('/api/plugins');
      const plugins = Array.isArray(data && data.plugins) ? data.plugins : [];
      if (plugins.length === 0) return;

      for (const plugin of plugins) {
        for (const href of plugin.styles || []) {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = href;
          document.head.appendChild(link);
        }
        for (const src of plugin.scripts || []) {
          await new Promise((resolve) => {
            const script = document.createElement('script');
            script.src = src;
            script.onload = resolve;
            script.onerror = resolve;
            document.body.appendChild(script);
          });
        }
      }
    } catch {
      // Optional plugins never block core app startup
    }
  }

  async function bootstrap() {
    initTabs();
    initSessionTimer();
    initUpdaterControls();

    await Promise.all([
      window.MaxTekMatchesView.init(),
      window.MaxTekHardwareView.init(),
      window.MaxTekSensView.init(),
      window.MaxTekNetworkView.init()
    ]);
    window.MaxTekAimLabView.init();

    window.MaxTekApi.connectStream({
      onTelemetry: (snap) => {
        lastSnapshot = snap;
        window.MaxTekHardwareView.renderSnapshot(snap);
        for (const cb of telemetrySubscribers) {
          try { cb(snap); } catch {}
        }
      },
      onUpdate: (st) => renderUpdateStatus(st)
    });

    await loadOptionalPlugins();
  }

  document.addEventListener('DOMContentLoaded', () => {
    bootstrap().catch((err) => {
      console.error('MaxTek bootstrap error:', err);
      window.MaxTekApi.toast(err.message || 'Startup error', true);
    });
  });
})();
