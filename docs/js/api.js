/* ==========================================================================
   API client: REST + live stream, with friendly handling of Render's cold starts.
   ========================================================================== */
const cfg = window.TREE_CONFIG || {};
const API = String(cfg.API_URL || '').replace(/\/+$/, '');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

function randomId() {
  const bytes = new Uint8Array(18);
  if (window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function getClientId() {
  let id = store.get('sct.clientId');
  if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
    id = randomId();
    store.set('sct.clientId', id);
  }
  return id;
}

/** Ids of ornaments this device hung (so it can remove them later). */
export const mine = {
  _read() { try { return new Set(JSON.parse(store.get('sct.mine') || '[]')); } catch { return new Set(); } },
  has(id) { return this._read().has(id); },
  add(id) { const s = this._read(); s.add(id); store.set('sct.mine', JSON.stringify([...s])); },
  remove(id) { const s = this._read(); s.delete(id); store.set('sct.mine', JSON.stringify([...s])); },
  all() { return [...this._read()]; },
};

export const profile = {
  getName() { return store.get('sct.name') || ''; },
  setName(n) { store.set('sct.name', n); },
};

async function request(path, { method = 'GET', body, timeout = 12000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (method === 'DELETE') headers['X-Client-Id'] = getClientId();
  try {
    const res = await fetch(API + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
      cache: 'no-store',
    });
    let data = null;
    try { data = await res.json(); } catch { /* not json */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || `Something went wrong (${res.status}).`);
      err.status = res.status;
      throw err;
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      const e = new Error('The server took too long to answer.');
      e.status = 0;
      throw e;
    }
    if (err.status === undefined) {
      const e = new Error('Can’t reach the server right now.');
      e.status = 0;
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Loads the tree. Retries patiently so a sleeping free-tier server has time to wake up. */
export async function loadTree({ onSlow } = {}) {
  let attempt = 0;
  for (;;) {
    try {
      return await request('/api/ornaments', { timeout: 10000 });
    } catch (err) {
      attempt += 1;
      onSlow?.(attempt, err);
      if (attempt >= 45) throw err;
      await sleep(Math.min(1200 + attempt * 600, 5000));
    }
  }
}

export function postOrnament(payload) {
  return request('/api/ornaments', { method: 'POST', body: { clientId: getClientId(), ...payload }, timeout: 45000 });
}

export function deleteOrnament(id) {
  return request(`/api/ornaments/${encodeURIComponent(id)}`, { method: 'DELETE', timeout: 20000 });
}

/** Live updates via Server-Sent Events. Reconnects forever. */
export function connectStream(handlers) {
  let es = null;
  let hadError = false;
  let closed = false;

  const parse = (e) => { try { return JSON.parse(e.data); } catch { return null; } };

  function open() {
    if (closed) return;
    es = new EventSource(API + '/api/stream');
    es.addEventListener('hello', (e) => { const d = parse(e); if (d) handlers.onHello?.(d); });
    es.addEventListener('ornament', (e) => { const d = parse(e); if (d) handlers.onOrnament?.(d); });
    es.addEventListener('remove', (e) => { const d = parse(e); if (d) handlers.onRemove?.(d); });
    es.addEventListener('reveal', (e) => { const d = parse(e); if (d) handlers.onReveal?.(d); });
    es.onopen = () => {
      if (hadError) handlers.onReconnect?.();
      hadError = false;
    };
    es.onerror = () => {
      hadError = true;
      handlers.onError?.();
      if (es.readyState === EventSource.CLOSED) {
        es.close();
        setTimeout(open, 5000); // server answered with an error (e.g. still waking up)
      }
    };
  }
  open();
  return { close() { closed = true; es?.close(); } };
}
