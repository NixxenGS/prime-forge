/* ============ Store: database, factories, normalization, import/export ============ */
const STORE_KEY = typeof APP_MODE !== 'undefined' && APP_MODE === 'play' ? 'primeforge.play.v1' : 'primeforge.v1';
let DB = null;
let POOL = { own: [], opp: [], res: [], last: null, opRoll: null, scale: 0, oppScale: 0, staticDiff: null };


/* ---------- sanitizing untrusted data (imports, online docs, old saves) ---------- */
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const asArr = v => Array.isArray(v) ? v.filter(isObj) : [];
const asStr = v => typeof v === 'string' ? v : (v == null ? '' : String(v));
const asNum = (v, lo, hi, dflt) => { const n = Math.round(+v); return isNaN(n) ? dflt : clamp(n, lo, hi); };
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const safeId = v => typeof v === 'string' && SAFE_ID.test(v) && !BAD_KEYS.includes(v);
function cleanDeep(v, depth) { // drop dangerous keys, fix ids, clamp runaway counts
  if (!v || typeof v !== 'object' || depth > 12) return v;
  if (Array.isArray(v)) { v.forEach(x => cleanDeep(x, depth + 1)); return v; }
  for (const k of Object.keys(v)) {
    if (BAD_KEYS.includes(k)) { delete v[k]; continue; }
    if (k === 'id' && !safeId(v[k])) v[k] = uid('x_');
    else if (k === 'count' || k === 'spent' || k === 'beats' || k === 'used') v[k] = asNum(v[k], 0, 30, 0);
    else if (k === 'highlightCount') v[k] = asNum(v[k], 0, 6, 2);
    else cleanDeep(v[k], depth + 1);
  }
  return v;
}
function cleanPortrait(c) {
  if (c.portrait && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(c.portrait)) c.portrait = '';
  if (c.portrait && c.portrait.length > 900000) c.portrait = '';
}

function blankDB() {
  return { app: 'primeforge', version: 1, settings: {}, chars: {}, gm: {}, log: [], net: { name: '', tables: {}, shareRolls: true, cfg: null, site: '', uid: '' }, ui: { tab: 'vault', theme: 'auto', dsec: 'identity', settingId: null, charId: null, cview: 'build' } };
}
function loadDB() {
  let raw = null, bad = false;
  try { raw = localStorage.getItem(STORE_KEY); DB = raw ? JSON.parse(raw) : blankDB(); } catch (e) { bad = true; }
  if (!isObj(DB) || !isObj(DB.settings) || !isObj(DB.chars)) bad = true;
  if (bad) {
    if (raw) { try { localStorage.setItem(STORE_KEY + '.corrupt-' + Date.now(), raw); } catch (e) { } }
    DB = blankDB();
    setTimeout(() => toast('Your saved data was damaged, so Prime Forge started fresh. A copy of the damaged data was kept in browser storage.', 'bad'), 600);
  }
  const b = blankDB();
  for (const k in b) if (DB[k] == null) DB[k] = b[k];
  if (!isObj(DB.gm)) DB.gm = {};
  if (!Array.isArray(DB.log)) DB.log = [];
  DB.log = DB.log.filter(isObj).slice(0, 200);
  if (!isObj(DB.net)) DB.net = b.net;
  if (!isObj(DB.net.tables)) DB.net.tables = {};
  if (!isObj(DB.ui)) DB.ui = b.ui;
  for (const k in b.ui) if (DB.ui[k] == null) DB.ui[k] = b.ui[k];
  for (const id of Object.keys(DB.settings)) {
    const st = DB.settings[id];
    if (!isObj(st) || !safeId(id)) { delete DB.settings[id]; continue; }
    st.id = id; cleanDeep(st, 0); normalizeSetting(st);
  }
  for (const id of Object.keys(DB.chars)) {
    const c = DB.chars[id];
    if (!isObj(c) || !safeId(id)) { delete DB.chars[id]; continue; }
    c.id = id; cleanDeep(c, 0); cleanPortrait(c);
    const st = DB.settings[c.settingId]; if (st) normalizeChar(c, st);
  }
  for (const id of Object.keys(DB.gm)) { if (!isObj(DB.gm[id]) || !safeId(id)) delete DB.gm[id]; else { cleanDeep(DB.gm[id], 0); normalizeGM(DB.gm[id]); } }
}
let saveFail = false;
function doSave() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(DB)); saveFail = false; if (typeof netAfterSave === 'function') netAfterSave(); }
  catch (e) { if (!saveFail) toast('Browser storage is full. Export a backup and remove portraits or old characters.', 'bad'); saveFail = true; }
}
let saveTimer = null;
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { saveTimer = null; doSave(); }, 250); }
function flushSave() { if (saveTimer && DB) { clearTimeout(saveTimer); saveTimer = null; doSave(); } }
window.addEventListener('pagehide', flushSave);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
let storageWarned = false;
window.addEventListener('storage', e => {
  if (e.key === STORE_KEY && e.newValue && !storageWarned) { storageWarned = true; toast('Prime Forge changed in another tab. Reload this tab before editing, so neither copy overwrites the other.', 'bad'); }
});
function touch(o) { if (o) o.updated = now(); save(); }

