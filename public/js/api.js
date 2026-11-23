window.MaxTekApi = (function () {
  async function request(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function toast(message, isError = false) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast${isError ? ' error' : ''}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3400);
  }

  function clearToasts() {
    const container = document.getElementById('toast-container');
    if (container) container.innerHTML = '';
  }

  function connectStream(handlers) {
    const es = new EventSource('/api/telemetry/stream');
    es.addEventListener('telemetry', (evt) => {
      try {
        if (handlers.onTelemetry) handlers.onTelemetry(JSON.parse(evt.data));
      } catch {}
    });
    es.addEventListener('update', (evt) => {
      try {
        if (handlers.onUpdate) handlers.onUpdate(JSON.parse(evt.data));
      } catch {}
    });
    return es;
  }

  return {
    get: (url) => request(url),
    post: (url, body = {}) => request(url, { method: 'POST', body: JSON.stringify(body) }),
    del: (url, body = {}) => request(url, { method: 'DELETE', body: JSON.stringify(body) }),
    toast,
    clearToasts,
    connectStream
  };
})();
