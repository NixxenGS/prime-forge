/* ============ PRIME FORGE — utilities ============ */
'use strict';
const DICE = [4, 6, 8, 10, 12];
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = (p = '') => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
const clone = o => JSON.parse(JSON.stringify(o));
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const idx = d => d ? DICE.indexOf(+d) + 1 : 0;          // d4=1 … d12=5, none=0
const dieAt = i => i <= 0 ? 0 : (i > 5 ? 13 : DICE[i - 1]); // 13 = "beyond d12"
const stepUp = d => d ? dieAt(idx(d) + 1) : 4;
const stepDown = d => dieAt(idx(d) - 1);
const dlabel = d => d ? (d > 12 ? '>d12' : 'd' + d) : '—';
const rollDie = n => 1 + Math.floor(Math.random() * n);
const plural = (n, w, p) => n + ' ' + (n === 1 ? w : (p || w + 's'));
const byId = (arr, id) => (arr || []).find(x => x && x.id === id);
const sum = a => a.reduce((x, y) => x + y, 0);
const now = () => new Date().toISOString();

const BAD_KEYS = ['__proto__', 'constructor', 'prototype'];
function getPath(obj, path) {
  if (!path) return obj;
  return path.split('.').reduce((o, k) => (o == null || BAD_KEYS.includes(k) ? undefined : o[k]), obj);
}
function setPath(obj, path, val) {
  const ks = path.split('.');
  if (ks.some(k => BAD_KEYS.includes(k))) return;
  let o = obj;
  for (let i = 0; i < ks.length - 1; i++) {
    const k = ks[i];
    if (o[k] == null || typeof o[k] !== 'object') o[k] = /^\d+$/.test(ks[i + 1]) ? [] : {};
    o = o[k];
  }
  o[ks[ks.length - 1]] = val;
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
/* Player-pack passphrase: salted SHA-256 via WebCrypto, stored as s256:<saltHex>:<hashHex>.
   Old packs carry a bare 32-bit hashStr value; those still verify (and unlocking removes the
   lock entirely, so no weak hash survives). New exports always write the salted form.
   Where WebCrypto is unavailable (non-secure context) export with a passphrase aborts with
   a toast rather than silently writing the weak hash. The lock is UI-level only: pack JSON
   is plaintext, so this protects the passphrase from recovery/reuse, not the setting. */
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
async function makeLockHash(pass) {
  if (!pass) return '';
  if (!crypto.subtle) throw new Error('no-subtle');   // never silently fall back to the weak hash
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(16))).map(b => b.toString(16).padStart(2, '0')).join('');
  return 's256:' + salt + ':' + await sha256Hex('primeforge-pack:' + salt + ':' + pass);
}
async function verifyLockHash(pass, stored) {
  if (!stored) return !pass;
  if (stored.startsWith('s256:')) {
    const [, salt, want] = stored.split(':');
    try { return await sha256Hex('primeforge-pack:' + salt + ':' + pass) === want; } catch (e) { return false; }
  }
  return hashStr('pf:' + pass) === stored;   // legacy pack
}
function moveItem(arr, i, dir) { const j = i + dir; if (j < 0 || j >= arr.length) return; const t = arr[i]; arr[i] = arr[j]; arr[j] = t; }
function slug(s) { return String(s || 'untitled').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/, '') || 'untitled'; }

/* ---------- die shapes (handbook-style faceted dice, original SVG) ---------- */
const DIE_SHAPE = {
  4: '<polygon class="face" points="16,2 30,28.5 2,28.5"/><path class="facet" d="M16 2 L16 28.5 M16 17 L2 28.5 M16 17 L30 28.5"/><polygon class="shade" points="16,2 30,28.5 16,28.5"/>',
  6: '<rect class="face" x="3.5" y="3.5" width="25" height="25" rx="2.5"/><path class="facet" d="M3.5 9 L9 3.5 M28.5 9 L23 3.5 M3.5 23 L9 28.5 M28.5 23 L23 28.5"/><rect class="shade" x="16" y="3.5" width="12.5" height="25"/>',
  8: '<polygon class="face" points="16,1.5 30.5,16 16,30.5 1.5,16"/><path class="facet" d="M1.5 16 H30.5 M16 1.5 L9 16 L16 30.5 M16 1.5 L23 16 L16 30.5"/><polygon class="shade" points="16,1.5 30.5,16 16,30.5"/>',
  10: '<polygon class="face" points="16,2 28.5,11 23.8,27.8 8.2,27.8 3.5,11"/><polygon class="shade" points="16,2 28.5,11 23.8,27.8 16,27.8"/>',
  12: '<polygon class="face" points="16,1.5 30,10.5 25,28.5 7,28.5 2,10.5"/><path class="facet" d="M9.5 9.5 L22.5 9.5 L26.5 20 L16 27 L5.5 20 Z M16 1.5 L9.5 9.5 M30 10.5 L22.5 9.5 M25 28.5 L16 27 M7 28.5 L5.5 20 M2 10.5 L9.5 9.5"/><polygon class="shade" points="16,1.5 30,10.5 25,28.5 16,27 22.5,9.5"/>'
};
const DIE_TY = { 4: 25, 6: 21.5, 8: 21.5, 10: 20.8, 12: 21.5 };
/* state: on | off | ghost | total | effect | hitch | doom */
function dieSvg(n, state = 'on', text) {
  n = +n;
  if (!DIE_SHAPE[n]) return `<span class="die-txt">${esc(dlabel(n))}</span>`;
  const t = text == null ? n : text;
  const fs = String(t).length > 1 ? 11 : 13.5;
  return `<svg class="die die-${n} ds-${state}" viewBox="0 0 32 32" aria-label="d${n}${text != null ? ' rolled ' + esc(text) : ''}" role="img">${DIE_SHAPE[n]}<text x="16" y="${DIE_TY[n]}" font-size="${fs}" text-anchor="middle">${esc(t)}</text></svg>`;
}
function diceRow(dice, state = 'on') { return (dice || []).map(d => dieSvg(d, state)).join(''); }

