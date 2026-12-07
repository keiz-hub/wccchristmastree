import { createScene } from './scene.js';
import { PALETTE, TYPES, typeInfo, thumbnail } from './ornaments.js';
import { loadTree, postOrnament, deleteOrnament, connectStream, mine, profile } from './api.js';
import { createAudio } from './audio.js';
import { $, $$, toast, timeAgo, copyText, lockIcon, renderQr } from './ui.js';

const cfg = window.TREE_CONFIG || {};
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- branding ---------- */
const schoolName = cfg.SCHOOL_NAME || 'Our School';
const short = (cfg.SCHOOL_SHORT || schoolName.slice(0, 3)).toUpperCase();
$('#school-name').textContent = schoolName;
$('#boot-school').textContent = schoolName;
document.title = `${schoolName} Christmas Tree`;
if (cfg.BACKGROUND) document.documentElement.style.setProperty('--bg-url', `url("${cfg.BACKGROUND}")`);
document.querySelector('#bg .bg-img').style.setProperty('--bg-url', `url("${cfg.BACKGROUND || ''}")`);
for (const [crest, text] of [[$('#crest'), $('#crest-text')], [$('#boot-crest'), $('#boot-crest-text')]]) {
  if (cfg.CREST_IMAGE) {
    const img = new Image();
    img.src = cfg.CREST_IMAGE;
    img.alt = '';
    text.replaceWith(img);
  } else {
    text.textContent = short;
  }
}

/* ---------- state ---------- */
const S = {
  ornaments: new Map(),
  limits: { maxPerDevice: 1, nameMax: 30, messageMax: 40, revealAt: null, revealed: false },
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
  if (bootGone || !sceneReady || (!S.loaded && !force)) return;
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
      if (isNew && !mine.has(ornament.id)) {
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
$('#nudge-left').addEventListener('click', () => setSpot(S.draft.a - NUDGE.a, S.draft.h));
$('#nudge-right').addEventListener('click', () => setSpot(S.draft.a + NUDGE.a, S.draft.h));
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
    toast(left() > 0 ? `Hung! You have ${left()} more to place. ✨` : 'Hung! Thank you for decorating our tree. 💙');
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
$('#btn-share').addEventListener('click', openShare);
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

/* ---------- audio ---------- */
/*const soundBtn = $('#btn-sound');
soundBtn.addEventListener('click', async () => {
  const on = await audio.toggle();
  soundBtn.setAttribute('aria-pressed', String(on));
  soundBtn.setAttribute('aria-label', on ? 'Turn music off' : 'Turn music on');
});*/

const audio = createAudio({ musicUrl: cfg.MUSIC_URL || '' });
$('#btn-sound').addEventListener('click', async (e) => {
  const on = await audio.toggle();
  e.currentTarget.setAttribute('aria-pressed', String(on));
  e.currentTarget.setAttribute('aria-label', on ? 'Turn music off' : 'Turn music on');
});

/* ---------- keyboard ---------- */
stage.addEventListener('keydown', (e) => {
  const k = e.key;
  if (k === 'ArrowLeft') { scene.nudgeYaw(0.18); e.preventDefault(); }
  else if (k === 'ArrowRight') { scene.nudgeYaw(-0.18); e.preventDefault(); }
  else if (k === '+' || k === '=') { scene.zoomBy(0.88); e.preventDefault(); }
  else if (k === '-' || k === '_') { scene.zoomBy(1.14); e.preventDefault(); }
});
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!modal.hidden) closeShare();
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
