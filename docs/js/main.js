import { createScene } from './scene.js';
import { PALETTE, TYPES, typeInfo, thumbnail } from './ornaments.js';
import { loadTree, postOrnament, deleteOrnament, connectStream, mine, profile } from './api.js';
import { createAudio } from './audio.js';
import { $, $$, toast, timeAgo, copyText, lockIcon, renderQr } from './ui.js';
import { drawQr } from './qr.js';

const cfg = window.TREE_CONFIG || {};
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- branding ---------- */
const schoolName = cfg.SCHOOL_NAME || 'Our School';
const short = (cfg.SCHOOL_SHORT || schoolName.slice(0, 3)).toUpperCase();
// Tolerant on purpose: if an element was removed from index.html, skip it instead of stopping the whole site.
const setText = (sel, value) => { const el = $(sel); if (el) el.textContent = value; };
setText('#school-name', schoolName);
setText('#boot-school', schoolName);
document.title = `${schoolName} Christmas Tree`;
if (cfg.BACKGROUND) document.documentElement.style.setProperty('--bg-url', `url("${cfg.BACKGROUND}")`);
const bgImg = document.querySelector('#bg .bg-img');
if (bgImg) bgImg.style.setProperty('--bg-url', `url("${cfg.BACKGROUND || ''}")`);
// The page already did this in a small early script (so the logo shows instantly); this is the backup.
for (const [crest, text] of [[$('#crest'), $('#crest-text')], [$('#boot-crest'), $('#boot-crest-text')]]) {
  if (!text) continue; // already replaced by the logo image
  if (cfg.CREST_IMAGE) {
    const img = new Image();
    img.src = cfg.CREST_IMAGE;
    img.alt = '';
    img.onerror = () => { img.replaceWith(text); text.textContent = short; };
    text.replaceWith(img);
  } else {
    text.textContent = short;
  }
}

/* ---------- state ---------- */
const S = {
  ornaments: new Map(),
  limits: { maxPerDevice: 5, nameMax: 30, messageMax: 40, revealAt: null, revealed: false },
  stats: { ornaments: 0, contributors: 0 },
  loaded: false,
  draft: { type: 'bauble', color: PALETTE[0].hex, a: 0, h: 0.45, placed: false },
  step: 1,
  selected: null,
  sending: false,
};
const myCount = () => mine.all().filter((id) => S.ornaments.has(id)).length;
const left = () => Math.max(0, S.limits.maxPerDevice - myCount());

/* ---------- scene ---------- */
const stage = $('#stage');
let scene;
try {
  scene = createScene(stage, { reducedMotion: reduced });
} catch (err) {
  console.error(err);
  $('#boot-note').textContent = 'Sorry, your browser could not start 3D graphics (WebGL).';
  $('.boot-bar').hidden = true;
  throw err;
}

/* ---------- boot splash ---------- */
let sceneReady = false;
let bootGone = false;
const bootEl = $('#boot');
function maybeHideBoot(force = false) {
  if (bootGone || (!force && (!sceneReady || !S.loaded))) return;
  bootGone = true;
  bootEl.classList.add('done');
  setTimeout(() => bootEl.remove(), 1000);
}
scene.onFirstFrame(() => { sceneReady = true; setTimeout(() => maybeHideBoot(), 700); });
setTimeout(() => maybeHideBoot(true), 7000);

/* ---------- helpers ---------- */
function setStats(stats) {
  if (!stats) return;
  S.stats = stats;
  $('#stat-ornaments').textContent = stats.ornaments;
  $('#stat-people').textContent = stats.contributors;
  $('#stat-people-label').textContent = stats.contributors === 1 ? 'classmate' : 'classmates';
}

function updateLeft() {
  const l = left();
  $('#left-label').textContent = l > 0 ? `${l} left` : '';
  $('#decorate-label').textContent = l > 0 ? 'Decorate the tree' : 'All ornaments hung';
  $('#btn-decorate').toggleAttribute('disabled', l === 0 && false);
}

function upsert(o, { animate = false, delay = 0 } = {}) {
  const existed = S.ornaments.has(o.id);
  S.ornaments.set(o.id, o);
  if (!existed) scene.addOrnament(o, { animate, delay, burst: animate });
  return !existed;
}

function drop(id) {
  S.ornaments.delete(id);
  scene.removeOrnament(id);
  mine.remove(id);
  if (S.selected === id) closeCard();
}

function wishText(o) {
  if (o.message) return o.message;
  if (o.sealed) return null;
  return '';
}

