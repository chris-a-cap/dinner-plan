import { createStore } from './store.js';

const $ = (s) => document.querySelector(s);
const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return addDays(x, -((x.getDay() + 6) % 7)); };
const slug = (s) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'meal';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (d) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const long = (d) => d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const weeksAgo = (dateStr) => Math.floor((mondayOf(new Date()) - mondayOf(parse(dateStr))) / (7 * 864e5));
const DAYNAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const TAGS = ['Leftovers', 'Eating out', 'Takeout'];

let store;
let weekStart = mondayOf(new Date());
let view = 'week';
let editing = null; // { date, tag, photo }
let drag = null;
let justDragged = false;

/* ---------- start ---------- */
async function init() {
  store = await createStore(() => render());
  if (store.mode === 'local') {
    banner('Demo mode: plans are saved only on this device. Connect Firebase (see README) to share with your wife.');
  }
  window.addEventListener('mp-error', (e) => banner('Sync problem: ' + e.detail));
  render();
  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => reg.update()).catch(() => {});
    // when a new version takes over, reload once so you are never stuck on an old copy
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !drag) location.reload(); });
  }
}
const APP_VERSION = '6';
function banner(msg) { const b = $('#banner'); b.textContent = msg; b.hidden = false; }

/* ---------- undo-able edits ---------- */
function commit(changes, msg) {
  const prev = {};
  for (const k of Object.keys(changes)) prev[k] = store.days.get(k) || null;
  for (const [k, v] of Object.entries(changes)) store.setDay(k, v);
  toast(msg, () => { for (const [k, v] of Object.entries(prev)) store.setDay(k, v); });
}
let toastTimer;
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Undo</button>' : ''}`;
  t.hidden = false;
  if (undo) t.querySelector('button').onclick = () => { undo(); t.hidden = true; };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 6000);
}

/* ---------- rendering ---------- */
function render() {
  document.body.dataset.view = view;
  $('#weekView').hidden = view !== 'week';
  $('#favView').hidden = view !== 'fav';
  $('#shopView').hidden = view !== 'shop';
  $('#weekNav').hidden = $('#weekTools').hidden = view !== 'week';
  $('#favNav').hidden = view !== 'fav';
  $('#shopNav').hidden = view !== 'shop';
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  if (view === 'week') renderWeek(); else if (view === 'shop') renderShop(); else renderFav();
}