/* ---------- factories ---------- */
function newSet(flavor) {
  const f = FLAVORS[flavor];
  return {
    id: uid('set_'), flavor, kind: f.kind, name: f.label, desc: '', prime: !!f.prime, traits: [],
    statements: false, sfx: flavor === 'sigassets' || flavor === 'distinctions' || flavor === 'powers', specialties: false, freeSpec: '',
    pyramid: false, split: false, create: clone(f.create)
  };
}
function newTrait(name = '') { return { id: uid('t_'), name, desc: '', sfx: [] }; }
function newSetting(name = 'Untitled setting') {
  const s = {
    id: uid('s_'), name, tagline: '', pitch: '', created: now(), updated: now(), lock: null,
    terms: clone(TERMS_DEFAULT), sets: [newSet('distinctions')], mods: {}, opt: {},
    dist: { rated: 'fixed', hinder: true, highlightSet: '', highlightCount: 2, library: [], libOnly: false },
    spec: { multiLevel: false, master: [] },
    stress: { tracks: [], shakenSet: '' },
    life: { a: '', best: [], flat: 0 },
    creation: { methods: { scratch: true, archetypes: false, pathways: false }, pool: 5, poolName: 'Creation points', sfxUnlocks: 2, stages: [] },
    lib: { powersets: [], abilities: [], gear: [], talents: [], archetypes: [], sfx: [] },
    vehicle: { traits: [], die: 8 },
    growth: { training: clone(TRAINING_DEFAULT), unlocks: clone(UNLOCK_DEFAULT) },
    notes: ''
  };
  MODS.forEach(m => { s.mods[m.id] = !!(m.on || m.always); (m.opts || []).forEach(o => { if (o.def !== undefined) s.opt[o.k] = o.def; }); });
  return s;
}
function normalizeSetting(s) {
  if (!isObj(s)) return s;
  s.name = asStr(s.name) || 'Untitled setting'; s.tagline = asStr(s.tagline); s.pitch = asStr(s.pitch); s.notes = asStr(s.notes);
  if (s.lock && !isObj(s.lock)) s.lock = { hash: '', at: '' };
  if (isObj(s.lock) && typeof s.lock.hash !== 'string') s.lock.hash = 's256:damaged:';   // fail closed, never confirm-unlock
  const d = newSetting();
  ['terms', 'dist', 'spec', 'stress', 'life', 'creation', 'lib', 'vehicle', 'growth'].forEach(k => {
    if (!s[k] || typeof s[k] !== 'object') s[k] = d[k];
    else for (const kk in d[k]) if (s[k][kk] == null) s[k][kk] = d[k][kk];
  });
  if (!isObj(s.mods)) s.mods = {}; if (!isObj(s.opt)) s.opt = {};
  ['dist', 'spec', 'stress', 'life', 'creation', 'lib', 'vehicle', 'growth', 'terms'].forEach(k => { if (!isObj(s[k])) s[k] = d[k]; });
  s.dist.library = asArr(s.dist.library); s.spec.master = Array.isArray(s.spec.master) ? s.spec.master.filter(x => typeof x === 'string') : [];
  s.stress.tracks = asArr(s.stress.tracks); s.life.best = Array.isArray(s.life.best) ? s.life.best.filter(x => typeof x === 'string') : [];
  s.creation.stages = asArr(s.creation.stages);
  ['powersets', 'abilities', 'gear', 'talents', 'archetypes', 'sfx'].forEach(k => { s.lib[k] = asArr(s.lib[k]); });
  s.lib.abilities.concat(s.lib.gear).forEach(a => { a.sfx = asArr(a.sfx); a.limits = asArr(a.limits); });
  s.lib.powersets.forEach(ps => { ps.powers = asArr(ps.powers); ps.sfx = asArr(ps.sfx); ps.limits = asArr(ps.limits); });
  s.vehicle.traits = asArr(s.vehicle.traits);
  if (!isObj(s.growth.training)) s.growth.training = clone(TRAINING_DEFAULT);
  if (!Array.isArray(s.growth.unlocks)) s.growth.unlocks = clone(UNLOCK_DEFAULT);
  s.creation.pool = asNum(s.creation.pool, 0, 50, 5); s.creation.sfxUnlocks = asNum(s.creation.sfxUnlocks, 0, 20, 2);
  MODS.forEach(m => { if (s.mods[m.id] == null) s.mods[m.id] = !!(m.on || m.always); if (m.always) s.mods[m.id] = true; (m.opts || []).forEach(o => { if (s.opt[o.k] == null && o.def !== undefined) s.opt[o.k] = o.def; }); });
  s.sets = asArr(s.sets).slice(0, 40);
  if (!s.sets.some(x => x.kind === 'distinctions')) s.sets.unshift(newSet('distinctions'));
  s.sets.forEach(x => {
    if (!safeId(x.id)) x.id = uid('set_');
    x.name = asStr(x.name); x.desc = asStr(x.desc);
    x.traits = asArr(x.traits).slice(0, 60);
    x.traits.forEach(t => { if (!safeId(t.id)) t.id = uid('t_'); t.name = asStr(t.name); t.desc = asStr(t.desc); t.sfx = asArr(t.sfx); });
    x.create = Object.assign(clone(FLAVORS[x.flavor] ? FLAVORS[x.flavor].create : {}), isObj(x.create) ? x.create : {});
  });
  s.creation.methods = Object.assign({ scratch: true, archetypes: false, pathways: false }, isObj(s.creation.methods) ? s.creation.methods : {});
  return s;
}
function newGM(s) {
  return { bank: 0, doom: [6, 6], crisis: [], gmcs: [], scene: { dists: [], temps: [] }, order: [], round: 1, timed: { beats: 4, used: 0, name: '' }, notes: '' };
}
function normalizeGM(g) {
  const d = newGM();
  for (const k in d) if (g[k] == null) g[k] = d[k];
  g.bank = asNum(g.bank, 0, 99, 0); g.round = asNum(g.round, 1, 999, 1);
  g.doom = (Array.isArray(g.doom) ? g.doom : []).filter(x => DICE.includes(+x)).slice(0, 12);
  g.crisis = asArr(g.crisis); g.crisis.forEach(cr => { cr.dice = (Array.isArray(cr.dice) ? cr.dice : []).filter(x => DICE.includes(+x)).slice(0, 12); });
  g.gmcs = asArr(g.gmcs); g.order = Array.isArray(g.order) ? g.order : [];
  if (!isObj(g.scene)) g.scene = d.scene;
  g.scene.dists = asArr(g.scene.dists); g.scene.temps = asArr(g.scene.temps);
  if (!isObj(g.timed)) g.timed = d.timed;
  g.timed.beats = asNum(g.timed.beats, 1, 30, 4); g.timed.used = asNum(g.timed.used, 0, 30, 0);
  g.notes = asStr(g.notes);
  return g;
}
function distSet(S) { return S.sets.find(x => x.kind === 'distinctions'); }
function T(S, k) { return (S && S.terms && S.terms[k]) || TERMS_DEFAULT[k]; }
function on(S, id) { return !!(S && S.mods && S.mods[id]); }