const revealLabel = () => {
  if (!S.limits.revealAt) return 'Christmas morning';
  const d = new Date(S.limits.revealAt);
  return Number.isNaN(+d) ? 'Christmas morning' : d.toLocaleDateString('en', { month: 'long', day: 'numeric' });
};

/* ---------- connection status ---------- */
const chip = $('#status-chip');
function showChip(text) { $('#status-text').textContent = text; chip.hidden = false; }
function hideChip() { chip.hidden = true; }

/* ---------- initial load ---------- */
async function boot() {
  try {
    const data = await loadTree({
      onSlow(attempt) {
        if (attempt === 1) showChip('Waking up the tree…');
        if (attempt === 1) $('#boot-note').textContent = 'Waking up the tree… this can take up to a minute.';
        if (attempt > 4) showChip('Still waking up — thank you for waiting…');
      },
    });
    S.limits = { ...S.limits, ...data.limits };
    data.ornaments.forEach((o, i) => upsert(o, { animate: !reduced && i < 60, delay: 0.5 + i * 0.03 }));
    setStats(data.stats);
    S.loaded = true;
    hideChip();
    updateLeft();
    $('#in-name').maxLength = S.limits.nameMax;
    $('#in-msg').maxLength = S.limits.messageMax;
    $('#name-count').textContent = `0 / ${S.limits.nameMax}`;
    $('#msg-count').textContent = `0 / ${S.limits.messageMax}`;
    $('#seal-help').textContent = `Hidden until ${revealLabel()}`;
    if (S.limits.revealed) $('#seal-row').hidden = true;
    maybeHideBoot();
    startStream();
    openFromHash();
  } catch (err) {
    console.error(err);
    showChip('Can’t reach the tree right now. Please reload.');
    maybeHideBoot(true);
  }
}

function startStream() {
  connectStream({
    onHello(stats) { setStats(stats); },
    onOrnament({ ornament, stats }) {
      const isNew = upsert(ornament, { animate: true });
      setStats(stats);
      updateLeft();
      // `S.sending` covers the moment our own ornament arrives over the stream before the POST reply does.
      if (isNew && !S.sending && !mine.has(ornament.id)) {
        toast(`${ornament.name || 'Someone'} hung a new ornament ✨`);
      }
      refreshDrawer();
    },
    onRemove({ id, stats }) { drop(id); setStats(stats); updateLeft(); refreshDrawer(); },
    onReveal({ ornaments }) {
      S.limits.revealed = true;
      $('#seal-row').hidden = true;
      ornaments.forEach((o) => { if (S.ornaments.has(o.id)) S.ornaments.set(o.id, o); });
      toast('Merry Christmas! 🎄 All sealed wishes are now open.');
      refreshDrawer();
      if (S.selected) showCard(S.selected);
    },
    onReconnect() {
      hideChip();
      loadTree().then((d) => {
        const ids = new Set(d.ornaments.map((o) => o.id));
        [...S.ornaments.keys()].forEach((id) => { if (!ids.has(id)) drop(id); });
        d.ornaments.forEach((o) => upsert(o, { animate: true }));
        setStats(d.stats);
        updateLeft();
        refreshDrawer();
      }).catch(() => {});
    },
    onError() { /* EventSource retries by itself; stay quiet */ },
  });
}

/* ---------- picking: tap vs drag ---------- */
let down = null;
const canvas = scene.canvas;
canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', (e) => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  const quick = performance.now() - down.t < 600;
  down = null;
  if (moved > 7 || !quick) return;
  onTap(e.clientX, e.clientY);
});

function onTap(x, y) {
  if (S.step === 2 && !$('#sheet').hidden) {
    const p = scene.pickTree(x, y);
    if (p) setSpot(p.a, p.h, true);
    return;
  }
  if (!$('#sheet').hidden) return;
  const id = scene.pickOrnament(x, y);
  if (id) openOrnament(id); else closeCard();
}

/* ---------- hover tooltip (mouse only) ---------- */
const tip = $('#tip');
let hoverRaf = 0;
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse' || e.buttons || !$('#sheet').hidden) { tip.hidden = true; return; }
  if (hoverRaf) return;
  const { clientX: x, clientY: y } = e;
  hoverRaf = requestAnimationFrame(() => {
    hoverRaf = 0;
    const id = scene.pickOrnament(x, y);
    stage.classList.toggle('pointing', !!id);
    if (!id) { tip.hidden = true; return; }
    const o = S.ornaments.get(id);
    const txt = wishText(o);
    tip.innerHTML = '';
    const s = document.createElement('strong');
    s.textContent = o.name || 'Someone';
    const sp = document.createElement('span');
    sp.textContent = txt === null ? 'Sealed wish 🔒' : (txt || 'Click to open');
    tip.append(s, sp);
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    tip.hidden = false;
  });
});
canvas.addEventListener('pointerleave', () => { tip.hidden = true; });

