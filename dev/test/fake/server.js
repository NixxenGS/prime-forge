// Tiny stand-in for Firebase Auth + Firestore, for tests only. Mirrors the rules in firestore.rules.
const http = require('http');
const docs = new Map();            // path -> data
const clients = new Map();         // clientId -> { res, subs: Map(subId -> sub) }
const emails = new Map();          // 'g:'+email -> uid (Google), 'p:'+email -> {uid, pw} (password)
const providers = new Map();       // uid -> 'google.com' | 'password' | 'anonymous'
let seq = 0;
const nid = (p = '') => p + (++seq).toString(36) + Math.random().toString(36).slice(2, 8);
const clone = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o));
const isDel = v => v && typeof v === 'object' && v.__del === true;

function parent(path) { return path.split('/').slice(0, -1).join('/'); }
function segs(path) { return path.split('/'); }
function signedIn(uid) { return !!uid && providers.has(uid) && providers.get(uid) !== 'anonymous'; }
function denied() { const e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; return e; }

// ---- rules ----
function tableOf(path) { const s = segs(path); return s[0] === 'tables' ? docs.get('tables/' + s[1]) : null; }
function isGM(uid, path) { const t = tableOf(path); return !!(signedIn(uid) && t && t.gm === uid); }
function isMember(uid, path) { const s = segs(path); return signedIn(uid) && docs.has('tables/' + s[1]) && (docs.has(`tables/${s[1]}/members/${uid}`) || isGM(uid, path)); }
const keysOnly = (o, ks) => o && typeof o === 'object' && Object.keys(o).every(k => ks.includes(k));
const strMax = (v, n) => typeof v === 'string' && v.length <= n;
const atOk = v => typeof v === 'number' && v <= Date.now() + 300000 && v >= Date.now() - 604800000;  // fake serverTimestamp() is Date.now()
function allowRead(uid, path, data) {
  if (!signedIn(uid)) return false;
  const s = segs(path);
  if (s[0] === 'users') return s[1] === uid;
  if (s[0] === 'codes') return true;           // get only (list refused in query())
  if (s[0] !== 'tables') return false;
  if (s.length === 2) return !data || isMember(uid, path);   // meta is members-only; nonexistent reads as null (closed detection)
  const sub = s[2];
  if (sub === 'members' || sub === 'rolls' || sub === 'checks' || sub === 'private') return isMember(uid, path);
  if (sub === 'chars') return isGM(uid, path) || (isMember(uid, path) && (!data || data.hidden === false));
  return false;
}
function allowWrite(uid, path, before, after) {
  if (!signedIn(uid)) return false;
  const s = segs(path);
  if (s[0] === 'users') return s[1] === uid && !!after && keysOnly(after, ['name', 'tables'])
    && strMax(after.name || '', 40) && typeof (after.tables || {}) === 'object' && Object.keys(after.tables || {}).length <= 100;
  if (s[0] === 'codes') {
    if (!after) return !before || before.gm === uid;
    if (before) return before.gm === uid && after.gm === before.gm && after.table === before.table
      && keysOnly(after, ['table', 'gm', 'name', 'gmName', 'open', 'at'])
      && strMax(after.name || '', 80) && strMax(after.gmName || '', 40);
    const t = docs.get('tables/' + after.table);
    return after.gm === uid && !!t && t.gm === uid && keysOnly(after, ['table', 'gm', 'name', 'gmName', 'open', 'at'])
      && strMax(after.table, 64) && strMax(after.name || '', 80) && strMax(after.gmName || '', 40);
  }
  if (s[0] !== 'tables') return false;
  const tableShape = d => keysOnly(d, ['gm', 'gmName', 'name', 'open', 'closed', 'created', 'at', 'v'])
    && strMax(d.name || '', 80) && strMax(d.gmName || '', 40)
    && typeof (d.open === undefined ? true : d.open) === 'boolean' && typeof (d.closed || false) === 'boolean'
    && atOk(d.at || 0);
  if (s.length === 2) {
    if (!after) return !before || before.gm === uid;
    if (!before) return after.gm === uid && tableShape(after);
    return before.gm === uid && after.gm === before.gm && tableShape(after);
  }
  const sub = s[2], id = s[3];
  const gm = isGM(uid, path), mem = isMember(uid, path);
  if (sub === 'private') {
    if (!after) return gm || !before;
    return gm && keysOnly(after, ['json', 'updated', 'by', 'at'])
      && strMax(after.json || '', 950000) && strMax(after.updated || '', 64)
      && (after.by == null || after.by === uid) && atOk(after.at || 0);
  }
  if (sub === 'members') {
    if (!after) return !before || id === uid || gm;
    const t = tableOf(path);
    const shape = keysOnly(after, ['name', 'role', 'joined']) && strMax(after.name || '', 40) && (after.name || '').length > 0
      && after.role === (t && id === t.gm ? 'gm' : 'player') && typeof (after.joined || 0) === 'number';
    if (!before) return id === uid && !!t && (t.open !== false || gm) && shape;
    return id === uid && shape;
  }
  if (sub === 'chars') {
    if (!after) return !before || gm || (mem && before.owner === uid);
    const shape = keysOnly(after, ['owner', 'ownerName', 'name', 'hidden', 'json', 'updated', 'by', 'at'])
      && strMax(after.owner || '', 128) && strMax(after.ownerName || '', 60) && strMax(after.name || '', 80)
      && typeof (after.hidden || false) === 'boolean' && strMax(after.json || '', 950000)
      && strMax(after.updated || '', 64) && atOk(after.at || 0)
      && (after.by == null || after.by === uid);
    if (!shape) return false;
    if (!before) return mem && (gm || (after.owner === uid && after.hidden === false));
    return gm || (mem && before.owner === uid && after.owner === uid && after.hidden === false);
  }
  if (sub === 'checks') {
    if (!before) return gm && keysOnly(after, ['type', 'label', 'target', 'targetName', 'charId', 'charName', 'gm', 'first', 'both', 'turn', 'status', 'rounds', 'n', 'winner', 'margin', 'heroic', 'created', 'at'])
      && ['test', 'contest', 'other'].includes(after.type) && strMax(after.label || '', 120) && strMax(after.target || '', 128);
    if (!after) return gm;
    if (gm) return true;
    if (!mem || before.target !== uid || before.status !== 'open' || before.turn !== 'player') return false;
    const keys = new Set(Object.keys(before).concat(Object.keys(after)).filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k])));
    if ([...keys].some(k => !['rounds', 'n', 'turn', 'status', 'winner', 'margin', 'heroic', 'at'].includes(k))) return false;
    if (after.n !== before.n + 1) return false;
    const br = before.rounds || {}, ar = after.rounds || {}, k = 'r' + before.n;
    const rk = new Set(Object.keys(br).concat(Object.keys(ar)).filter(x => JSON.stringify(br[x]) !== JSON.stringify(ar[x])));
    const r = ar[k];
    const roundOk = r && keysOnly(r, ['side', 'who', 'total', 'effect', 'dice', 'hitches', 'botch', 'giveIn', 'static', 'at'])
      && r.side === 'player' && strMax(r.who || '', 80) && Number.isInteger(r.total) && r.total >= 0 && r.total <= 99
      && [0, 4, 6, 8, 10, 12].includes(r.effect || 0) && Number.isInteger(r.hitches || 0) && (r.hitches || 0) >= 0 && (r.hitches || 0) <= 20
      && Array.isArray(r.dice || []) && (r.dice || []).length <= 24;
    return [...rk].every(x => x === k) && roundOk
      && ['open', 'done'].includes(after.status)
      && (after.turn == null || ['gm', 'player'].includes(after.turn))
      && (after.winner == null || ['gm', 'player'].includes(after.winner))
      && Number.isInteger(after.margin || 0) && (after.margin || 0) >= 0 && (after.margin || 0) <= 99
      && Number.isInteger(after.heroic || 0) && (after.heroic || 0) >= 0 && (after.heroic || 0) <= 9;
  }
  if (sub === 'rolls') {
    if (!after) return gm || !before;
    if (before) return false;
    return mem && after.by === uid && keysOnly(after, ['by', 'who', 'name', 'text', 'at'])
      && strMax(after.who || '', 80) && strMax(after.name || '', 60) && strMax(after.text || '', 500)
      && atOk(after.at || 0);
  }
  return false;
}