/* ---------- toasts & modal ---------- */
function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind; el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.classList.add('out'), 2600);
  setTimeout(() => el.remove(), 3100);
}
let MODAL_CB = null, MODAL_OPENER = null;
function openModal(title, bodyHtml, { wide = false, actions = '', onClose = null } = {}) {
  MODAL_CB = onClose; MODAL_OPENER = document.activeElement;
  const m = $('#modal');
  m.innerHTML = `<div class="modal-back" data-act="closeModal"></div>
  <div class="modal-card ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-act="closeModal" aria-label="Close">✕</button></div>
    <div class="modal-body">${bodyHtml}</div>
    ${actions ? `<div class="modal-foot">${actions}</div>` : ''}
  </div>`;
  m.classList.add('open');
  const f = m.querySelector('input,select,textarea,button:not(.icon-btn)'); if (f) setTimeout(() => f.focus(), 30);
}
function closeModal() { const m = $('#modal'); m.classList.remove('open'); m.innerHTML = ''; if (MODAL_OPENER && MODAL_OPENER.focus) MODAL_OPENER.focus(); MODAL_OPENER = null; if (MODAL_CB) { const cb = MODAL_CB; MODAL_CB = null; cb(); } }
document.addEventListener('keydown', e => {
  const m = $('#modal'); if (!m || !m.classList.contains('open')) return;
  if (e.key === 'Escape') { closeModal(); return; }
  if (e.key !== 'Tab') return;
  const f = $$('button,input,select,textarea,a[href]', m).filter(x => !x.disabled && x.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
function confirmBox(msg, onYes, yesLabel = 'Confirm') {
  openModal('Please confirm', `<p class="prose">${esc(msg)}</p>`, {
    actions: `<button class="btn ghost" data-act="closeModal">Cancel</button><button class="btn danger" id="cfYes">${esc(yesLabel)}</button>`
  });
  $('#cfYes').onclick = () => { closeModal(); onYes(); };
}
function promptBox(title, label, def, onOk, okLabel = 'Save') {
  openModal(title, `<label class="fld"><span>${esc(label)}</span><input id="pbIn" value="${esc(def || '')}"></label>`, {
    actions: `<button class="btn ghost" data-act="closeModal">Cancel</button><button class="btn" id="pbOk">${esc(okLabel)}</button>`
  });
  const go = () => { const v = $('#pbIn').value; closeModal(); onOk(v); };
  $('#pbOk').onclick = go;
  $('#pbIn').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
}

/* ---------- files ---------- */
function download(name, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
function pickFile(accept, cb) {
  const i = document.createElement('input');
  i.type = 'file'; i.accept = accept;
  i.onchange = () => { const f = i.files[0]; if (!f) return; const img = /image/.test(accept); if (f.size > (img ? 20 : 10) * 1024 * 1024) return toast('That file is too big (max ' + (img ? 20 : 10) + ' MB).', 'bad'); const r = new FileReader(); r.onload = () => cb(r.result, f); r.onerror = () => toast('Could not read that file.', 'bad'); if (img) r.readAsDataURL(f); else r.readAsText(f); };
  i.click();
}
function shrinkImage(dataUrl, max, cb) {
  const img = new Image();
  img.onload = () => {
    const s = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    cb(c.toDataURL('image/jpeg', 0.82));
  };
  img.onerror = () => cb(null);
  img.src = dataUrl;
}