/* ---------- ornament card ---------- */
const card = $('#orn-card');
function showCard(id) {
  const o = S.ornaments.get(id);
  if (!o) return;
  const msg = $('#orn-card-msg');
  $('#orn-card-name').textContent = o.name || 'Someone';
  $('#orn-card-thumb').src = thumbnail(o.type, o.color);
  const txt = wishText(o);
  msg.className = 'orn-msg';
  msg.textContent = '';
  if (txt === null) {
    msg.classList.add('sealed');
    msg.append(lockIcon(), document.createTextNode(` Sealed wish — opens ${revealLabel()}`));
  } else {
    msg.textContent = txt ? `“${txt}”` : `Hung a ${typeInfo(o.type).label.toLowerCase()} on the tree.`;
  }
  $('#orn-card-meta').textContent = `${typeInfo(o.type).label} · ${timeAgo(o.createdAt)}`;
  $('#orn-card-remove').hidden = !mine.has(id);
  card.hidden = false;
}
function openOrnament(id) {
  S.selected = id;
  const o = S.ornaments.get(id);
  scene.setFocus(id);
  scene.focusAngle(o.a);
  showCard(id);
}
function closeCard() {
  S.selected = null;
  scene.setFocus(null);
  card.hidden = true;
}
$('#orn-card-close').addEventListener('click', closeCard);
$('#orn-card-remove').addEventListener('click', async () => {
  const id = S.selected;
  if (!id || !confirm('Remove your ornament from the tree?')) return;
  try {
    await deleteOrnament(id);
    drop(id);
    updateLeft();
    toast('Your ornament was removed.');
  } catch (err) {
    toast(err.message, 'error');
  }
});

/* ---------- decorate sheet ---------- */
const sheet = $('#sheet');
const STEP_TITLES = ['Choose an ornament', 'Pick a spot', 'Add your wish'];

function buildTray() {
  const tray = $('#tray');
  tray.innerHTML = '';
  TYPES.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tile';
    b.setAttribute('role', 'radio');
    b.dataset.type = t.id;
    const url = thumbnail(t.id, t.colorable ? S.draft.color : t.defaultColor);
    if (url) {
      const img = new Image();
      img.src = url;
      img.alt = '';
      b.appendChild(img);
    } else {
      const ph = document.createElement('div');
      ph.className = 'ph';
      ph.textContent = '🎄';
      b.appendChild(ph);
    }
    const l = document.createElement('span');
    l.textContent = t.label;
    b.appendChild(l);
    b.addEventListener('click', () => { S.draft.type = t.id; paintStep1(); });
    tray.appendChild(b);
  });
}

function buildSwatches() {
  const box = $('#swatches');
  box.innerHTML = '';
  PALETTE.forEach((p) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.setProperty('--c', p.hex);
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', p.label);
    b.dataset.hex = p.hex;
    b.addEventListener('click', () => { S.draft.color = p.hex; paintStep1(); refreshTrayThumbs(); });
    box.appendChild(b);
  });
}

function refreshTrayThumbs() {
  $$('.tile', $('#tray')).forEach((b) => {
    const t = typeInfo(b.dataset.type);
    if (!t.colorable) return;
    const img = b.querySelector('img');
    const url = thumbnail(t.id, S.draft.color);
    if (img && url) img.src = url;
  });
}

function paintStep1() {
  const info = typeInfo(S.draft.type);
  $$('.tile', $('#tray')).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.type === S.draft.type)));
  $$('.swatch', $('#swatches')).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.hex === S.draft.color)));
  $('#swatches-wrap').style.display = info.colorable ? '' : 'none';
  if (S.step >= 2 && S.draft.placed) pushGhost();
}

function ornColor() {
  const info = typeInfo(S.draft.type);
  return info.colorable ? S.draft.color : info.defaultColor;
}

function pushGhost() {
  scene.setGhost({ type: S.draft.type, color: ornColor(), a: S.draft.a, h: S.draft.h });
}

function setSpot(a, h, fromTap = false) {
  const TAU = Math.PI * 2;
  S.draft.a = ((a % TAU) + TAU) % TAU;
  S.draft.h = Math.min(0.94, Math.max(0.06, h));
  S.draft.placed = true;
  $('#step2-next').disabled = false;
  pushGhost();
  if (fromTap) scene.setAutoRotate(false);
}

