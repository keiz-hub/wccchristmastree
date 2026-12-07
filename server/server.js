'use strict';
/**
 * School Christmas Tree — backend
 * Zero dependencies (Node 18+). Run: node server.js
 *
 * - REST API for ornaments
 * - Server-Sent Events (/api/stream) to broadcast new ornaments live
 * - Storage: Supabase (recommended on Render free tier) or a JSON file (local dev / ephemeral)
 */

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { isProfane } = require('./profanity');

// ----------------------------------------------------------------------------
// Config (environment variables)
// ----------------------------------------------------------------------------
const env = process.env;
const CONFIG = {
  port: Number(env.PORT) || 3000,
  allowedOrigins: (env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean),
  adminKey: env.ADMIN_KEY || '',
  maxPerDevice: Number(env.MAX_PER_DEVICE) || 5,
  maxPerIp: Number(env.MAX_PER_IP) || 60, // generous: schools share one public IP
  maxTotal: Number(env.MAX_TOTAL) || 500,
  nameMax: Number(env.NAME_MAX) || 30,
  messageMax: Number(env.MESSAGE_MAX) || 40,
  postsPerMinutePerIp: Number(env.POSTS_PER_MINUTE) || 20,
  // When sealed wishes open. Default: Dec 25 of the current year, midnight Philippine time.
  revealAt: env.REVEAL_AT || `${new Date().getUTCFullYear()}-12-25T00:00:00+08:00`,
  supabaseUrl: (env.SUPABASE_URL || '').replace(/\/+$/, ''),
  supabaseKey: env.SUPABASE_SERVICE_KEY || '',
  dataFile: env.DATA_FILE || path.join(__dirname, 'data', 'ornaments.json'),
};
const REVEAL_TS = Date.parse(CONFIG.revealAt);

const ORNAMENT_TYPES = new Set(['bauble', 'star', 'candycane', 'gift', 'bell', 'snowflake', 'bow', 'heart']);
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

// ----------------------------------------------------------------------------
// Storage
// ----------------------------------------------------------------------------
class FileStore {
  constructor(file) {
    this.file = file;
    this.timer = null;
    this.items = [];
  }
  async load() {
    try {
      const raw = await fs.promises.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.items = Array.isArray(parsed) ? parsed : [];
    } catch {
      this.items = [];
    }
    return [...this.items]; // copy: the server keeps its own in-memory list
  }
  async insert(o) {
    this.items.push(o);
    this._schedule();
  }
  async remove(id) {
    this.items = this.items.filter((x) => x.id !== id);
    this._schedule();
  }
  _schedule() {
    if (this.timer) return;
    this.timer = setTimeout(async () => {
      this.timer = null;
      try {
        await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
        const tmp = this.file + '.tmp';
        await fs.promises.writeFile(tmp, JSON.stringify(this.items));
        await fs.promises.rename(tmp, this.file);
      } catch (err) {
        console.error('[store] save failed:', err.message);
      }
    }, 400);
  }
}

