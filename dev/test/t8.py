# Round-2 upgrades: plain Powers, gear, split specialties, passphrase hashes,
# members-only table docs, legacy migration, legacy 6-char room codes, ex-member lockout.
import asyncio, subprocess, re, json
from playwright.async_api import async_playwright
import pathlib as _pl
ROOT = _pl.Path(__file__).resolve().parent.parent
OUT = ROOT / 'test' / 'out' / 't8'; OUT.mkdir(parents=True, exist_ok=True)
FAKE = (ROOT / 'test' / 'fake' / 'fake-firebase.js').read_text(encoding='utf-8')
SITE_CFG = "window.PF_FIREBASE = { apiKey: 'AIzaFakeKey123', authDomain: 'demo-forge.firebaseapp.com', projectId: 'demo-forge', appId: '1:1:web:abc' };"
problems = []

async def mkpage(browser, name, port):
    ctx = await browser.new_context(viewport={'width': 1280, 'height': 900})
    await ctx.add_init_script(f"window.FAKE_FB_URL='http://127.0.0.1:{port}';" + SITE_CFG + FAKE)
    await ctx.route('**/firebase-config.js', lambda route: route.fulfill(content_type='text/javascript', body='window.PF_FIREBASE = null;'))
    pg = await ctx.new_page()
    pg.on('pageerror', lambda e: problems.append(f'{name} pageerror: {e}'))
    pg.on('console', lambda m: problems.append(f'{name} console {m.type}: {m.text}') if m.type in ('error', 'warning') else None)
    return pg

async def until(pg, js, what, timeout=9000):
    try: await pg.wait_for_function(js, timeout=timeout)
    except Exception:
        info = await pg.evaluate("JSON.stringify({status: NET.status, tables: DB.net.tables, joining: NET.joining, tab: DB.ui.tab, toasts: [...document.querySelectorAll('#toasts > *')].map(t => t.textContent)})")
        raise AssertionError('timed out waiting for: ' + what + '\n' + info)

async def signup(pg, name, email, pw):
    await until(pg, "!!document.querySelector('[data-act=netAuthMode][data-m=up]')", 'auth panel')
    await pg.click('[data-act="netAuthMode"][data-m="up"]')
    await pg.fill('[data-bind="N.name"]', name)
    await pg.fill('[data-bind="N.email"]', email)
    await pg.fill('#netPw', pw)
    await pg.click('[data-act="netEmailGo"]')
    await until(pg, "NET.status === 'online' && !!NET.user", f'{name} signed up')