function sheetInset() {
  scene.setInset(sheet.hidden ? 0 : sheet.offsetHeight + 28);
}

function goStep(n) {
  S.step = n;
  [1, 2, 3].forEach((i) => { $(`#step-${i}`).hidden = i !== n; });
  $('#sheet-title').textContent = STEP_TITLES[n - 1];
  $('#sheet-step').textContent = `${n} / 3`;
  $('#sheet-progress').style.width = `${(n / 3) * 100}%`;
  $('#form-error').hidden = true;
  if (n === 2) {
    if (!S.draft.placed) setSpot(scene.facingAngle(), 0.42);
    scene.setAutoRotate(false);
    stage.classList.add('placing');
  } else {
    stage.classList.remove('placing');
  }
  if (n === 3) $('#in-name').focus({ preventScroll: true });
  requestAnimationFrame(sheetInset);
}

function openSheet() {
  if (!S.loaded) { toast('The tree is still waking up — one moment…'); return; }
  if (left() === 0) { toast(`You’ve hung all ${S.limits.maxPerDevice} of your ornaments. Thank you! 💙`); return; }
  closeCard();
  closeDrawer();
  S.draft.placed = false;
  $('#step2-next').disabled = true;
  $('#in-name').value = profile.getName();
  $('#name-count').textContent = `${$('#in-name').value.length} / ${S.limits.nameMax}`;
  sheet.hidden = false;
  document.body.classList.add('sheet-open');
  paintStep1();
  goStep(1);
}

function closeSheet() {
  sheet.hidden = true;
  document.body.classList.remove('sheet-open');
  stage.classList.remove('placing');
  scene.setGhost(null);
  scene.setAutoRotate(true);
  sheetInset();
}

$('#btn-decorate').addEventListener('click', openSheet);
$('#sheet-close').addEventListener('click', closeSheet);
$('#sheet-back').addEventListener('click', () => { if (S.step === 1) closeSheet(); else goStep(S.step - 1); });
$('#step1-next').addEventListener('click', () => goStep(2));
$('#step2-next').addEventListener('click', () => goStep(3));

const NUDGE = { a: 0.14, h: 0.045 };
// On the visible (front) side of the tree, a larger angle `a` moves an ornament to the LEFT.
$('#nudge-left').addEventListener('click', () => setSpot(S.draft.a + NUDGE.a, S.draft.h));
$('#nudge-right').addEventListener('click', () => setSpot(S.draft.a - NUDGE.a, S.draft.h));
$('#nudge-up').addEventListener('click', () => setSpot(S.draft.a, S.draft.h + NUDGE.h));
$('#nudge-down').addEventListener('click', () => setSpot(S.draft.a, S.draft.h - NUDGE.h));

$('#in-name').addEventListener('input', (e) => { $('#name-count').textContent = `${e.target.value.length} / ${S.limits.nameMax}`; });
$('#in-msg').addEventListener('input', (e) => { $('#msg-count').textContent = `${e.target.value.length} / ${S.limits.messageMax}`; });

$('#step-3').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (S.sending) return;
  const err = $('#form-error');
  const name = $('#in-name').value.trim();
  const message = $('#in-msg').value.trim();
  if (!name) {
    err.textContent = 'Please add your name so friends know who hung it.';
    err.hidden = false;
    $('#in-name').focus();
    return;
  }
  err.hidden = true;
  S.sending = true;
  const btn = $('#btn-hang');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Hanging…';
  const slow = setTimeout(() => { btn.textContent = 'Waking up the tree…'; }, 4000);
  try {
    const res = await postOrnament({
      type: S.draft.type,
      color: ornColor(),
      a: S.draft.a,
      h: S.draft.h,
      name,
      message,
      sealed: $('#in-seal').checked && !!message,
    });
    profile.setName(name);
    mine.add(res.ornament.id);
    closeSheet();
    upsert(res.ornament, { animate: true });
    setStats(res.stats);
    updateLeft();
    refreshDrawer();
    scene.focusAngle(res.ornament.a);
    audio.chime();
    showPosted(res.ornament);
    $('#in-msg').value = '';
    $('#in-seal').checked = false;
    $('#msg-count').textContent = `0 / ${S.limits.messageMax}`;
  } catch (e2) {
    err.textContent = e2.message;
    err.hidden = false;
  } finally {
    clearTimeout(slow);
    S.sending = false;
    btn.disabled = false;
    btn.textContent = label;
  }
});