function defaultRating(S, set, i, method) {
  const cr = set.create || {};
  if (cr.mode === 'trade') {
    if (method === 'pathways' && S.creation.methods.pathways && isFirstOfMode(S, set, 'trade')) return cr.pathStart || 6;
    return i < (cr.baseCount || 3) ? (cr.baseline || 8) : (cr.extraBaseline || 6);
  }
  if (cr.mode === 'points') return cr.base || 4;
  if (cr.mode === 'array') return 0;
  if (cr.mode === 'peaks') return cr.fill || 6;
  return cr.startDie || 6;
}
function isFirstOfMode(S, set, mode) { const f = S.sets.find(x => x.kind === 'fixed' && x.create.mode === mode); return f && f.id === set.id; }

function newDistinction(name = '') { return { id: uid('d_'), name, desc: '', die: 8, hl: [], sfx: [], statement: '' }; }
function newSfx(name = '', text = '', unlocked = false) { return { id: uid('x_'), name, text, unlocked }; }
function newEntry(set) {
  const cr = set.create || {};
  const base = { id: uid('e_'), name: '', desc: '' };
  switch (set.kind) {
    case 'distinctions': return newDistinction();
    case 'open': return Object.assign(base, { die: cr.mode === 'peaks' ? (cr.fill || 6) : (cr.startDie || 6), statement: '', sfx: [] });
    case 'resources': return Object.assign(base, { type: 'prop', tags: ['', ''], die: 6, count: 2, spent: 0 });
    case 'powersets': return Object.assign(base, { origin: '', powers: [{ id: uid('p_'), name: '', die: 8 }], sfx: [], limits: [], shutdown: false });
    case 'abilities': return Object.assign(base, { die: 8, effect: 'Enhancement', descriptor: '', sfx: [], limits: set.flavor === 'gear' ? [{ id: uid('x_'), name: 'Gear', text: 'Earn a PP when this gear is lost, broken or stolen; no die or SFX until you recover or repair it.' }] : [], shutdown: false });
    case 'talents': return Object.assign(base, { activation: '', effect: '' });
  }
  return base;
}
function startPP(S) { const n = +S.opt.ppStart; return isNaN(n) ? 1 : n; }
function newChar(S) {
  const c = {
    id: uid('c_'), settingId: S.id, name: '', player: '', concept: '', desc: '', history: '', portrait: '', method: firstMethod(S), archetypeId: '',
    ratings: {}, base: {}, stmt: {}, specs: [], entries: {}, unlocks: {}, pp: startPP(S), hero: [], stress: {}, trauma: {},
    life: { dmg: 0, wounds: 0, stun: 0 }, temps: [], sessions: [], xp: { earned: 0, spent: 0, log: [] },
    milestones: [{ name: '', desc: '', x1: '', x3: '', x10: '' }, { name: '', desc: '', x1: '', x3: '', x10: '' }],
    growthPool: [], pathways: {}, vehicles: [], notes: '', shutdown: {}, created: now(), updated: now()
  };
  return normalizeChar(c, S);
}
function firstMethod(S) { const m = S.creation.methods; return m.scratch ? 'scratch' : m.archetypes ? 'archetype' : m.pathways ? 'pathways' : 'scratch'; }
function normalizeChar(c, S) {
  if (!isObj(c) || !S) return c;
  c.name = asStr(c.name); c.player = asStr(c.player); c.concept = asStr(c.concept);
  c.pp = asNum(c.pp, 0, 99, 1);
  cleanPortrait(c);
  const d = { ratings: {}, base: {}, stmt: {}, specs: [], entries: {}, unlocks: {}, hero: [], stress: {}, trauma: {}, life: { dmg: 0, wounds: 0, stun: 0 }, temps: [], sessions: [], xp: { earned: 0, spent: 0, log: [] }, growthPool: [], pathways: {}, vehicles: [], shutdown: {} };
  for (const k in d) if (c[k] == null || (Array.isArray(d[k]) ? !Array.isArray(c[k]) : !isObj(c[k]))) c[k] = d[k];
  c.hero = c.hero.filter(x => DICE.includes(+x)).map(Number).slice(0, 20);
  c.specs = asArr(c.specs).slice(0, 30); c.specs.forEach(sp => { sp.name = asStr(sp.name); sp.count = asNum(sp.count, 1, 6, 1); if (!DICE.includes(+sp.die)) sp.die = 6; });
  c.temps = asArr(c.temps).slice(0, 40); c.sessions = asArr(c.sessions).slice(0, 200);
  c.growthPool = (Array.isArray(c.growthPool) ? c.growthPool : []).filter(x => DICE.includes(+x)).slice(0, 30);
  c.vehicles = asArr(c.vehicles).slice(0, 10);
  if (!isObj(c.xp)) c.xp = d.xp;
  c.xp.earned = asNum(c.xp.earned, 0, 9999, 0); c.xp.spent = asNum(c.xp.spent, 0, 9999, 0);
  if (!Array.isArray(c.xp.log)) c.xp.log = [];
  if (!Array.isArray(c.milestones) || !c.milestones.length) c.milestones = [{ name: '', desc: '', x1: '', x3: '', x10: '' }, { name: '', desc: '', x1: '', x3: '', x10: '' }];
  S.sets.forEach(set => {
    if (set.kind === 'fixed') {
      if (!isObj(c.ratings[set.id])) c.ratings[set.id] = {};
      set.traits.forEach((t, i) => { if (c.ratings[set.id][t.id] == null) c.ratings[set.id][t.id] = defaultRating(S, set, i, c.method); });
    } else {
      if (!Array.isArray(c.entries[set.id])) {
        c.entries[set.id] = [];
        if (set.kind === 'distinctions') for (let i = 0; i < Math.min(10, set.create.count || 3); i++) c.entries[set.id].push(newDistinction());
      }
      c.entries[set.id] = asArr(c.entries[set.id]).slice(0, 60);
      c.entries[set.id].forEach(e => {
        if (!safeId(e.id)) e.id = uid('e_');
        e.name = asStr(e.name); e.desc = asStr(e.desc);
        if (e.die != null && !DICE.includes(+e.die)) e.die = 0;
        e.sfx = asArr(e.sfx); e.limits = asArr(e.limits);
        if (set.kind === 'resources') { e.tags = (Array.isArray(e.tags) ? e.tags : []).map(asStr).slice(0, 6); while (e.tags.length < 2) e.tags.push(''); e.count = asNum(e.count, 0, 12, 2); e.spent = asNum(e.spent, 0, 12, 0); }
        if (set.kind === 'powersets') { e.powers = asArr(e.powers).slice(0, 20); e.powers.forEach(p => { if (!safeId(p.id)) p.id = uid('p_'); p.name = asStr(p.name); if (!DICE.includes(+p.die)) p.die = 0; }); }
        if (Array.isArray(e.hl)) e.hl = e.hl.filter(x => typeof x === 'string').slice(0, 6); else if (e.hl != null) e.hl = [];
      });
    }
  });
  return c;
}
function charsOf(S) { return Object.values(DB.chars).filter(c => c.settingId === S.id).sort((a, b) => (a.name || '').localeCompare(b.name || '')); }
function traitRefs(S) { // all fixed-set traits as refs for pickers
  const out = [];
  S.sets.forEach(set => { if (set.kind === 'fixed') set.traits.forEach(t => out.push({ key: set.id + ':' + t.id, label: (t.name || 'Unnamed') + ' (' + set.name + ')', set, t })); });
  return out;
}
function ratingOfRef(S, c, key) {
  if (!key) return 0;
  const [sid, tid] = key.split(':');
  return +((c.ratings[sid] || {})[tid] || 0);
}

