window.MaxTekMatchesView = (function () {
  let activeFilter = 'all';

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatWhen(iso) {
    if (!iso) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (diffSec < 60) return 'just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function renderData(data) {
    if (!data) return;
    const summary = data.summary || {
      total: 0, wins: 0, losses: 0, draws: 0, winRatePct: 0, avgKd: 0, bestKd: 0,
      totalKills: 0, totalDeaths: 0, totalAssists: 0, streakType: null, streakCount: 0
    };
    const games = Array.isArray(data.games) ? data.games : [];
    const recent = Array.isArray(data.recent) ? data.recent : [];

    document.getElementById('match-stat-total').textContent = String(summary.total);
    document.getElementById('match-stat-wld').textContent =
      `${summary.wins}W · ${summary.losses}L · ${summary.draws || 0}D`;

    document.getElementById('match-stat-wr').textContent = `${Number(summary.winRatePct || 0).toFixed(1)}%`;
    document.getElementById('match-stat-scope').textContent = activeFilter === 'all' ? 'All Games' : activeFilter;
    document.getElementById('match-stat-wr-bar').style.width = `${Math.min(100, Math.max(0, Number(summary.winRatePct) || 0))}%`;

    document.getElementById('match-stat-kd').textContent = Number(summary.avgKd || 0).toFixed(2);
    document.getElementById('match-stat-kda').textContent =
      `${summary.totalKills || 0} K / ${summary.totalDeaths || 0} D / ${summary.totalAssists || 0} A`;

    const streakLabel = summary.streakType && summary.streakCount > 0
      ? `${summary.streakCount} ${summary.streakType}`
      : '--';
    document.getElementById('match-stat-streak').textContent = streakLabel;
    document.getElementById('match-stat-bestkd').textContent = `Best K/D: ${Number(summary.bestKd || 0).toFixed(2)}`;

    document.getElementById('match-summary-line').textContent =
      `${summary.total} match${summary.total === 1 ? '' : 'es'} · ${Number(summary.winRatePct || 0).toFixed(1)}% Win Rate · ${Number(summary.avgKd || 0).toFixed(2)} Avg K/D`;

    // Populate dropdown filter
    const select = document.getElementById('match-filter-select');
    const prevValue = activeFilter;
    const totalAll = (data.overallSummary && data.overallSummary.total) ?? summary.total;
    select.innerHTML = `<option value="all">All Games (${totalAll})</option>` +
      games.map((g) => `<option value="${escHtml(g.name)}">${escHtml(g.name)} (${g.count})</option>`).join('');
    const hasFilter = prevValue === 'all' || games.some((g) => g.name.toLowerCase() === prevValue.toLowerCase());
    activeFilter = hasFilter ? prevValue : 'all';
    select.value = activeFilter;

    // Populate quick per-game filter chips
    const chipsEl = document.getElementById('match-filter-chips');
    chipsEl.innerHTML = '';
    if (games.length > 0) {
      const makeChip = (label, value) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `chip${activeFilter.toLowerCase() === value.toLowerCase() ? ' active' : ''}`;
        btn.textContent = label;
        btn.addEventListener('click', () => {
          activeFilter = value;
          load();
        });
        return btn;
      };
      chipsEl.appendChild(makeChip('All Games', 'all'));
      for (const g of games.slice(0, 8)) {
        chipsEl.appendChild(makeChip(`${g.name} (${g.count})`, g.name));
      }
    }

    // Render recent match table
    const tbody = document.getElementById('match-table-body');
    if (recent.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="muted">${
        activeFilter === 'all'
          ? 'No matches logged yet. Add your first match on the left to start tracking Win Rate and K/D.'
          : `No matches found for "${escHtml(activeFilter)}".`
      }</td></tr>`;
      return;
    }

    tbody.innerHTML = recent.map((m) => {
      const resClass = String(m.result || 'WIN').toLowerCase();
      const noteHtml = m.note ? `<div class="muted small">${escHtml(m.note)}</div>` : '';
      return `<tr>
        <td><strong>${escHtml(m.game)}</strong>${noteHtml}</td>
        <td><span class="result-pill ${resClass}">${escHtml(m.result)}</span></td>
        <td>${m.score ? escHtml(m.score) : '<span class="muted">--</span>'}</td>
        <td><code>${m.kills}-${m.deaths}-${m.assists}</code></td>
        <td><strong>${Number(m.kd || 0).toFixed(2)}</strong></td>
        <td class="muted small">${formatWhen(m.timestamp)}</td>
        <td><button type="button" class="btn btn-ghost btn-xs match-del-btn" data-id="${escHtml(m.id)}" title="Delete match">✕</button></td>
      </tr>`;
    }).join('');

    tbody.querySelectorAll('.match-del-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (!id) return;
        try {
          const updated = await window.MaxTekApi.post('/api/matches/delete', { id, filterGame: activeFilter });
          renderData(updated);
        } catch (err) {
          window.MaxTekApi.toast(err.message, true);
        }
      });
    });
  }

  async function load() {
    try {
      const qs = activeFilter && activeFilter !== 'all' ? `?game=${encodeURIComponent(activeFilter)}` : '';
      const data = await window.MaxTekApi.get(`/api/matches${qs}`);
      renderData(data);
    } catch (err) {
      window.MaxTekApi.toast(err.message, true);
    }
  }

  async function init() {
    try {
      const { games } = await window.MaxTekApi.get('/api/games');
      const datalist = document.getElementById('match-games-list');
      if (datalist && Array.isArray(games)) {
        datalist.innerHTML = games.map((g) => `<option value="${escHtml(g.name)}"></option>`).join('');
      }
    } catch {}

    await load();

    const filterSelect = document.getElementById('match-filter-select');
    filterSelect.addEventListener('change', () => {
      activeFilter = filterSelect.value || 'all';
      load();
    });

    const logBtn = document.getElementById('match-log-btn');
    logBtn.addEventListener('click', async () => {
      const gameInput = document.getElementById('match-game');
      const game = gameInput.value.trim() || 'Valorant';
      try {
        const res = await window.MaxTekApi.post('/api/matches', {
          game,
          result: document.getElementById('match-result').value,
          score: document.getElementById('match-score').value.trim(),
          kills: Number(document.getElementById('match-kills').value) || 0,
          deaths: Number(document.getElementById('match-deaths').value) || 0,
          assists: Number(document.getElementById('match-assists').value) || 0,
          note: document.getElementById('match-note').value.trim(),
          filterGame: activeFilter
        });
        document.getElementById('match-score').value = '';
        document.getElementById('match-note').value = '';
        renderData(res);
        window.MaxTekApi.toast(`Logged ${res.entry.game} ${res.entry.result} (${Number(res.entry.kd).toFixed(2)} K/D).`);
      } catch (err) {
        window.MaxTekApi.toast(err.message, true);
      }
    });
  }

  return { init, load };
})();