async def main():
    srv = subprocess.Popen(['node', str(ROOT / 'test' / 'fake' / 'server.js')], stdout=subprocess.PIPE, text=True)
    port = int(re.search(r'PORT (\d+)', srv.stdout.readline()).group(1))
    import socket
    sk = socket.socket(); sk.bind(('127.0.0.1', 0)); hport = sk.getsockname()[1]; sk.close()
    web = subprocess.Popen(['python3', '-m', 'http.server', str(hport), '--bind', '127.0.0.1'], cwd=ROOT / 'dist', stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    GM_URL = f'http://127.0.0.1:{hport}/prime-forge.html'; PLAY_URL = f'http://127.0.0.1:{hport}/play.html'
    await asyncio.sleep(0.7)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            gm = await mkpage(b, 'gm', port)
            await gm.goto(GM_URL); await gm.wait_for_timeout(400)

            # ---------- offline: Powers / gear / split / passphrase ----------
            r = await gm.evaluate("""async () => {
              const out = {};
              const S = newSetting('Proof'); DB.settings[S.id] = S; DB.ui.settingId = S.id;
              const pw = newSet('powers'), gr = newSet('gear'), sk = newSet('skills');
              sk.traits = ['Fight','Sneak'].map(n => newTrait(n)); sk.specialties = true; sk.split = true;
              S.sets.push(pw, gr, sk); S.spec.multiLevel = true;
              const C = newChar(S); C.name = 'Proof'; DB.chars[C.id] = C; DB.ui.charId = C.id;
              C.entries[pw.id] = [Object.assign(newEntry(pw), {name:'Flight', die:10}), Object.assign(newEntry(pw), {name:'Armor', die:8})];
              let bg = budget(S, C);
              out.powerRow = bg.groups.find(g => g.setId === pw.id).rows[0];
              out.poolParts = bg.groups[0].rows.find(x => x.parts).parts;
              C.entries[pw.id].push(Object.assign(newEntry(pw), {name:'Weak', die:4}));
              out.belowD6 = budget(S, C).groups.find(g => g.setId === pw.id).warns.join(' ');
              C.entries[pw.id].pop();
              const gear = newEntry(gr); gear.name = 'Compound Bow'; gear.descriptor = 'Tricked-Out';
              gear.sfx = [newSfx('Called Shot', 'Spend a PP to step up the effect die.', true)];
              C.entries[gr.id] = [gear];
              out.gearLimit = gear.limits.map(x => x.name);
              out.gearWarns = budget(S, C).groups.find(g => g.setId === gr.id).warns;
              gear.limits = [];
              out.gearNoLimit = budget(S, C).groups.find(g => g.setId === gr.id).warns.join(' ');
              // split specialty pool: skill + specialty must share a setKey (second die costs PP)
              C.ratings[sk.id] = {}; sk.traits.forEach(t => C.ratings[sk.id][t.id] = 6);
              C.specs = [{id:'sp_proof', setId: sk.id, traitId: sk.traits[0].id, name:'Dueling', die:10, count:1}];
              POOL.own = []; A.poolTrait({dataset:{set: sk.id, t: sk.traits[0].id}}); A.poolSpec({dataset:{id:'sp_proof'}});
              out.poolKeys = POOL.own.map(x => x.setKey); out.poolCost = poolCost(POOL.own);
              // passphrase: new salted hash + legacy verification
              const h = await makeLockHash('gm123');
              out.hashFmt = h.split(':')[0]; out.hashLen = h.length;
              out.verifyNew = await verifyLockHash('gm123', h);
              out.verifyWrong = await verifyLockHash('nope', h);
              out.verifyLegacy = await verifyLockHash('gm123', hashStr('pf:gm123'));
              const h2 = await makeLockHash('gm123'); out.salted = h !== h2;
              // fresh-roll guard: no turnSeen -> no lock-in of a pre-turn roll
              POOL.last = { at: Date.now(), charId: C.id, results: [], hero: [], resRolls: [] };
              NET.turnSeen = {};
              out.freshNoTurn = netFreshRoll({id:'chk1', rounds:[], charId: C.id}, 'tidX');
              save(); render();
              return out;
            }""")
            assert r['powerRow']['have'] == 5 and r['powerRow']['need'] == 4, r  # d10+d8 = 3+2 steps, 4 free
            assert ['Extra power steps', 1] in r['poolParts'], r
            assert 'below d6' in r['belowD6'], r
            assert r['gearLimit'] == ['Gear'] and r['gearWarns'] == [], r
            assert 'Limit: Gear' in r['gearNoLimit'], r
            assert r['poolKeys'][0] == r['poolKeys'][1] and r['poolKeys'][0] and r['poolCost'] == 1, r
            assert r['hashFmt'] == 's256' and r['verifyNew'] and not r['verifyWrong'] and r['verifyLegacy'] and r['salted'], r
            assert r['freshNoTurn'] is None, r

            # designer + rules render with the new flavors, no page errors
            await gm.evaluate("DB.ui.tab='designer'; DB.ui.dsec='traits'; render()"); await gm.wait_for_timeout(300)
            txt = await gm.evaluate("document.body.innerText")
            assert 'Gear (abilities as gear)' in txt and 'Powers' in txt, txt[:400]
            await gm.evaluate("DB.ui.tab='rules'; render()"); await gm.wait_for_timeout(300)
            txt = await gm.evaluate("document.body.innerText")
            assert 'Limit: Gear' in txt, txt[:400]
            await gm.screenshot(path=str(OUT / '01-rules.png'), full_page=True)

            # ---------- online: campaign, legacy code, lockout, migration ----------
            await gm.evaluate("""() => { const s = newSetting('Legacy Bay'); const a = newSet('attributes');
              a.traits = ['Body','Mind'].map(n => newTrait(n)); s.sets.push(a);
              DB.settings[s.id] = s; DB.ui.settingId = s.id; DB.ui.tab = 'online'; save(); render(); }""")
            await signup(gm, 'Nixxen', 'nixxen@example.com', 'firelord1')
            await gm.click('[data-act="netCreate"]'); await gm.click('#cfYes')
            await until(gm, "Object.keys(DB.net.tables).length === 1 && Object.values(DB.net.tables).some(t => t.code)", 'campaign online')
            tid = await gm.evaluate("Object.keys(DB.net.tables)[0]")
            code = await gm.evaluate(f"DB.net.tables['{tid}'].code")
            assert re.fullmatch(r'[A-Z2-9]{8}', code), code

            # a legacy 6-char code doc (peek fields) still joins
            await gm.evaluate(f"""async () => {{ await NET.db.collection('codes').doc('K7QM2X').set({{ table: '{tid}', gm: netUid(), name: 'Legacy Bay', gmName: 'Nixxen', open: true, at: Date.now() }}); }}""")
            p1 = await mkpage(b, 'p1', port)
            await p1.goto(PLAY_URL + '#code=K7Q-M2X'); await p1.wait_for_timeout(300)
            await signup(p1, 'Sam', 'sam@example.com', 'appa4ever')
            await until(p1, "!!document.querySelector('#netJoinName')", 'join card from legacy code')
            await p1.click('[data-act="netJoinGo"]')
            await until(p1, f"!!DB.net.tables['{tid}'] && Object.values(DB.settings).some(s => s.table === '{tid}')", 'Sam joined via legacy code')

            # non-member who knows the tid gets nothing: table meta and private setting denied
            p2 = await mkpage(b, 'p2', port)
            await p2.goto(PLAY_URL); await p2.wait_for_timeout(300)
            await signup(p2, 'Eve', 'eve@example.com', 'sneaky123')
            denied = await p2.evaluate(f"""async () => {{
              const out = {{}};
              try {{ const s = await NET.db.collection('tables').doc('{tid}').get(); out.table = s.exists ? 'read' : 'null'; }} catch (e) {{ out.table = e.code; }}
              try {{ await NET.db.collection('tables').doc('{tid}').collection('private').doc('setting').get(); out.priv = 'read'; }} catch (e) {{ out.priv = e.code; }}
              try {{ await NET.db.collection('tables').doc('{tid}').collection('chars').get(); out.chars = 'read'; }} catch (e) {{ out.chars = e.code; }}
              return out; }}""")
            assert denied == {'table': 'permission-denied', 'priv': 'permission-denied', 'chars': 'permission-denied'}, denied

            # future-dated write refused by atOk (rules/fake mirror)
            fut = await gm.evaluate(f"""async () => {{ try {{ await tableRef('{tid}').collection('rolls').add({{ by: netUid(), who: 'GM', name: 'GM', text: 'from the future', at: Date.now() + 3600000 }}); return 'allowed'; }} catch (e) {{ return e.code; }} }}""")
            assert fut == 'permission-denied', fut

            # legacy migration: stub the ref, feed a legacy table doc, capture writes
            mig = await gm.evaluate("""async () => {
              const calls = [];
              const origRef = window.tableRef;
              window.tableRef = () => ({
                collection: () => ({ doc: () => ({
                  get: async () => ({ exists: false }),
                  set: async d => { calls.push(['private.set', Object.keys(d).sort().join(','), typeof d.json]); }
                }) }),
                update: async d => { calls.push(['table.update', Object.keys(d).sort().join(','), !!(d.settingJson && d.settingJson.__del), d.v]); }
              });
              try { await netMigrateTable('legacyTid', { settingJson: '{"id":"s_x"}', settingUpdated: '2026-01-01' }); }
              finally { window.tableRef = origRef; }
              return calls;
            }""")
            assert mig[0][0] == 'private.set' and mig[1][0] == 'table.update' and mig[1][2] is True and mig[1][3] == 2, mig

            # kick Sam: ex-member loses table + private reads
            sam = await p1.evaluate("netUid()")
            await gm.evaluate(f"tableRef('{tid}').collection('members').doc('{sam}').delete()")
            await until(p1, f"DB.net.tables['{tid}'].gone === 'removed'", 'Sam removed')
            denied2 = await p1.evaluate(f"""async () => {{
              const out = {{}};
              try {{ const s = await NET.db.collection('tables').doc('{tid}').get(); out.table = s.exists ? 'read' : 'null'; }} catch (e) {{ out.table = e.code; }}
              try {{ await NET.db.collection('tables').doc('{tid}').collection('private').doc('setting').get(); out.priv = 'read'; }} catch (e) {{ out.priv = e.code; }}
              return out; }}""")
            assert denied2 == {'table': 'permission-denied', 'priv': 'permission-denied'}, denied2
            await b.close()
    finally:
        srv.kill(); web.kill()
    bad = [x for x in problems if 'favicon' not in x]
    print('\n'.join(bad) if bad else 'no errors')
    assert not bad, bad
    print('t8 PASS')

asyncio.run(main())