class SupabaseStore {
  constructor(url, key) {
    this.base = `${url}/rest/v1/ornaments`;
    this.headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    };
  }
  _toRow(o) {
    return {
      id: o.id, client_id: o.clientId, type: o.type, color: o.color, a: o.a, h: o.h,
      name: o.name, message: o.message, sealed: o.sealed,
      created_at: new Date(o.createdAt).toISOString(),
    };
  }
  _fromRow(r) {
    return {
      id: r.id, clientId: r.client_id, type: r.type, color: r.color, a: r.a, h: r.h,
      name: r.name || '', message: r.message || '', sealed: !!r.sealed,
      createdAt: Date.parse(r.created_at) || Date.now(),
    };
  }
  async load() {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const res = await fetch(`${this.base}?select=*&order=created_at.asc`, {
        headers: { ...this.headers, Range: `${from}-${from + 999}`, 'Range-Unit': 'items' },
      });
      if (!res.ok && res.status !== 206) throw new Error(`Supabase load failed: ${res.status} ${await res.text()}`);
      const rows = await res.json();
      out.push(...rows.map((r) => this._fromRow(r)));
      if (rows.length < 1000) break;
    }
    return out;
  }
  async insert(o) {
    const res = await fetch(this.base, {
      method: 'POST',
      headers: { ...this.headers, Prefer: 'return=minimal' },
      body: JSON.stringify(this._toRow(o)),
    });
    if (!res.ok) throw new Error(`Supabase insert failed: ${res.status} ${await res.text()}`);
  }
  async remove(id) {
    const res = await fetch(`${this.base}?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: this.headers,
    });
    if (!res.ok) throw new Error(`Supabase delete failed: ${res.status} ${await res.text()}`);
  }
}

const store = CONFIG.supabaseUrl && CONFIG.supabaseKey
  ? new SupabaseStore(CONFIG.supabaseUrl, CONFIG.supabaseKey)
  : new FileStore(CONFIG.dataFile);

// All reads are served from this in-memory copy (single instance).
let ornaments = [];

// ----------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------
const isRevealed = () => Date.now() >= REVEAL_TS;

function publicOrnament(o) {
  const hidden = o.sealed && !isRevealed();
  return {
    id: o.id,
    type: o.type,
    color: o.color,
    a: o.a,
    h: o.h,
    name: o.name,
    message: hidden ? null : o.message,
    sealed: o.sealed,
    createdAt: o.createdAt,
  };
}

function stats() {
  return {
    ornaments: ornaments.length,
    contributors: new Set(ornaments.map((o) => o.clientId)).size,
  };
}

function limits() {
  return {
    maxPerDevice: CONFIG.maxPerDevice,
    nameMax: CONFIG.nameMax,
    messageMax: CONFIG.messageMax,
    maxTotal: CONFIG.maxTotal,
    revealAt: CONFIG.revealAt,
    revealed: isRevealed(),
    types: [...ORNAMENT_TYPES],
  };
}

function clean(str, max) {
  return String(str ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function isAdmin(req) {
  return !!CONFIG.adminKey && safeEqual(req.headers['x-admin-key'] || '', CONFIG.adminKey);
}

// Sliding-window rate limit (in memory)
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  if (arr.length >= CONFIG.postsPerMinutePerIp) {
    hits.set(ip, arr);
    return true;
  }
  arr.push(now);
  hits.set(ip, arr);
  return false;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, arr] of hits) {
    const fresh = arr.filter((t) => now - t < 60_000);
    if (fresh.length) hits.set(ip, fresh);
    else hits.delete(ip);
  }
}, 60_000).unref();

// ----------------------------------------------------------------------------
// HTTP plumbing
// ----------------------------------------------------------------------------
function corsHeaders(req) {
  const origin = req.headers.origin;
  const h = {
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Client-Id, X-Admin-Key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (CONFIG.allowedOrigins.includes('*')) h['Access-Control-Allow-Origin'] = '*';
  else if (origin && CONFIG.allowedOrigins.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function send(req, res, status, body, extra = {}) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...corsHeaders(req),
    ...extra,
  });
  res.end(payload);
}

function readJson(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        if (size - c.length <= limit) reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        return; // keep draining but stop buffering
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// ----------------------------------------------------------------------------
// Live stream (SSE)
// ----------------------------------------------------------------------------
const streams = new Set();

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of streams) {
    try { res.write(msg); } catch { streams.delete(res); }
  }
}

setInterval(() => {
  for (const res of streams) {
    try { res.write(': ping\n\n'); } catch { streams.delete(res); }
  }
}, 25_000).unref();

// Re-broadcast when sealed wishes open so open tabs update without a refresh.
if (Number.isFinite(REVEAL_TS) && REVEAL_TS > Date.now()) {
  const delay = REVEAL_TS - Date.now();
  if (delay < 2 ** 31 - 1) {
    setTimeout(() => broadcast('reveal', { ornaments: ornaments.map(publicOrnament) }), delay + 500).unref();
  }
}

// ----------------------------------------------------------------------------
// Routes
// ----------------------------------------------------------------------------
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const route = url.pathname.replace(/\/+$/, '') || '/';

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(req));
    return res.end();
  }

  if (route === '/' || route === '/health') {
    return send(req, res, 200, { ok: true, ornaments: ornaments.length });
  }

  if (route === '/api/ornaments' && req.method === 'GET') {
    return send(req, res, 200, {
      ornaments: ornaments.map(publicOrnament),
      stats: stats(),
      limits: limits(),
    });
  }

  if (route === '/api/stream' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...corsHeaders(req),
    });
    res.write(`retry: 3000\n\n`);
    res.write(`event: hello\ndata: ${JSON.stringify(stats())}\n\n`);
    streams.add(res);
    req.on('close', () => streams.delete(res));
    return;
  }

  if (route === '/api/ornaments' && req.method === 'POST') {
    const ip = clientIp(req);
    if (rateLimited(ip)) return send(req, res, 429, { error: 'Slow down a little — try again in a minute.' });

    let body;
    try { body = await readJson(req); } catch (err) {
      const status = err.status || 400;
      if (status === 413) {
        res.on('finish', () => req.destroy());
        return send(req, res, 413, { error: err.message }, { Connection: 'close' });
      }
      return send(req, res, status, { error: err.message });
    }

    const clientId = clean(body.clientId, 64);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(clientId)) return send(req, res, 400, { error: 'Missing device id.' });

    const type = String(body.type || '');
    if (!ORNAMENT_TYPES.has(type)) return send(req, res, 400, { error: 'Unknown ornament.' });

    const color = COLOR_RE.test(String(body.color || '')) ? String(body.color).toLowerCase() : '#c1272d';
    const a = Number(body.a);
    const h = Number(body.h);
    if (!Number.isFinite(a) || !Number.isFinite(h)) return send(req, res, 400, { error: 'Bad position.' });

    const name = clean(body.name, CONFIG.nameMax);
    const message = clean(body.message, CONFIG.messageMax);
    if (!name) return send(req, res, 400, { error: 'Please add your name.' });
    if (isProfane(name) || isProfane(message)) {
      return send(req, res, 422, { error: 'Please keep it kind — that text can’t be used.' });
    }

    if (ornaments.length >= CONFIG.maxTotal) {
      return send(req, res, 409, { error: 'The tree is full! Thank you everyone.' });
    }
    if (ornaments.filter((o) => o.clientId === clientId).length >= CONFIG.maxPerDevice) {
      return send(req, res, 429, { error: `You’ve hung all ${CONFIG.maxPerDevice} of your ornaments. Thank you!` });
    }
    if (ornaments.filter((o) => o.ip === ip).length >= CONFIG.maxPerIp) {
      return send(req, res, 429, { error: 'This network has reached its ornament limit.' });
    }

    const TWO_PI = Math.PI * 2;
    const o = {
      id: crypto.randomBytes(8).toString('hex'),
      clientId,
      ip,
      type,
      color,
      a: ((a % TWO_PI) + TWO_PI) % TWO_PI,
      h: Math.min(0.94, Math.max(0.06, h)),
      name,
      message,
      sealed: !!body.sealed && !!message,
      createdAt: Date.now(),
    };

    try {
      await store.insert(o);
    } catch (err) {
      console.error('[store] insert failed:', err.message);
      return send(req, res, 503, { error: 'Could not save right now. Please try again.' });
    }
    ornaments.push(o);

    const pub = publicOrnament(o);
    broadcast('ornament', { ornament: pub, stats: stats() });
    return send(req, res, 201, { ornament: pub, stats: stats() });
  }

  const del = route.match(/^\/api\/ornaments\/([A-Za-z0-9]+)$/);
  if (del && req.method === 'DELETE') {
    const o = ornaments.find((x) => x.id === del[1]);
    if (!o) return send(req, res, 404, { error: 'Not found.' });
    const owner = safeEqual(req.headers['x-client-id'] || '', o.clientId);
    if (!owner && !isAdmin(req)) return send(req, res, 403, { error: 'Not allowed.' });
    try {
      await store.remove(o.id);
    } catch (err) {
      console.error('[store] remove failed:', err.message);
      return send(req, res, 503, { error: 'Could not remove right now.' });
    }
    ornaments = ornaments.filter((x) => x.id !== o.id);
    broadcast('remove', { id: o.id, stats: stats() });
    return send(req, res, 200, { ok: true, stats: stats() });
  }

  // Admin: full list with unredacted messages
  if (route === '/api/admin/ornaments' && req.method === 'GET') {
    if (!isAdmin(req)) return send(req, res, 401, { error: 'Invalid admin key.' });
    return send(req, res, 200, {
      ornaments: ornaments.map(({ ip, ...rest }) => rest).sort((a, b) => b.createdAt - a.createdAt),
      stats: stats(),
    });
  }

  return send(req, res, 404, { error: 'Not found.' });
}

// ----------------------------------------------------------------------------
// Boot
// ----------------------------------------------------------------------------
async function main() {
  try {
    ornaments = await store.load();
    console.log(`[boot] loaded ${ornaments.length} ornaments (${store.constructor.name})`);
  } catch (err) {
    console.error('[boot] could not load ornaments:', err.message);
    if (store instanceof SupabaseStore) process.exit(1);
  }
  if (!CONFIG.adminKey) console.warn('[boot] ADMIN_KEY not set — admin moderation is disabled.');
  if (store instanceof FileStore) {
    console.warn('[boot] Using JSON file storage. On Render free this is wiped on redeploy — set SUPABASE_URL and SUPABASE_SERVICE_KEY for permanent storage.');
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error('[error]', err);
      if (!res.headersSent) send(req, res, 500, { error: 'Server error.' });
      else res.end();
    });
  });
  server.keepAliveTimeout = 65_000;
  server.listen(CONFIG.port, () => console.log(`[boot] listening on :${CONFIG.port}`));

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main();