// ---- data ops ----
function deepMerge(a, b) {
  const out = clone(a) || {};
  for (const k in b) {
    if (isDel(b[k])) delete out[k];
    else if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) out[k] = deepMerge(out[k], b[k]);
    else out[k] = clone(b[k]);
  }
  return out;
}
function applyUpdate(a, b) {
  const out = clone(a);
  for (const k in b) {
    const parts = k.split('.'); let o = out;
    for (let i = 0; i < parts.length - 1; i++) { if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {}; o = o[parts[i]]; }
    const last = parts[parts.length - 1];
    if (isDel(b[k])) delete o[last]; else o[last] = clone(b[k]);
  }
  return out;
}
function write(uid, path, after) {
  const before = docs.get(path);
  if (!allowWrite(uid, path, before, after)) throw denied();
  if (after) docs.set(path, after); else docs.delete(path);
  setImmediate(broadcast);
}
function query(uid, q) {
  const s = segs(q.path);
  if (s.length === 1 && (s[0] === 'tables' || s[0] === 'codes')) throw denied();
  let out = [];
  for (const [p, d] of docs) if (parent(p) === q.path) out.push({ id: segs(p).pop(), path: p, data: d });
  for (const [f, op, v] of (q.where || [])) out = out.filter(x => op === '==' ? x.data[f] === v : true);
  for (const x of out) if (!allowRead(uid, x.path, x.data)) throw denied();
  if (!out.length && s[0] === 'tables' && !isMember(uid, q.path) && !isGM(uid, q.path)) throw denied();
  if (q.orderBy) { const [f, dir] = q.orderBy; out = out.filter(x => x.data[f] !== undefined); out.sort((a, b) => ((a.data[f] > b.data[f]) - (a.data[f] < b.data[f])) * (dir === 'desc' ? -1 : 1)); }
  if (q.limit) out = out.slice(0, q.limit);
  return out.map(x => ({ id: x.id, data: x.data }));
}
function evalSub(sub) {
  try {
    if (sub.kind === 'doc') {
      const d = docs.get(sub.path);
      if (d && !allowRead(sub.uid, sub.path, d)) throw denied();
      if (!d && segs(sub.path)[0] === 'tables' && segs(sub.path).length > 2 && !isMember(sub.uid, sub.path)) throw denied();
      return { doc: d ? { id: segs(sub.path).pop(), data: d } : null };
    }
    return { docs: query(sub.uid, sub) };
  } catch (e) { return { error: { code: e.code || 'unknown', message: e.message } }; }
}
function push(c, msg) { c.res.write('data: ' + JSON.stringify(msg) + '\n\n'); }
function broadcast() {
  for (const c of clients.values()) for (const [id, sub] of c.subs) {
    const r = evalSub(sub); const j = JSON.stringify(r);
    if (j === sub.last) continue; sub.last = j;
    push(c, Object.assign({ subId: id }, r));
    if (r.error) c.subs.delete(id);
  }
}