/* ---------- grocery list ---------- */
// Reads lines like "2 onions", "1 cup chopped onion", "salt". No unit math: the same ingredient from
// different meals is simply listed on one line with each amount as written, e.g. "onion  2 + 1 cup".
const UNITS = 'cups?|c|tbsp|tablespoons?|tsp|teaspoons?|oz|ounces?|lbs?|pounds?|g|grams?|kg|ml|l|liters?|cloves?|cans?|packages?|pkg|bunch(?:es)?|pinch|slices?|sticks?|heads?|stalks?|sprigs?|dash|jars?|bags?|box(?:es)?|bottles?|cartons?|containers?';
const QTY = '(?:\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d*\\.?\\d+[¼½¾⅓⅔⅛]?|[¼½¾⅓⅔⅛])(?:\\s*-\\s*(?:\\d+/\\d+|\\d*\\.?\\d+))?';
const LINE_RE = new RegExp(`^\\s*(${QTY})?\\s*(${UNITS})?\\.?\\s+(?:of\\s+)?(.+)$`, 'i');
const PREP = /\b(chopped|diced|minced|sliced|fresh|large|medium|small|finely|roughly|peeled|grated|shredded|freshly|extra|big)\b/g;
function parseIngredient(line) {
  let s = line.replace(/^[\-•*\u2022]\s*/, '').trim();
  if (!s || /:$/.test(s)) return null;
  s = s.replace(/\([^)]*\)/g, '').replace(/,.*$/, '').trim(); // drop "(optional)" and ", chopped"
  const m = LINE_RE.exec(s);
  const qty = m && m[1] ? m[1].trim() : '', unit = m && m[2] ? m[2].trim() : '';
  const rawName = (m ? m[3] : s).trim();
  const label = rawName.replace(PREP, '').replace(/\s+/g, ' ').trim() || rawName;
  const key = label.toLowerCase().replace(/ies$/, 'y').replace(/oes$/, 'o').replace(/([^s])s$/, '$1').replace(/[^a-z0-9]+/g, '-');
  return { key, label, amount: `${qty} ${unit}`.trim() };
}
function buildShopping() {
  const today = fmt(new Date());
  const items = new Map(), missing = [];
  for (const date of [...store.days.keys()].sort()) {
    if (date < today) continue;
    const e = store.days.get(date);
    if (e.tag) continue;
    const r = store.recipes.get(e.rkey);
    const lines = r && r.ingredients ? r.ingredients.split('\n') : [];
    const parsed = lines.map(parseIngredient).filter(Boolean);
    if (!parsed.length) { missing.push({ date, name: e.name }); continue; }
    for (const p of parsed) {
      const it = items.get(p.key) || { key: p.key, label: p.label, amounts: [], meals: new Set() };
      if (p.amount) it.amounts.push(p.amount);
      it.meals.add(e.name);
      items.set(p.key, it);
    }
  }
  return { items: [...items.values()], missing };
}
function renderShop() {
  const { items, missing } = buildShopping();
  const sh = store.shopping, staples = sh.staples || {}, checked = sh.checked || {};
  const live = items.filter((i) => !staples[i.key]);
  const hidden = items.filter((i) => staples[i.key]);
  live.sort((a, b) => (!!checked[a.key] - !!checked[b.key]) || a.label.localeCompare(b.label));
  $('#shopSub').textContent = `${live.length} item${live.length === 1 ? '' : 's'} · meals from today on`;
  let html = '';
  if (missing.length) {
    html += `<div class="missing">No ingredients saved yet for: ${missing.map((m) => `<button type="button" data-open="${m.date}">${esc(m.name)}</button>`).join(' ')}</div>`;
  }
  if (!live.length && !missing.length) html += '<div class="empty">Nothing to buy yet.<br>Plan some dinners and add their ingredients.</div>';
  html += live.map((i) => `<div class="gi${checked[i.key] ? ' done' : ''}">
      <button type="button" class="check" data-gk="${esc(i.key)}" aria-label="Got it">${checked[i.key] ? '✓' : ''}</button>
      <div class="ct"><div class="gn">${esc(i.label)} <span class="ga">${esc(i.amounts.join(' + '))}</span></div>
      <div class="gs">${esc([...i.meals].join(', '))}</div></div>
      <button type="button" class="mini" data-staple="${esc(i.key)}" data-label="${esc(i.label)}">have it</button></div>`).join('');
  if (Object.keys(checked).length) html += '<div class="fbtns"><button type="button" class="btn" id="uncheckAll">Uncheck all</button></div>';
  if (hidden.length) {
    html += '<div class="gh">Pantry staples (hidden)</div>' + hidden.map((i) => `<div class="gi done">
      <div class="ct"><div class="gn">${esc(i.label)}</div></div>
      <button type="button" class="mini" data-unstaple="${esc(i.key)}">put back</button></div>`).join('');
  }
  $('#shopView').innerHTML = html;
}
$('#shopView').addEventListener('click', (e) => {
  const gk = e.target.closest('[data-gk]');
  if (gk) return store.setShopping({ checked: { [gk.dataset.gk]: store.shopping.checked[gk.dataset.gk] ? null : true } });
  const st = e.target.closest('[data-staple]');
  if (st) {
    const k = st.dataset.staple;
    store.setShopping({ staples: { [k]: st.dataset.label } });
    return toast(`${st.dataset.label} hidden: you always have it`, () => store.setShopping({ staples: { [k]: null } }));
  }
  const un = e.target.closest('[data-unstaple]');
  if (un) return store.setShopping({ staples: { [un.dataset.unstaple]: null } });
  const op = e.target.closest('[data-open]');
  if (op) return openSheet(op.dataset.open);
  if (e.target.closest('#uncheckAll')) store.setShopping({ checked: Object.fromEntries(Object.keys(store.shopping.checked).map((k) => [k, null])) });
});