/* ---------- wishes drawer ---------- */
const drawer = $('#drawer');
function refreshDrawer() {
  if (drawer.hidden) return;
  const list = $('#wish-list');
  list.innerHTML = '';
  const items = [...S.ornaments.values()].sort((a, b) => b.createdAt - a.createdAt);
  $('#wish-empty').hidden = items.length > 0;
  items.forEach((o) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wish-item';
    const img = new Image();
    img.src = thumbnail(o.type, o.color);
    img.alt = '';
    const box = document.createElement('div');
    const who = document.createElement('div');
    who.className = 'who';
    who.textContent = o.name || 'Someone';
    const what = document.createElement('div');
    what.className = 'what';
    const t = wishText(o);
    if (t === null) { what.classList.add('sealed'); what.textContent = '🔒 Sealed wish'; } else what.textContent = t || typeInfo(o.type).label;
    box.append(who, what);
    b.append(img, box);
    b.addEventListener('click', () => { closeDrawer(); openOrnament(o.id); });
    li.appendChild(b);
    list.appendChild(li);
  });
}
function openDrawer() {
  if (!sheet.hidden) closeSheet();
  drawer.hidden = false;
  document.body.classList.add('drawer-open');
  refreshDrawer();
}
function closeDrawer() {
  drawer.hidden = true;
  document.body.classList.remove('drawer-open');
}
$('#btn-wishes').addEventListener('click', () => (drawer.hidden ? openDrawer() : closeDrawer()));
$('#drawer-close').addEventListener('click', closeDrawer);

/* ---------- share ---------- */
const shareUrl = () => location.origin + location.pathname;
const modal = $('#modal-share');
let lastFocus = null;
async function openShare() {
  lastFocus = document.activeElement;
  $('#share-link').value = shareUrl();
  $('#share-native').hidden = !navigator.share;
  modal.hidden = false;
  $('#share-copy').focus();
  const ok = await renderQr($('#qr-canvas'), shareUrl());
  $('.qr').hidden = !ok;
}
function closeShare() {
  modal.hidden = true;
  lastFocus?.focus?.();
}
// If this visitor has hung an ornament, Share reopens their personal share picture; otherwise the plain link/QR window.
$('#btn-share').addEventListener('click', () => {
  const mineOrn = mine.all().map((id) => S.ornaments.get(id)).filter(Boolean).sort((p, q) => q.createdAt - p.createdAt)[0];
  // Everyone gets the same window: own ornament if they have one, otherwise a generic invitation picture.
  showPosted(mineOrn || { type: 'star', color: '#fbad18', name: '', generic: true });
});
$('#share-close').addEventListener('click', closeShare);
modal.addEventListener('click', (e) => { if (e.target === modal) closeShare(); });
$('#share-copy').addEventListener('click', async () => {
  const ok = await copyText(shareUrl());
  toast(ok ? 'Link copied — share it with everyone! 🔗' : 'Press and hold the link to copy it.', ok ? 'info' : 'error');
});
$('#share-link').addEventListener('focus', (e) => e.target.select());
$('#share-native').addEventListener('click', () => {
  navigator.share({ title: `${schoolName} Christmas Tree`, text: 'Come hang an ornament on our school Christmas tree! 🎄', url: shareUrl() }).catch(() => {});
});

/* ---------- "your ornament is on the tree" share window ---------- */
const BUILD = '2026-12-07f';
let posted = null; // { el, img, blob, url, lastFocus }