function handle(o) {
  const uid = o.uid;
  switch (o.op) {
    case 'anon': { const u = nid('u_'); providers.set(u, 'anonymous'); return { uid: u }; }
    case 'google': { const k = 'g:' + o.email; if (!emails.has(k)) { const u = nid('g_'); emails.set(k, u); providers.set(u, 'google.com'); } return { uid: emails.get(k), email: o.email, provider: 'google.com', name: o.name || '' }; }
    case 'signup': {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o.email || '')) { const e = new Error('bad email'); e.code = 'auth/invalid-email'; throw e; }
      if (emails.has('p:' + o.email)) { const e = new Error('in use'); e.code = 'auth/email-already-in-use'; throw e; }
      if (!o.pw || o.pw.length < 6) { const e = new Error('weak'); e.code = 'auth/weak-password'; throw e; }
      const u = nid('p_'); emails.set('p:' + o.email, { uid: u, pw: o.pw }); providers.set(u, 'password'); return { uid: u, email: o.email, provider: 'password' };
    }
    case 'signin': {
      const a = emails.get('p:' + o.email);
      if (!a || a.pw !== o.pw) { const e = new Error('INVALID_LOGIN_CREDENTIALS'); e.code = 'auth/invalid-credential'; throw e; }
      return { uid: a.uid, email: o.email, provider: 'password' };
    }
    case 'reset': return {};
    case 'get': { const d = docs.get(o.path); if (d && !allowRead(uid, o.path, d)) throw denied(); if (!d && !allowRead(uid, o.path, { hidden: false })) throw denied(); return { doc: d ? { id: segs(o.path).pop(), data: d } : null }; }
    case 'query': return { docs: query(uid, o) };
    case 'set': { const before = docs.get(o.path); write(uid, o.path, o.merge ? deepMerge(before, o.data) : deepMerge({}, o.data)); return {}; }
    case 'update': { const before = docs.get(o.path); if (!before) { const e = new Error('No document to update: ' + o.path); e.code = 'not-found'; throw e; } write(uid, o.path, applyUpdate(before, o.data)); return {}; }
    case 'delete': { write(uid, o.path, null); return {}; }
    case 'add': { const id = nid('r_'); write(uid, o.path + '/' + id, deepMerge({}, o.data)); return { id }; }
    case 'sub': { const c = clients.get(o.client); if (!c) throw new Error('no client'); const sub = Object.assign({ uid }, o.sub); c.subs.set(o.subId, sub); const r = evalSub(sub); sub.last = JSON.stringify(r); setImmediate(() => { push(c, Object.assign({ subId: o.subId }, r)); if (r.error) c.subs.delete(o.subId); }); return {}; }
    case 'unsub': { const c = clients.get(o.client); if (c) c.subs.delete(o.subId); return {}; }
    case 'dump': return { docs: Object.fromEntries(docs) };
  }
  throw new Error('bad op ' + o.op);
}

const srv = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.url.startsWith('/events')) {
    const id = new URL(req.url, 'http://x').searchParams.get('client');
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(': hi\n\n');
    clients.set(id, { res, subs: new Map() });
    req.on('close', () => clients.delete(id));
    return;
  }
  let body = '';
  req.on('data', d => body += d);
  req.on('end', () => {
    let out, code = 200;
    try { out = handle(JSON.parse(body || '{}')); } catch (e) { code = 200; out = { error: { code: e.code || 'unknown', message: e.message } }; }
    res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
  });
});
srv.listen(+process.argv[2] || 0, '127.0.0.1', () => console.log('PORT ' + srv.address().port));