function cardHtml(e, key) {
  const r = e.tag ? null : store.recipes.get(e.rkey);
  const bits = r ? [r.link && '🔗', r.notes && '📝', r.photo && '📷'].filter(Boolean).join(' ') : '';
  return `<div class="card${e.tag ? ' tag' : ''}${e.cooked ? ' done' : ''}" data-date="${key}">
    ${e.tag ? '' : `<button type="button" class="check" data-check="${key}" aria-label="Mark as cooked">${e.cooked ? '✓' : ''}</button>`}
    <div class="ct"><div class="cn">${esc(e.name)}</div>${bits ? `<div class="cm">${bits}</div>` : ''}</div></div>`;
}

function weekPanel(start) {
  const today = fmt(new Date());
  let html = '';
  for (let i = 0; i < 7; i++) {
    const date = addDays(start, i), key = fmt(date), e = store.days.get(key);
    html += `<div class="day${key === today ? ' today' : ''}${key < today ? ' past' : ''}" data-date="${key}">
      <div class="dl"><b>${DAYNAMES[i]}</b><span>${date.getDate()}</span></div>
      <div class="slot">${e ? cardHtml(e, key) : `<button type="button" class="add" data-add="${key}">＋ Add dinner</button>`}</div></div>`;
  }
  return `<div class="panel">${html}</div>`;
}

// The week view is a strip of three weeks (last, this, next) side by side; we slide the strip like a carousel.
let sliding = false;
function setTrack(dx, animate) {
  const t = $('#track');
  t.style.transition = animate ? 'transform .26s cubic-bezier(.22,.8,.3,1)' : 'none';
  t.style.transform = `translateX(calc(-33.3333% + ${dx}px))`;
}
function slideWeek(n) { // n = +1 next week, -1 last week
  if (sliding) return;
  sliding = true;
  setTrack(-n * $('#list').clientWidth, true);
  setTimeout(() => { weekStart = addDays(weekStart, 7 * n); sliding = false; render(); }, 270);
}

function renderWeek() {
  if (sliding) return;
  $('#title').textContent = `${short(weekStart)} – ${short(addDays(weekStart, 6))}`;
  const diff = Math.round((weekStart - mondayOf(new Date())) / (7 * 864e5));
  $('#sub').textContent = diff === 0 ? 'This week' : diff === 1 ? 'Next week' : diff === -1 ? 'Last week'
    : diff > 0 ? `In ${diff} weeks` : `${-diff} weeks ago`;
  $('#track').innerHTML = weekPanel(addDays(weekStart, -7)) + weekPanel(weekStart) + weekPanel(addDays(weekStart, 7));
  setTrack(0, false);
  if (drag) { const c = $(`.card[data-date="${drag.from}"]`); if (c) c.classList.add('dragging'); }
}

function stats() {
  const m = new Map();
  for (const [date, e] of store.days) {
    if (e.tag || !e.name) continue;
    const k = slug(e.name);
    const s = m.get(k) || { name: e.name, count: 0, last: '' };
    if (e.cooked) { s.count++; if (date > s.last) s.last = date; }
    s.name = e.name;
    m.set(k, s);
  }
  for (const [k, r] of store.recipes) if (!m.has(k)) m.set(k, { name: r.name, count: 0, last: '' });
  return m;
}