/* ---------- life points ---------- */
function lifeMax(S, c) {
  const a = ratingOfRef(S, c, S.life.a);
  const b = Math.max(0, ...(S.life.best || []).map(k => ratingOfRef(S, c, k)));
  return a + b + (+S.life.flat || 0);
}

/* ---------- import / export ---------- */
function envelope(type, data) { return JSON.stringify({ app: 'primeforge', type, version: 1, exported: now(), data }, null, 1); }
function exportBackup() { download('primeforge-backup-' + new Date().toISOString().slice(0, 10) + '.json', envelope('backup', { settings: DB.settings, chars: DB.chars, gm: DB.gm })); toast('Backup exported'); }
async function exportSetting(S, asPack, pass) {
  const s = clone(S);
  delete s.table;
  if (asPack) { try { s.lock = { hash: await makeLockHash(pass || ''), at: now() }; } catch (e) { return toast('This browser context can\'t hash a passphrase securely (needs https or localhost). Export without one, or from the live site.', 'bad'); } }
  download(slug(S.name) + (asPack ? '-player-pack' : '-setting') + '.json', envelope(asPack ? 'pack' : 'setting', { setting: s }));
  toast(asPack ? 'Player pack exported' : 'Setting exported');
}
function exportChar(c) {
  const S = DB.settings[c.settingId];
  const cc = clone(c); delete cc.table; delete cc.owner; delete cc.ownerName; delete cc.hidden; delete cc.docId;
  const ss = S ? clone(S) : null; if (ss) delete ss.table;
  download(slug(c.name || 'character') + '.json', envelope('character', { character: cc, setting: ss }));
  toast('Character exported');
}
function importText(text) {
  if (text.length > 10 * 1024 * 1024) return toast('That file is too big to import.', 'bad');
  let o;
  try { o = JSON.parse(text); } catch (e) { toast('That file isn\'t valid JSON.', 'bad'); return; }
  if (!o || o.app !== 'primeforge') { toast('That file wasn\'t made by Prime Forge.', 'bad'); return; }
  if (+o.version > 1) { toast('That file was made by a newer version of Prime Forge. Update the app first.', 'bad'); return; }
  const d = isObj(o.data) ? o.data : {};
  if (o.type === 'backup') {
    confirmBox('Merge this backup into your vault? Settings and characters with the same ID will be replaced.', () => {
      let ns = 0, nc = 0;
      if (isObj(d.settings)) for (const id of Object.keys(d.settings)) {
        const st = d.settings[id]; if (!isObj(st) || !safeId(id)) continue;
        st.id = id; delete st.table; cleanDeep(st, 0); DB.settings[id] = normalizeSetting(st); ns++;
      }
      if (isObj(d.chars)) for (const id of Object.keys(d.chars)) {
        const c = d.chars[id]; if (!isObj(c) || !safeId(id)) continue;
        c.id = id; delete c.table; delete c.owner; delete c.ownerName; delete c.hidden; cleanDeep(c, 0); cleanPortrait(c); DB.chars[id] = c; nc++;
      }
      if (isObj(d.gm)) for (const id of Object.keys(d.gm)) {
        if (!isObj(d.gm[id]) || !safeId(id)) continue;
        cleanDeep(d.gm[id], 0); DB.gm[id] = normalizeGM(d.gm[id]);
      }
      loadAfterImport(); toast(`Backup merged: ${plural(ns, 'setting')}, ${plural(nc, 'character')}.`);
    }, 'Merge');
  } else if (o.type === 'setting' || o.type === 'pack') {
    const s = d.setting; if (!isObj(s)) return toast('No setting found in that file.', 'bad');
    if (!safeId(s.id)) s.id = uid('s_');
    delete s.table; cleanDeep(s, 0);
    const go = (replace) => {
      if (!replace && DB.settings[s.id]) { s.id = uid('s_'); s.name = asStr(s.name) + ' (copy)'; }
      DB.settings[s.id] = normalizeSetting(s); DB.ui.settingId = s.id; DB.ui.tab = s.lock ? 'chars' : 'designer';
      loadAfterImport(); toast(s.lock ? 'Player pack imported. Make your character!' : 'Setting imported');
    };
    if (DB.settings[s.id]) {
      openModal('Setting already in your vault', `<p class="prose">You already have <b>${esc(DB.settings[s.id].name)}</b>. Replace it with the imported version, or keep both?</p>`,
        { actions: `<button class="btn ghost" id="impCopy">Keep both</button><button class="btn" id="impRep">Replace</button>` });
      $('#impCopy').onclick = () => { closeModal(); go(false); };
      $('#impRep').onclick = () => { closeModal(); go(true); };
    } else go(true);
  } else if (o.type === 'character') {
    const c = d.character; if (!isObj(c)) return toast('No character found in that file.', 'bad');
    if (!safeId(c.id)) c.id = uid('c_');
    cleanDeep(c, 0); cleanPortrait(c);
    const finish = () => {
      const S = DB.settings[c.settingId];
      if (S) normalizeChar(c, S);
      if (typeof netClaim === 'function') netClaim(c, S); else { delete c.table; delete c.owner; delete c.ownerName; delete c.hidden; }
      DB.chars[c.id] = c;
      DB.ui.settingId = c.settingId; DB.ui.charId = c.id; DB.ui.tab = 'chars'; DB.ui.cview = 'file';
      loadAfterImport(); toast('Character imported');
    };
    const go = () => {
      if (!DB.settings[c.settingId]) {
        if (isObj(d.setting)) {
          const es = d.setting;
          if (!safeId(es.id)) es.id = uid('s_');
          if (DB.settings[es.id]) { c.settingId = es.id; } // keep the vault copy; never silently overwrite it
          else { delete es.table; cleanDeep(es, 0); DB.settings[es.id] = normalizeSetting(es); c.settingId = es.id; toast('Its setting was added too'); }
          finish();
        } else toast('This character\'s setting isn\'t in your vault. Import the setting first.', 'bad');
      } else finish();
    };
    if (DB.chars[c.id]) confirmBox(`You already have ${asStr(DB.chars[c.id].name) || 'a character'} with this ID. Replace them with the imported version?`, go, 'Replace');
    else go();
  } else toast('Unknown file type.', 'bad');
}
function loadAfterImport() { Object.values(DB.settings).forEach(normalizeSetting); Object.values(DB.chars).forEach(c => { const s = DB.settings[c.settingId]; if (s) normalizeChar(c, s); }); Object.values(DB.gm).forEach(normalizeGM); doSave(); render(); }
function isLocked(S) { return !!(S && S.lock); }
