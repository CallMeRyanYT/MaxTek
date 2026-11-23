window.MaxTekNetworkView = (function () {
  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function loadVault() {
    try {
      const data = await window.MaxTekApi.get('/api/vault');
      const entries = data.entries || [];
      document.getElementById('vault-count-tag').textContent = `${entries.length} file${entries.length === 1 ? '' : 's'} saved`;
      const tbody = document.getElementById('vault-table-body');
      if (entries.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="muted">No game configs backed up yet.</td></tr>';
        return;
      }
      tbody.innerHTML = entries
        .map(
          (e) => `<tr>
            <td><strong>${escHtml(e.id)}</strong></td>
            <td>v${e.revision}</td>
            <td><code>${escHtml(e.shortHash)}</code></td>
            <td class="muted">${new Date(e.updatedAt).toLocaleString()}</td>
            <td><button type="button" class="btn btn-secondary btn-xs vault-restore-btn" data-id="${escHtml(e.id)}">Restore</button></td>
          </tr>`
        )
        .join('');

      tbody.querySelectorAll('.vault-restore-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const entryId = btn.getAttribute('data-id');
          if (!entryId) return;
          try {
            const res = await window.MaxTekApi.post('/api/vault/restore', { entryId });
            window.MaxTekApi.toast(`Restored ${entryId} to ${res.restoredTo}.`);
          } catch (err) {
            window.MaxTekApi.toast(err.message, true);
          }
        });
      });
    } catch (err) {
      window.MaxTekApi.toast(err.message, true);
    }
  }

  async function init() {
    await loadVault();

    document.getElementById('net-run-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Testing...';
      try {
        const host = document.getElementById('net-custom-host').value.trim();
        const count = Number(document.getElementById('net-count').value) || 4;
        const customTargets = host ? [{ name: host, host, port: 443 }] : [];
        const { benchmark } = await window.MaxTekApi.post('/api/network/benchmark', {
          count,
          customTargets
        });
        document.getElementById('net-results-body').innerHTML = benchmark.results
          .map(
            (r) => `<tr>
              <td><strong>${escHtml(r.name)}</strong><br/><span class="muted small">${escHtml(r.host)}:${r.port}</span></td>
              <td><strong>${r.avgMs !== null ? `${r.avgMs} ms` : 'ERR'}</strong></td>
              <td class="muted">${r.minMs ?? '-'} / ${r.maxMs ?? '-'} ms</td>
              <td>${r.jitterMs !== null ? `${r.jitterMs} ms` : '-'}</td>
              <td>${r.packetLossPct}%</td>
              <td><span class="tag">${escHtml(r.quality)}</span></td>
            </tr>`
          )
          .join('');
        window.MaxTekApi.toast('Ping test completed.');
      } catch (err) {
        window.MaxTekApi.toast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Test Ping Now';
      }
    });

    document.getElementById('vault-snapshot-btn').addEventListener('click', async () => {
      const gameId = document.getElementById('vault-game').value.trim();
      const sourcePath = document.getElementById('vault-path').value.trim();
      const label = document.getElementById('vault-label').value.trim();
      if (!gameId || !sourcePath) {
        window.MaxTekApi.toast('Provide both a Game Name and a valid local file path.', true);
        return;
      }
      try {
        const res = await window.MaxTekApi.post('/api/vault/snapshot', { gameId, sourcePath, label });
        window.MaxTekApi.toast(
          res.changed
            ? `Backed up ${res.entry.id} v${res.entry.revision} locally.`
            : `No changes detected in ${res.entry.id} (${res.entry.shortHash}).`
        );
        await loadVault();
      } catch (err) {
        window.MaxTekApi.toast(err.message, true);
      }
    });
  }

  return { init, loadVault };
})();