function renderFav() {
  const list = [...stats().values()].filter((s) => s.count > 0)
    .sort((a, b) => b.count - a.count || (b.last > a.last ? 1 : -1));
  let html = list.length ? list.map((s, i) => `<div class="fav"><div class="rank">${i + 1}</div>
      <div class="ct"><div class="cn">${esc(s.name)}</div>
      <div class="cm">Last cooked ${short(parse(s.last))}</div></div><div class="cnt">${s.count}×</div></div>`).join('')
    : '<div class="empty">Nothing here yet.<br>Tap the circle on a dinner card after you cook it and it will show up here.</div>';
  html += `<div class="fbtns"><button type="button" class="btn" id="exportBtn">Export my data</button>
    <button type="button" class="btn" id="linkBtn">Copy private link</button></div>
    <div class="cm" style="text-align:center;margin-top:18px">Dinner Plan version ${APP_VERSION}</div>`;
  $('#favView').innerHTML = html;
  $('#exportBtn').onclick = exportData;
  $('#linkBtn').onclick = copyLink;
}

function exportData() {
  const data = { exported: new Date().toISOString(), days: Object.fromEntries(store.days), recipes: Object.fromEntries(store.recipes) };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = `meal-planner-${fmt(new Date())}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function copyLink() {
  const link = location.origin + location.pathname + '#h=' + store.hid;
  try { await navigator.clipboard.writeText(link); toast('Private link copied. Send it only to your wife.'); }
  catch { prompt('Copy this private link:', link); }
}

/* ---------- navigation ---------- */
const goWeek = slideWeek;
$('#prev').onclick = () => slideWeek(-1);
$('#next').onclick = () => slideWeek(1);
$('#today').onclick = () => { weekStart = mondayOf(new Date()); render(); };
document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => { view = b.dataset.view; render(); window.scrollTo(0, 0); }));
$('#copyLast').onclick = () => {
  const changes = {};
  for (let i = 0; i < 7; i++) {
    const from = fmt(addDays(weekStart, i - 7)), to = fmt(addDays(weekStart, i)), e = store.days.get(from);
    if (e && !store.days.has(to)) changes[to] = { ...e, cooked: false };
  }
  if (!Object.keys(changes).length) return toast('Nothing to copy (last week is empty, or this week is already filled).');
  commit(changes, 'Copied last week');
};
// Swipe: the weeks follow your finger; let go past a quarter of the screen (or flick) to change week.
let sw = null;
const listEl = $('#list');
listEl.addEventListener('touchstart', (e) => {
  if (drag || sliding || e.touches.length !== 1) return;
  sw = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), dx: 0, mode: null };
}, { passive: true });
listEl.addEventListener('touchmove', (e) => {
  if (!sw || drag) return;
  const dx = e.touches[0].clientX - sw.x, dy = e.touches[0].clientY - sw.y;
  if (!sw.mode && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) sw.mode = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'h' : 'v';
  if (sw.mode === 'h') { sw.dx = dx; setTrack(dx, false); if (e.cancelable) e.preventDefault(); }
}, { passive: false });
const endSwipe = () => {
  if (!sw) return;
  const s = sw; sw = null;
  if (s.mode !== 'h') return;
  const W = listEl.clientWidth, v = s.dx / Math.max(1, Date.now() - s.t);
  if (s.dx < -W * 0.22 || v < -0.5) slideWeek(1);
  else if (s.dx > W * 0.22 || v > 0.5) slideWeek(-1);
  else setTrack(0, true);
};
listEl.addEventListener('touchend', endSwipe);
listEl.addEventListener('touchcancel', () => { if (sw && sw.mode === 'h') setTrack(0, true); sw = null; });
document.addEventListener('keydown', (e) => {
  if (e.target.matches('input,textarea') || !$('#sheet').hidden) return;
  if (e.key === 'ArrowLeft') goWeek(-1); else if (e.key === 'ArrowRight') goWeek(1);
});

/* ---------- list clicks ---------- */
$('#list').addEventListener('click', (e) => {
  if (justDragged) return;
  const chk = e.target.closest('[data-check]');
  if (chk) {
    const k = chk.dataset.check, en = store.days.get(k);
    if (en) store.setDay(k, { ...en, cooked: !en.cooked });
    return;
  }
  const add = e.target.closest('[data-add]');
  if (add) return openSheet(add.dataset.add);
  const card = e.target.closest('.card');
  if (card) openSheet(card.dataset.date);
});
$('#list').addEventListener('contextmenu', (e) => { if (e.target.closest('.card')) e.preventDefault(); });

/* ---------- drag and drop (mouse and touch) ---------- */
let press = null;
$('#list').addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.card');
  if (!card || e.target.closest('[data-check]') || (e.pointerType === 'mouse' && e.button !== 0)) return;
  press = { id: e.pointerId, x: e.clientX, y: e.clientY, from: card.dataset.date, card, touch: e.pointerType !== 'mouse' };
  if (press.touch) {
    card.classList.add('pressing'); // tiny squish so you can feel the hold registering
    press.timer = setTimeout(() => startDrag(e.clientX, e.clientY), 230);
  }
});
window.addEventListener('pointermove', (e) => {
  if (drag) return moveDrag(e.clientX, e.clientY);
  if (!press) return;
  const dist = Math.hypot(e.clientX - press.x, e.clientY - press.y);
  if (press.touch) { if (dist > 10) cancelPress(); } // finger moved first: it is a scroll or swipe
  else if (dist > 5) startDrag(e.clientX, e.clientY);
});
window.addEventListener('pointerup', () => { if (drag) endDrag(); cancelPress(); });
// If the system interrupts a drag (e.g. an edge gesture), still drop the card where the finger last was.
window.addEventListener('pointercancel', () => { if (drag) endDrag(!drag.over); cancelPress(); });
document.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
function cancelPress() {
  if (press) { clearTimeout(press.timer); press.card.classList.remove('pressing'); }
  press = null;
}

function startDrag(x, y) {
  if (!press) return;
  const card = press.card;
  card.classList.remove('pressing');
  const r = card.getBoundingClientRect();
  const ghost = card.cloneNode(true);
  ghost.classList.add('ghost');
  ghost.style.width = r.width + 'px';
  ghost.style.height = r.height + 'px';
  document.body.appendChild(ghost);
  drag = { from: press.from, ghost, dx: x - r.left, dy: y - r.top, over: null, edgeTimer: null, edgeDir: 0 };
  card.classList.add('dragging');
  document.body.classList.add('is-dragging');
  if (navigator.vibrate) navigator.vibrate(12);
  moveDrag(x, y);
  requestAnimationFrame(() => ghost.classList.add('lifted')); // animates the "pick up"
}
function setEdge(dir) {
  $('#edgeL').classList.toggle('active', dir < 0);
  $('#edgeR').classList.toggle('active', dir > 0);
}
function moveDrag(x, y) {
  drag.ghost.style.transform = `translate(${x - drag.dx}px, ${y - drag.dy}px)`;
  const row = document.elementFromPoint(x, y)?.closest('.day');
  const date = row && row.dataset.date !== drag.from ? row.dataset.date : null;
  if (date !== drag.over) {
    document.querySelectorAll('.day.over').forEach((d) => d.classList.remove('over'));
    if (date) { row.classList.add('over'); row.dataset.hint = store.days.has(date) ? '⇄ Swap' : 'Move here'; }
    drag.over = date;
  }
  const dir = x < 80 ? -1 : x > innerWidth - 80 ? 1 : 0; // hold near a screen edge to flip weeks
  if (dir !== drag.edgeDir) {
    clearTimeout(drag.edgeTimer);
    drag.edgeDir = dir;
    setEdge(dir);
    if (dir) drag.edgeTimer = setTimeout(function flip() {
      if (!drag) return;
      slideWeek(dir);
      if (navigator.vibrate) navigator.vibrate(10);
      drag.over = null;
      drag.edgeTimer = setTimeout(flip, 750);
    }, 330);
  }
}
function endDrag(cancelled) {
  const d = drag;
  clearTimeout(d.edgeTimer);
  setEdge(0);
  document.body.classList.remove('is-dragging');
  document.querySelectorAll('.day.over').forEach((x) => x.classList.remove('over'));
  drag = null;
  justDragged = true;
  setTimeout(() => (justDragged = false), 120);
  const ok = !cancelled && d.over && d.over !== d.from && store.days.get(d.from);
  // glide the card into its new slot (or back where it came from), then apply the change
  const target = $(`.day[data-date="${ok ? d.over : d.from}"] .slot`);
  const finish = () => {
    d.ghost.remove();
    if (ok) {
      const a = store.days.get(d.from), b = store.days.get(d.over);
      commit(b ? { [d.from]: b, [d.over]: a } : { [d.from]: null, [d.over]: a }, b ? 'Swapped' : 'Moved');
    } else render();
  };
  if (!target) return finish();
  const tr = target.getBoundingClientRect();
  d.ghost.classList.remove('lifted');
  d.ghost.classList.add('landing');
  d.ghost.style.transform = `translate(${tr.left}px, ${tr.top}px)`;
  setTimeout(finish, 170);
}

/* ---------- add / edit sheet ---------- */
const f = { name: $('#fName'), link: $('#fLink'), notes: $('#fNotes'), ingr: $('#fIngr') };

function openSheet(date) {
  const e = store.days.get(date);
  const r = e && !e.tag ? store.recipes.get(e.rkey) : null;
  editing = { date, tag: e && e.tag ? e.tag : null, photo: r ? r.photo || '' : '' };
  $('#sheetDate').textContent = long(parse(date));
  f.name.value = e && !e.tag ? e.name : '';
  f.link.value = r ? r.link || '' : '';
  f.notes.value = r ? r.notes || '' : '';
  f.ingr.value = r ? r.ingredients || '' : '';
  $('#moreActions').hidden = !e;
  $('#aCook').hidden = !(r && (r.link || r.notes || r.photo || r.ingredients));
  renderTags(); showPhoto(); $('#sugg').hidden = true;
  $('#sheet').hidden = false;
  if (!e) setTimeout(() => f.name.focus(), 50);
}
function closeSheet() { $('#sheet').hidden = true; editing = null; }
$('#backdrop').onclick = $('#aCancel').onclick = closeSheet;

function renderTags() {
  $('#tagChips').innerHTML = TAGS.map((t) => `<button type="button" class="${editing.tag === t ? 'on' : ''}" data-tag="${t}">${t}</button>`).join('');
  $('#mealFields').hidden = !!editing.tag;
}
$('#tagChips').addEventListener('click', (e) => {
  const t = e.target.dataset.tag;
  if (!t) return;
  editing.tag = editing.tag === t ? null : t;
  renderTags();
});

function showPhoto() {
  $('#fPrev').hidden = $('#fPhotoX').hidden = !editing.photo;
  if (editing.photo) $('#fPrev').src = editing.photo;
}
$('#fPhoto').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try { editing.photo = await shrink(file); showPhoto(); } catch { toast('Could not read that photo.'); }
};
$('#fPhotoX').onclick = () => { editing.photo = ''; showPhoto(); };
async function shrink(file) { // small JPEG so it fits inside the database record
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1100 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  let q = 0.72, out = c.toDataURL('image/jpeg', q);
  while (out.length > 600000 && q > 0.3) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
  return out;
}

/* autocomplete from past meals */
function suggestions(text) {
  const t = text.trim().toLowerCase();
  return [...stats().entries()]
    .filter(([, s]) => !t || s.name.toLowerCase().includes(t))
    .sort(([, a], [, b]) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 6);
}
function showSugg() {
  const items = suggestions(f.name.value).filter(([, s]) => s.name.toLowerCase() !== f.name.value.trim().toLowerCase());
  const ul = $('#sugg');
  ul.hidden = !items.length;
  ul.innerHTML = items.map(([k, s]) => {
    const meta = s.last ? `${s.count}× · ${weeksAgo(s.last) >= 3 ? `not for ${weeksAgo(s.last)} wks` : 'recent'}` : '';
    return `<li data-k="${esc(k)}"><span>${esc(s.name)}</span><small>${meta}</small></li>`;
  }).join('');
}
f.name.addEventListener('input', showSugg);
f.name.addEventListener('focus', showSugg);
$('#sugg').addEventListener('pointerdown', (e) => {
  const li = e.target.closest('li');
  if (!li) return;
  e.preventDefault();
  const s = stats().get(li.dataset.k), r = store.recipes.get(li.dataset.k);
  f.name.value = s.name;
  if (r) { f.link.value = r.link || ''; f.notes.value = r.notes || ''; f.ingr.value = r.ingredients || ''; editing.photo = r.photo || ''; showPhoto(); } // bring all saved details along
  $('#sugg').hidden = true;
});

$('#form').addEventListener('submit', (e) => {
  e.preventDefault();
  const date = editing.date, prev = store.days.get(date) || null;
  let entry;
  if (editing.tag) entry = { tag: editing.tag, name: editing.tag };
  else {
    const name = f.name.value.trim();
    if (!name) return f.name.focus();
    const rkey = slug(name);
    store.setRecipe(rkey, { name, link: f.link.value.trim(), notes: f.notes.value.trim(), ingredients: f.ingr.value.trim(), photo: editing.photo || '' });
    entry = { name, rkey, cooked: !!(prev && !prev.tag && prev.rkey === rkey && prev.cooked) };
  }
  closeSheet();
  commit({ [date]: entry }, 'Saved');
});
$('#aDelete').onclick = () => { const d = editing.date; closeSheet(); commit({ [d]: null }, 'Deleted'); };
$('#aRepeat').onclick = () => {
  const d = editing.date, e = store.days.get(d), to = fmt(addDays(parse(d), 7));
  closeSheet();
  if (store.days.has(to)) return toast('Next week already has a dinner on that day.');
  commit({ [to]: { ...e, cooked: false } }, `Repeated on ${short(parse(to))}`);
};
$('#aMove').onclick = () => {
  const m = $('#moveDate');
  m.value = editing.date;
  m.onchange = () => {
    const from = editing.date, to = m.value, a = store.days.get(from), b = store.days.get(to);
    if (!to || to === from || !a) return;
    closeSheet();
    commit(b ? { [from]: b, [to]: a } : { [from]: null, [to]: a }, b ? 'Swapped' : `Moved to ${short(parse(to))}`);
    weekStart = mondayOf(parse(to)); render();
  };
  try { m.showPicker(); } catch { m.focus(); m.click(); }
};

/* ---------- cooking view ---------- */
let wake = null;
$('#aCook').onclick = async () => {
  const e = store.days.get(editing.date), r = store.recipes.get(e.rkey);
  closeSheet();
  const link = r.link ? `<p><a class="btn" href="${esc(r.link)}" target="_blank" rel="noopener">Open recipe link ↗</a></p>` : '';
  $('#cook').innerHTML = `<button type="button" class="btn" id="cookX">← Back</button><h2>${esc(r.name)}</h2>${link}
    ${r.ingredients ? `<h3>Ingredients</h3><pre>${esc(r.ingredients)}</pre>` : ''}
    ${r.photo ? `<img src="${r.photo}" alt="">` : ''}${r.notes ? `<pre>${esc(r.notes)}</pre>` : ''}`;
  $('#cook').hidden = false;
  $('#cookX').onclick = () => { $('#cook').hidden = true; if (wake) { wake.release().catch(() => {}); wake = null; } };
  try { wake = await navigator.wakeLock.request('screen'); } catch { /* not supported: fine */ }
};

init();
