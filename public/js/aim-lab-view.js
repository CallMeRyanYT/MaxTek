window.MaxTekAimLabView = (function () {
  function renderPersonalBests(bests) {
    if (!bests) return;
    const gsScore = document.getElementById('pb-gridshot-score');
    const gsMeta = document.getElementById('pb-gridshot-meta');
    if (gsScore && gsMeta) {
      if (bests.gridshot) {
        gsScore.textContent = `${Number(bests.gridshot.score).toLocaleString()} pts`;
        gsMeta.textContent = `${bests.gridshot.rank} · ${bests.gridshot.accuracyPct}% acc · ${bests.gridshot.targetsPerSec}/s`;
      } else {
        gsScore.textContent = '--';
        gsMeta.textContent = 'No local run saved yet';
      }
    }

    const rtAvg = document.getElementById('pb-reaction-avg');
    const rtMeta = document.getElementById('pb-reaction-meta');
    if (rtAvg && rtMeta) {
      if (bests.reaction) {
        rtAvg.textContent = `${bests.reaction.avgMs} ms`;
        rtMeta.textContent = `${bests.reaction.rank} · Fastest ${bests.reaction.bestMs} ms`;
      } else {
        rtAvg.textContent = '-- ms';
        rtMeta.textContent = 'Complete 5 rounds to rank';
      }
    }

    const inHz = document.getElementById('pb-input-hz');
    const inMeta = document.getElementById('pb-input-meta');
    if (inHz && inMeta) {
      if (bests.input) {
        inHz.textContent = `${bests.input.peakPollingHz} Hz`;
        inMeta.textContent = `Best CPS: ${Number(bests.input.cps || 0).toFixed(1)} · ${bests.input.pollingGrade || ''}`;
      } else {
        inHz.textContent = '-- Hz';
        inMeta.textContent = 'Best CPS: --';
      }
    }

    const runsEl = document.getElementById('pb-runs-count');
    if (runsEl) {
      runsEl.textContent = String(bests.runsLogged || 0);
    }
  }

  async function loadPersonalBests() {
    try {
      const data = await window.MaxTekApi.get('/api/aim/bests');
      if (data && data.bests) renderPersonalBests(data.bests);
    } catch {}
  }

  function initGridshot() {
    const canvas = document.getElementById('gridshot-canvas');
    const ctx = canvas.getContext('2d');
    const DURATION = 30;
    const TARGET_RADIUS = 26;
    const TARGET_COUNT = 3;

    let running = false;
    let timeLeft = DURATION;
    let hits = 0;
    let misses = 0;
    let streak = 0;
    let maxStreak = 0;
    let reactions = [];
    let targets = [];
    let sparks = [];
    let timerHandle = null;
    let rafHandle = null;
    let lastEndTime = 0;

    function spawnTarget(existing) {
      for (let tries = 0; tries < 40; tries += 1) {
        const x = 55 + Math.random() * (canvas.width - 110);
        const y = 55 + Math.random() * (canvas.height - 110);
        const overlaps = existing.some((t) => Math.hypot(t.x - x, t.y - y) < TARGET_RADIUS * 2.7);
        if (!overlaps) {
          return { x, y, r: TARGET_RADIUS, spawnedAt: performance.now() };
        }
      }
      return { x: canvas.width / 2, y: canvas.height / 2, r: TARGET_RADIUS, spawnedAt: performance.now() };
    }

    function updateHud() {
      document.getElementById('gs-time').textContent = `${Math.max(0, timeLeft).toFixed(1)}s`;
      document.getElementById('gs-hits').textContent = String(hits);
      const total = hits + misses;
      const acc = total > 0 ? ((hits / total) * 100).toFixed(1) : '100.0';
      document.getElementById('gs-acc').textContent = `${acc}%`;
      document.getElementById('gs-streak').textContent = String(streak);
    }

    function draw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      ctx.strokeStyle = 'rgba(255, 23, 68, 0.08)';
      ctx.lineWidth = 1;
      for (let x = 0; x < canvas.width; x += 40) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
        ctx.stroke();
      }
      for (let y = 0; y < canvas.height; y += 40) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
        ctx.stroke();
      }

      if (!running) {
        ctx.fillStyle = '#b08892';
        ctx.font = '600 18px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Click "Start 30s Run" to train flick precision & save your local esports rank', canvas.width / 2, canvas.height / 2);
        return;
      }

      for (const t of targets) {
        const grad = ctx.createRadialGradient(t.x - 6, t.y - 6, 4, t.x, t.y, t.r);
        grad.addColorStop(0, '#ffb3c1');
        grad.addColorStop(0.55, '#ff1744');
        grad.addColorStop(1, '#8c001f');
        ctx.fillStyle = grad;
        ctx.shadowColor = '#ff1744';
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255, 210, 220, 0.75)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      const now = performance.now();
      sparks = sparks.filter((s) => now - s.t < 240);
      for (const s of sparks) {
        const progress = (now - s.t) / 240;
        ctx.strokeStyle = s.hit ? `rgba(255, 45, 85, ${1 - progress})` : `rgba(255, 160, 120, ${1 - progress})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 10 + progress * 24, 0, Math.PI * 2);
        ctx.stroke();
      }

      rafHandle = requestAnimationFrame(draw);
    }

    async function finishRun() {
      running = false;
      clearInterval(timerHandle);
      cancelAnimationFrame(rafHandle);
      timeLeft = 0;
      updateHud();
      draw();

      const avgReactionMs = reactions.length > 0 ? reactions.reduce((a, b) => a + b, 0) / reactions.length : 0;
      try {
        const res = await window.MaxTekApi.post('/api/aim/gridshot', {
          hits,
          misses,
          durationSec: DURATION,
          avgReactionMs,
          maxStreak
        });
        document.getElementById('gs-rank').textContent = `${res.result.rank} (${res.result.score.toLocaleString()})`;
        if (res.bests) renderPersonalBests(res.bests);
        window.MaxTekApi.toast(
          `Gridshot ${res.result.rank}: ${res.result.score.toLocaleString()} pts${res.isPersonalBest ? ' — New Local Personal Best!' : ' — saved locally.'}`
        );
      } catch (err) {
        window.MaxTekApi.toast(err.message, true);
      }
    }

    function reset() {
      running = false;
      clearInterval(timerHandle);
      cancelAnimationFrame(rafHandle);
      timeLeft = DURATION;
      hits = 0;
      misses = 0;
      streak = 0;
      maxStreak = 0;
      reactions = [];
      targets = [];
      sparks = [];
      updateHud();
      draw();
    }

    function start() {
      reset();
      running = true;
      for (let i = 0; i < TARGET_COUNT; i += 1) {
        targets.push(spawnTarget(targets));
      }
      lastEndTime = performance.now() + DURATION * 1000;
      timerHandle = setInterval(() => {
        timeLeft = (lastEndTime - performance.now()) / 1000;
        if (timeLeft <= 0) {
          finishRun();
        } else {
          updateHud();
        }
      }, 100);
      draw();
    }

    canvas.addEventListener('mousedown', (evt) => {
      if (!running) return;
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      const x = (evt.clientX - rect.left) * scaleX;
      const y = (evt.clientY - rect.top) * scaleY;

      const hitIdx = targets.findIndex((t) => Math.hypot(t.x - x, t.y - y) <= t.r + 3);
      if (hitIdx >= 0) {
        const target = targets[hitIdx];
        reactions.push(performance.now() - target.spawnedAt);
        hits += 1;
        streak += 1;
        if (streak > maxStreak) maxStreak = streak;
        sparks.push({ x: target.x, y: target.y, hit: true, t: performance.now() });
        targets.splice(hitIdx, 1);
        targets.push(spawnTarget(targets));
      } else {
        misses += 1;
        streak = 0;
        sparks.push({ x, y, hit: false, t: performance.now() });
      }
      updateHud();
    });

    document.getElementById('gridshot-start-btn').addEventListener('click', start);
    document.getElementById('gridshot-reset-btn').addEventListener('click', reset);
    reset();
  }

  function initReactionLab() {
    const pad = document.getElementById('reaction-pad');
    const mainText = document.getElementById('rt-main-text');
    const subText = document.getElementById('rt-sub-text');
    const roundTag = document.getElementById('rt-round-tag');

    let phase = 'idle';
    let goTime = 0;
    let waitTimer = null;
    let trials = [];

    function setPad(state, title, sub) {
      phase = state;
      pad.className = `reaction-pad state-${state}`;
      mainText.textContent = title;
      subText.textContent = sub;
      roundTag.textContent = `${trials.length} / 5`;
    }

    function scheduleRound() {
      setPad('wait', 'Hold... Wait for Neon Red Flash', `Round ${trials.length + 1} of 5`);
      const delay = 1300 + Math.random() * 2400;
      waitTimer = setTimeout(() => {
        goTime = performance.now();
        setPad('go', 'CLICK NOW!', 'React as fast as possible');
      }, delay);
    }

    pad.addEventListener('mousedown', async () => {
      if (phase === 'idle') {
        if (trials.length >= 5) trials = [];
        scheduleRound();
      } else if (phase === 'wait') {
        clearTimeout(waitTimer);
        setPad('idle', 'Too Early! False Start', 'Click to retry this round');
      } else if (phase === 'go') {
        const ms = Math.round((performance.now() - goTime) * 10) / 10;
        trials.push(ms);
        const best = Math.min(...trials);
        const avg = trials.reduce((a, b) => a + b, 0) / trials.length;
        document.getElementById('rt-best').textContent = `${best.toFixed(1)} ms`;
        document.getElementById('rt-avg').textContent = `${avg.toFixed(1)} ms`;

        if (trials.length >= 5) {
          setPad('idle', `Finished! Avg: ${avg.toFixed(1)} ms`, 'Click to run another 5-round set');
          try {
            const res = await window.MaxTekApi.post('/api/aim/reaction', { trials });
            document.getElementById('rt-rank').textContent = `${res.result.rank} (Top ${100 - res.result.percentile}%)`;
            if (res.bests) renderPersonalBests(res.bests);
            window.MaxTekApi.toast(
              `Reaction avg ${res.result.avgMs}ms (${res.result.rank})${res.isPersonalBest ? ' — New Local Personal Best!' : ' — saved locally.'}`
            );
          } catch (err) {
            window.MaxTekApi.toast(err.message, true);
          }
        } else {
          setPad('idle', `${ms.toFixed(1)} ms!`, `Click for Round ${trials.length + 1} / 5`);
        }
      }
    });
  }

  function initInputLab() {
    const btn = document.getElementById('input-start-btn');
    const pad = document.getElementById('input-pad');
    const title = document.getElementById('input-pad-title');
    const sub = document.getElementById('input-pad-sub');

    let active = false;
    let moveTimes = [];
    let clicks = 0;
    let timer = null;

    function recordMove() {
      if (!active) return;
      moveTimes.push(performance.now());
    }

    pad.addEventListener('pointerrawupdate', recordMove);
    pad.addEventListener('pointermove', recordMove);
    pad.addEventListener('mousedown', () => {
      if (!active) return;
      clicks += 1;
    });

    btn.addEventListener('click', () => {
      if (active) return;
      active = true;
      moveTimes = [];
      clicks = 0;
      pad.classList.add('active');
      btn.disabled = true;
      let remaining = 5;
      title.textContent = `MOVE & CLICK NOW (${remaining}s)`;
      sub.textContent = 'Swirl mouse smoothly + click rapidly for CPS';

      timer = setInterval(async () => {
        remaining -= 1;
        if (remaining > 0) {
          title.textContent = `MOVE & CLICK NOW (${remaining}s)`;
          return;
        }
        clearInterval(timer);
        active = false;
        pad.classList.remove('active');
        btn.disabled = false;

        const deltas = [];
        for (let i = 1; i < moveTimes.length; i += 1) {
          const dt = moveTimes[i] - moveTimes[i - 1];
          if (dt > 0.05 && dt < 50) deltas.push(dt);
        }
        const avgDt = deltas.length > 0 ? deltas.reduce((a, b) => a + b, 0) / deltas.length : 0;
        const avgHz = avgDt > 0 ? Math.round(1000 / avgDt) : 0;
        const minDt = deltas.length > 0 ? Math.min(...deltas) : 0;
        const peakHz = minDt > 0 ? Math.min(8000, Math.round(1000 / minDt)) : avgHz;
        const cps = Math.round((clicks / 5) * 100) / 100;

        document.getElementById('in-hz').textContent = `${avgHz} Hz`;
        document.getElementById('in-peak').textContent = `${peakHz} Hz`;
        document.getElementById('in-cps').textContent = `${cps.toFixed(1)}`;
        title.textContent = `${avgHz} Hz · ${cps.toFixed(1)} CPS`;
        sub.textContent = 'Click "Start 5s Test" to run again';

        try {
          const res = await window.MaxTekApi.post('/api/aim/input', {
            avgPollingHz: avgHz,
            peakPollingHz: peakHz,
            clickCount: clicks,
            durationSec: 5,
            cps
          });
          if (res.bests) renderPersonalBests(res.bests);
          window.MaxTekApi.toast(
            `Input Lab: ${res.result.pollingGrade} · ${res.result.cps} CPS${res.isPersonalBest ? ' — New Local Personal Best!' : ' — saved locally.'}`
          );
        } catch (err) {
          window.MaxTekApi.toast(err.message, true);
        }
      }, 1000);
    });
  }

  function init() {
    initGridshot();
    initReactionLab();
    initInputLab();
    loadPersonalBests();
  }

  return { init, loadPersonalBests };
})();