const inviteText = () => `I just hung my ornament on our ${schoolName} Christmas tree! 🎄 Come and join us in decorating it: ${shareUrl()}`;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Draws the brand-coloured invitation picture: the visitor's ornament, the invitation and a QR code to the tree. */
async function makeShareImage(o) {
  const W = 1080;
  const H = 1350;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  try {
    await Promise.all([
      document.fonts.load('700 78px "Playfair Display"'),
      document.fonts.load('italic 600 78px "Playfair Display"'),
      document.fonts.load('500 34px Inter'),
    ]);
  } catch { /* fall back to system fonts */ }
  const serif = '"Playfair Display", Georgia, "Times New Roman", serif';
  const sans = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  // background
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#1d4fb3');
  bg.addColorStop(0.45, '#143980');
  bg.addColorStop(1, '#081a44');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // soft gold glow behind the ornament
  const glow = ctx.createRadialGradient(W / 2, 400, 30, W / 2, 400, 380);
  glow.addColorStop(0, 'rgba(251,173,24,0.42)');
  glow.addColorStop(1, 'rgba(251,173,24,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // snow
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 110; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.15 + rnd() * 0.5})`;
    ctx.beginPath();
    ctx.arc(rnd() * W, rnd() * H, 1.5 + rnd() * 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // gold frame
  ctx.strokeStyle = '#fbad18';
  ctx.lineWidth = 5;
  ctx.strokeRect(34, 34, W - 68, H - 68);
  ctx.strokeStyle = 'rgba(251,173,24,0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(54, 54, W - 108, H - 108);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // school name
  ctx.fillStyle = '#fbad18';
  ctx.font = `600 30px ${sans}`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '6px';
  ctx.fillText(schoolName.toUpperCase(), W / 2, 130, W - 200);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';

  // the visitor's ornament (rendered from the real 3D model)
  const url = thumbnail(o.type, o.color, 640);
  if (url) {
    try {
      const img = await loadImage(url);
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 40;
      ctx.shadowOffsetY = 18;
      ctx.drawImage(img, W / 2 - 210, 170, 420, 420);
      ctx.restore();
    } catch { /* leave the glow only */ }
  }

  // invitation: both title lines are shrunk (never cut off) so they stay inside the gold frame.
  const MAXW = W - 220;
  const a = 'decorating our ';
  const b = 'Christmas tree';
  let fs = 70;
  const widths = (size) => {
    ctx.font = `700 ${size}px ${serif}`;
    const w1 = ctx.measureText('Come and join us').width;
    const wa = ctx.measureText(a).width;
    ctx.font = `italic 600 ${size}px ${serif}`;
    const wb = ctx.measureText(b).width;
    return { w1, wa, wb };
  };
  let m = widths(fs);
  const widest = Math.max(m.w1, m.wa + m.wb);
  if (widest > MAXW) { fs = Math.floor(fs * (MAXW / widest)); m = widths(fs); }

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${fs}px ${serif}`;
  ctx.fillText('Come and join us', W / 2, 700);

  const x = (W - (m.wa + m.wb)) / 2;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${fs}px ${serif}`;
  ctx.fillText(a, x, 700 + fs * 1.2);
  ctx.fillStyle = '#fbad18';
  ctx.font = `italic 600 ${fs}px ${serif}`;
  ctx.fillText(b, x + m.wa, 700 + fs * 1.2);

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.font = `500 32px ${sans}`;
  ctx.fillText(o.name ? `Hung by ${o.name}` : 'Hang your own ornament today', W / 2, 700 + fs * 1.2 + 62, W - 200);

  // QR code panel (scan to open the tree)
  const QS = 280; // panel size
  const qx = (W - QS) / 2;
  const qy = 905;
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 10;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(qx - 14, qy - 14, QS + 28, QS + 28, 26); else ctx.rect(qx - 14, qy - 14, QS + 28, QS + 28);
  ctx.fill();
  ctx.restore();
  try {
    const qc = document.createElement('canvas');
    qc.width = QS;
    qc.height = QS;
    drawQr(qc, shareUrl(), { dark: '#143980', light: '#ffffff', margin: 1 });
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qc, qx, qy);
    ctx.imageSmoothingEnabled = true;
  } catch (err) { console.warn('QR failed', err); }

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = `600 30px ${sans}`;
  ctx.fillText('Scan to decorate the tree', W / 2, qy + QS + 62, W - 200);
  ctx.fillStyle = '#fbad18';
  ctx.font = `600 26px ${sans}`;
  ctx.fillText(shareUrl().replace(/^https?:\/\//, '').replace(/\/$/, ''), W / 2, qy + QS + 104, W - 200);

  const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
  return { blob, url: c.toDataURL('image/png') };
}

function ensurePosted() {
  if (posted) return posted;
  const el = document.createElement('div');
  el.className = 'modal';
  el.hidden = true;
  el.innerHTML = `
    <div class="modal-card glass posted" role="dialog" aria-modal="true" aria-labelledby="posted-title">
      <button class="icon-btn small modal-x" id="posted-x" type="button" aria-label="Close">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
      </button>
      <h2 id="posted-title">Your ornament is on the tree!</h2>
      <p class="muted">Invite your friends to come and decorate it too.</p>
      <div class="share-preview"><img id="posted-img" alt="Picture of your ornament with an invitation to decorate our Christmas tree" width="300" height="375"></div>
      <div class="share-actions">
        <button class="btn btn-primary wide" id="posted-share" type="button">Share with friends</button>
        <div class="row2">
          <button class="btn btn-glass" id="posted-facebook" type="button">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 8h3V4h-3a4 4 0 0 0-4 4v2H7v4h3v7h4v-7h3l1-4h-4V8.500c0-.3.200-.5.500-.5Z"/></svg>
            <span>Facebook</span>
          </button>
          <button class="btn btn-glass" id="posted-save" type="button">Save image</button>
        </div>
        <button class="link-btn" id="posted-done" type="button">Close</button>
        <p class="tiny">You can share again anytime with the Share button.</p>
      </div>
    </div>`;
  document.body.appendChild(el);
  posted = { el, img: el.querySelector('#posted-img'), blob: null, url: '', lastFocus: null };

  el.addEventListener('click', (e) => { if (e.target === el) closePosted(); });
  el.querySelector('#posted-x').addEventListener('click', closePosted);
  el.querySelector('#posted-done').addEventListener('click', () => closePosted());

  el.querySelector('#posted-share').addEventListener('click', async () => {
    const title = `${schoolName} Christmas Tree`;
    try {
      if (posted.blob) {
        const file = new File([posted.blob], 'my-christmas-ornament.png', { type: 'image/png' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title, text: inviteText() });
          return;
        }
      }
      if (navigator.share) {
        await navigator.share({ title, text: 'Come and join us in decorating our Christmas tree! 🎄', url: shareUrl() });
        return;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return; // the person closed the share sheet
    }
    const ok = await copyText(inviteText());
    toast(ok ? 'Invite copied — paste it to your friends! 🔗' : 'Could not copy. Use “Save image” and send it instead.', ok ? 'info' : 'error');
  });

  el.querySelector('#posted-save').addEventListener('click', () => {
    if (!posted.blob) { toast('The picture is still being made — one moment…'); return; }
    openSavePreview();
  });

  el.querySelector('#posted-facebook').addEventListener('click', () => {
    const u = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl())}&quote=${encodeURIComponent('Come and join us in decorating our Christmas tree! 🎄')}`;
    window.open(u, '_blank', 'noopener,width=640,height=560');
  });
  return posted;
}

