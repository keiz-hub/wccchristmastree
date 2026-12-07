/* Small UI helpers (no framework). */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function toast(message, kind = 'info', ms = 3800) {
  const host = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast' + (kind === 'error' ? ' error' : '');
  el.textContent = message;
  host.appendChild(el);
  while (host.children.length > 3) host.firstChild.remove();
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 450);
  }, ms);
}

export function timeAgo(ts) {
  const diff = Math.round((ts - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 45) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

export function lockIcon() {
  const wrap = document.createElement('span');
  wrap.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  return wrap.firstChild;
}

let qrLib = null;
function loadQrLib() {
  if (window.QRCode) return Promise.resolve(window.QRCode);
  if (qrLib) return qrLib;
  qrLib = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/qrcode@1.5.3/build/qrcode.min.js';
    s.async = true;
    s.onload = () => (window.QRCode ? resolve(window.QRCode) : reject(new Error('QR lib missing')));
    s.onerror = () => reject(new Error('QR lib failed to load'));
    document.head.appendChild(s);
  });
  return qrLib;
}

/** Draws a QR code; resolves false if the library could not load (the link still works). */
export async function renderQr(canvas, text) {
  try {
    const QR = await loadQrLib();
    await new Promise((resolve, reject) => {
      QR.toCanvas(canvas, text, { width: 168, margin: 0, color: { dark: '#143980', light: '#ffffff' } }, (err) => (err ? reject(err) : resolve()));
    });
    return true;
  } catch (err) {
    console.warn(err);
    return false;
  }
}