/* Save-image preview: shows the final picture (with its QR code) before it is downloaded. */
let savePrev = null;
function ensureSavePreview() {
  if (savePrev) return savePrev;
  const el = document.createElement('div');
  el.className = 'modal';
  el.hidden = true;
  el.style.zIndex = '25';
  el.innerHTML = `
    <div class="modal-card glass posted save-preview" role="dialog" aria-modal="true" aria-labelledby="savep-title">
      <button class="icon-btn small modal-x" id="savep-x" type="button" aria-label="Close preview">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
      </button>
      <h2 id="savep-title">Save your picture</h2>
      <p class="muted">Anyone can scan the QR code to join in.</p>
      <img id="savep-img" alt="Preview of the picture to be saved, with a QR code to the Christmas tree">
      <div class="share-actions">
        <button class="btn btn-primary wide" id="savep-download" type="button">Download image</button>
        <button class="link-btn" id="savep-close" type="button">Back</button>
        <p class="tiny">On some phones: press and hold the picture, then choose “Save image”.</p>
      </div>
    </div>`;
  document.body.appendChild(el);
  savePrev = { el, img: el.querySelector('#savep-img') };
  const close = () => closeSavePreview();
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  el.querySelector('#savep-x').addEventListener('click', close);
  el.querySelector('#savep-close').addEventListener('click', close);
  el.querySelector('#savep-download').addEventListener('click', () => {
    if (!posted || !posted.blob) return;
    const href = URL.createObjectURL(posted.blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = 'wcc-christmas-tree-invite.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 4000);
    toast('Picture saved. 📥');
  });
  return savePrev;
}
function openSavePreview() {
  const sp = ensureSavePreview();
  sp.img.src = posted.url;
  sp.el.hidden = false;
  sp.el.querySelector('#savep-download').focus({ preventScroll: true });
}
function closeSavePreview() {
  if (!savePrev) return;
  savePrev.el.hidden = true;
  posted?.el.querySelector('#posted-save')?.focus?.({ preventScroll: true });
}

async function showPosted(o) {
  const p = ensurePosted();
  p.el.querySelector('#posted-title').textContent = o.generic ? 'Share our Christmas tree' : 'Your ornament is on the tree!';
  p.el.querySelector('.muted').textContent = o.generic ? 'Invite your friends to come and hang an ornament too.' : 'Invite your friends to come and decorate it too.';
  p.blob = null;
  p.img.removeAttribute('src');
  p.lastFocus = document.activeElement;
  p.el.hidden = false;
  p.el.querySelector('#posted-share').focus({ preventScroll: true });
  try {
    const { blob, url } = await makeShareImage(o);
    p.blob = blob;
    p.url = url;
    p.img.src = url;
  } catch (err) {
    console.warn('Could not make share picture', err);
  }
}

function closePosted(silent = false) {
  if (!posted) return;
  posted.el.hidden = true;
  if (savePrev) savePrev.el.hidden = true;
  posted.lastFocus?.focus?.();
  if (!silent && left() > 0) toast(`You can hang ${left()} more ornament${left() === 1 ? '' : 's'}. ✨`);
}

/* ---------- audio ---------- */
const audio = createAudio({ musicUrl: cfg.MUSIC_URL || '' });
const soundBtn = $('#btn-sound');
// Music credit (set MUSIC_CREDIT in config.js). Shown at the bottom, only while music plays.
const creditText = String(cfg.MUSIC_CREDIT || '').trim();
if (creditText) {
  const creditEl = document.createElement('p');
  creditEl.id = 'music-credit';
  creditEl.textContent = `♪ ${creditText}`;
  // Sits just above the Decorate / Share buttons and only shows while the music is playing.
  creditEl.style.cssText = 'position:fixed;z-index:4;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom, 0px) + 86px);margin:0;width:max-content;max-width:calc(100% - 24px);padding:6px 14px;border-radius:16px;background:rgba(8,26,68,.6);border:1px solid rgba(251,173,24,.34);color:#fff;font-size:11.5px;line-height:1.3;text-align:center;pointer-events:none;display:none;';
  document.body.appendChild(creditEl);
} else if (cfg.MUSIC_URL) {
  console.warn('MUSIC_URL is set but MUSIC_CREDIT is empty. Add the music credit/licence text to config.js.');
}
function paintSound(on) {
  const cr = document.getElementById('music-credit');
  if (cr) cr.style.display = on ? 'block' : 'none';
  soundBtn.setAttribute('aria-pressed', String(on));
  soundBtn.setAttribute('aria-label', on ? 'Turn music off' : 'Turn music on');
}
soundBtn.addEventListener('click', async () => {
  const wasOn = audio.isOn();
  if (!wasOn) paintSound(true); // show the change immediately; undo below if the browser refuses to play
  const on = await audio.toggle();
  paintSound(on);
  if (!wasOn && !on) toast('Could not play the music. Check the MUSIC_URL file name in config.js.', 'error', 6000);
});

// Music on by default. Browsers only allow sound after a first tap/click/key press, so we start it then.
// Set MUSIC_AUTOPLAY: false in config.js to keep it off until someone presses the speaker button.
async function startMusic() {
  if (audio.isOn()) return true;
  const on = await audio.toggle();
  paintSound(on);
  return on;
}
function armAutoplay() {
  const events = ['pointerup', 'touchend', 'keydown', 'click'];
  const stop = () => events.forEach((ev) => window.removeEventListener(ev, handler, true));
  async function handler(e) {
    stop();
    if (e.target && e.target.closest && e.target.closest('#btn-sound')) return; // the person is using the speaker button themselves
    await startMusic();
  }
  events.forEach((ev) => window.addEventListener(ev, handler, true));
}
if (cfg.MUSIC_AUTOPLAY !== false) {
  if (cfg.MUSIC_URL) startMusic().then((ok) => { if (!ok) armAutoplay(); }); // some browsers allow it straight away
  else armAutoplay();
}

/* ---------- keyboard ---------- */
stage.addEventListener('keydown', (e) => {
  const k = e.key;
  if (k === 'ArrowLeft') { scene.nudgeYaw(-0.18); e.preventDefault(); }
  else if (k === 'ArrowRight') { scene.nudgeYaw(0.18); e.preventDefault(); }
  else if (k === '+' || k === '=') { scene.zoomBy(0.88); e.preventDefault(); }
  else if (k === '-' || k === '_') { scene.zoomBy(1.14); e.preventDefault(); }
});
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (savePrev && !savePrev.el.hidden) closeSavePreview();
  else if (posted && !posted.el.hidden) closePosted();
  else if (!modal.hidden) closeShare();
  else if (!sheet.hidden) closeSheet();
  else if (!drawer.hidden) closeDrawer();
  else if (!card.hidden) closeCard();
});
window.addEventListener('resize', () => requestAnimationFrame(sheetInset));

/* ---------- deep link: #o=<id> opens an ornament ---------- */
function openFromHash() {
  const m = location.hash.match(/o=([A-Za-z0-9]+)/);
  if (m && S.ornaments.has(m[1])) setTimeout(() => openOrnament(m[1]), 1800);
}

buildTray();
buildSwatches();
paintStep1();
updateLeft();
boot();

// Handy for debugging in the console.
window.__tree = { scene, S };
console.info(`Christmas tree build ${BUILD}`);
