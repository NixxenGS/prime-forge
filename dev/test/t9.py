# HIGH fixes: (a) a player can't forge a contest close or pad a round total — the verdict and totals
# are derived from the rounds/dice, and the GM app finalizes; (b) a kick bans the uid, so rejoining
# with the same room code fails until the GM unbans. Runs against the fake Firebase (mirrors the rules).
import asyncio, subprocess, re, socket
from playwright.async_api import async_playwright
import pathlib as _pl
ROOT = _pl.Path(__file__).resolve().parent.parent
OUT = ROOT / 'test' / 'out' / 't9'; OUT.mkdir(parents=True, exist_ok=True)
FAKE = (ROOT / 'test' / 'fake' / 'fake-firebase.js').read_text(encoding='utf-8')
SITE_CFG = "window.PF_FIREBASE = { apiKey: 'AIzaFakeKey123', authDomain: 'demo-forge.firebaseapp.com', projectId: 'demo-forge', appId: '1:1:web:abc' };"
problems = []

async def mkpage(b, name, port):
    ctx = await b.new_context(viewport={'width': 1280, 'height': 900})
    await ctx.add_init_script(f"window.FAKE_FB_URL='http://127.0.0.1:{port}';" + SITE_CFG + FAKE)
    pg = await ctx.new_page()
    pg.on('pageerror', lambda e: problems.append(f'{name} pageerror: {e}'))
    pg.on('console', lambda m: problems.append(f'{name} console {m.type}: {m.text}') if m.type in ('error', 'warning') else None)
    return pg

async def until(pg, js, what, timeout=9000):
    try: await pg.wait_for_function(js, timeout=timeout)
    except Exception:
        info = await pg.evaluate("JSON.stringify({status: NET.status, tab: DB.ui.tab, tables: DB.net.tables, checks: Object.values(NET.checks || {}).flat().map(c => [c.type, c.status, c.turn, (c.rounds||[]).map(r => r.side + ':' + r.total).join(' '), c.winner]), toasts: [...document.querySelectorAll('#toasts > *')].map(t => t.textContent)})")
        raise AssertionError('timed out waiting for: ' + what + '\n' + info)

async def signup(pg, name, email, pw):
    await until(pg, "!!document.querySelector('[data-act=netAuthMode][data-m=up]')", 'auth panel')
    await pg.click('[data-act="netAuthMode"][data-m="up"]')
    await pg.fill('[data-bind="N.name"]', name); await pg.fill('[data-bind="N.email"]', email); await pg.fill('#netPw', pw)
    await pg.click('[data-act="netEmailGo"]')
    await until(pg, "NET.status === 'online' && !!NET.user", name + ' signed up')

def rig(v): return f"Math.random = () => {v};"
UNRIG = "Math.random = window.__realRandom || Math.random;"

async def player_roll(pg, dice, rnd=None):
    await pg.evaluate("DB.ui.tab = 'dice'; POOL.own = []; POOL.res = []; render()")
    for d in dice: await pg.click(f'[data-act="poolAddDie"][data-die="{d}"]')
    if rnd is not None: await pg.evaluate("window.__realRandom = window.__realRandom || Math.random;" + rig(rnd))
    await pg.click('[data-act="rollPool"]')
    if rnd is not None: await pg.evaluate(UNRIG)
    return await pg.evaluate("outcome(Object.assign({}, POOL.last, { target: null }), curS()).total")

async def gm_opp(gm, dice, rnd=None):
    await gm.evaluate("DB.ui.tab = 'dice'; DB.ui.oppMode = 'dice'; POOL.opp = []; POOL.oppBase = []; POOL.opRoll = null; render()")
    for d in dice: await gm.click(f'[data-act="oppAddDie"][data-die="{d}"]')
    if rnd is not None: await gm.evaluate("window.__realRandom = window.__realRandom || Math.random;" + rig(rnd))
    await gm.click('[data-act="rollOpp"]')
    if rnd is not None: await gm.evaluate(UNRIG)
    return await gm.evaluate("oppTotalNow(POOL.opRoll)")

async def ask(gm, uid, kind, label, opt=None):
    await gm.evaluate("DB.ui.tab = 'dice'; render()")
    await gm.click(f'[data-act="netAsk"][data-uid="{uid}"]')
    await gm.click(f'#askType button[data-v="{kind}"]')
    await gm.fill('#askLabel', label)
    if opt:
        sel, val = opt
        await gm.select_option(sel, val)
    await gm.click('#askGo')

def latest(kind): return f"(Object.values(NET.checks || {{}}).flat().filter(c => c.type === '{kind}').sort((a, b) => b.created - a.created)[0] || {{}})"

async def join(pg, code):
    await pg.goto(PLAY_URL + '#code=' + code)
    await until(pg, "!!document.querySelector('[data-act=netJoinGo]')", 'join card')
    await pg.click('[data-act="netJoinGo"]')

PLAY_URL = GM_URL = ''

async def main():
    global PLAY_URL, GM_URL
    srv = subprocess.Popen(['node', str(ROOT / 'test' / 'fake' / 'server.js')], stdout=subprocess.PIPE, text=True)
    port = int(re.search(r'PORT (\d+)', srv.stdout.readline()).group(1))
    sk = socket.socket(); sk.bind(('127.0.0.1', 0)); hport = sk.getsockname()[1]; sk.close()
    web = subprocess.Popen(['python3', '-m', 'http.server', str(hport), '--bind', '127.0.0.1'], cwd=ROOT / 'dist', stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    GM_URL = f'http://127.0.0.1:{hport}/prime-forge.html'; PLAY_URL = f'http://127.0.0.1:{hport}/play.html'
    await asyncio.sleep(0.7)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            gm = await mkpage(b, 'gm', port)
            await gm.goto(GM_URL); await gm.wait_for_timeout(300)
            await gm.evaluate("""() => { const s = newSetting('Forge Test');
              const a = newSet('attributes'); a.traits = ['Body','Mind','Spirit'].map(n => newTrait(n)); s.sets.push(a);
              DB.settings[s.id] = s; DB.ui.settingId = s.id; DB.ui.tab = 'online'; save(); render(); }""")
            await signup(gm, 'Nixxen', 'nixxen@example.com', 'firelord1')
            await gm.click('[data-act="netCreate"]'); await gm.click('#cfYes')
            await until(gm, "Object.values(DB.net.tables).some(t => t.code)", 'campaign online')
            tid = await gm.evaluate("Object.keys(DB.net.tables)[0]")
            code = await gm.evaluate(f"DB.net.tables['{tid}'].code")

            sam = await mkpage(b, 'sam', port)
            await sam.goto(PLAY_URL + '#code=' + code)
            await signup(sam, 'Sam', 'sam@example.com', 'appa4ever')
            await until(sam, "!!document.querySelector('[data-act=netJoinGo]')", 'sam join card'); await sam.click('[data-act="netJoinGo"]')
            await until(sam, "DB.ui.tab === 'chars' && !!curS()", 'sam in campaign')
            await sam.click('[data-act="newChar"]'); await sam.fill('[data-bind="C.name"]', 'Kira'); await sam.click('h1')
            samUid = await sam.evaluate("netUid()")

            lee = await mkpage(b, 'lee', port)
            await lee.goto(PLAY_URL + '#code=' + code)
            await signup(lee, 'Lee', 'lee@example.com', 'melonlord')
            await until(lee, "!!document.querySelector('[data-act=netJoinGo]')", 'lee join card'); await lee.click('[data-act="netJoinGo"]')
            await until(lee, "DB.ui.tab === 'chars' && !!curS()", 'lee in campaign')
            leeUid = await lee.evaluate("netUid()")
            await until(gm, f"(NET.members['{tid}']||[]).length === 3", 'GM sees both players')

            # ---------- contest: normal rounds still pass ----------
            await ask(gm, samUid, 'contest', 'Forge attempt', ('#askFirst', 'player'))
            await until(sam, f"{latest('contest')}.turn === 'player'", 'Sam starts the contest')
            s1 = await player_roll(sam, [6, 6], rnd=0.5)
            await sam.click('[data-act="netLockIn"]')
            await until(gm, f"{latest('contest')}.turn === 'gm'", 'GM turn after Sam round')
            g1 = await gm_opp(gm, [12, 12], rnd=0.999)
            assert g1 > s1, (g1, s1)
            await gm.click('[data-act="netLockIn"]')
            await until(sam, f"{latest('contest')}.turn === 'player'", 'Sam turn again')

            # (a1) forged close: status/winner/turn in a player write is refused by the rules
            hack = await sam.evaluate(f"""async () => {{ const c = {latest('contest')};
              try {{ await tableRef('{tid}').collection('checks').doc(c.id).update({{ status: 'done', winner: 'player', margin: 42, heroic: 3, turn: null, at: Date.now() }}); return 'allowed'; }} catch (e) {{ return e.code; }} }}""")
            assert hack == 'permission-denied', hack
            # (a2) forged close smuggled in with a legit-shaped round append is also refused
            hack2 = await sam.evaluate(f"""async () => {{ const c = {latest('contest')}; const n = c.rounds.length;
              try {{ await tableRef('{tid}').collection('checks').doc(c.id).update({{ ['rounds.r' + n]: {{ side: 'player', who: 'Kira', total: 5, effect: 4, dice: [{{ d: 6, v: 5, r: 'total' }}], hitches: 0, botch: false, at: Date.now() }}, n: n + 1, turn: null, status: 'done', winner: 'player', at: Date.now() }}); return 'allowed'; }} catch (e) {{ return e.code; }} }}""")
            assert hack2 == 'permission-denied', hack2
            await gm.wait_for_timeout(300)
            assert await gm.evaluate(f"{latest('contest')}.status") == 'open', 'contest must still be open after forged closes'

            # (a3) a round whose stored total lies about its dice is allowed by shape, but both apps
            # derive the total from the dice: 99 becomes 2, Sam fails to beat the GM, GM is finalized winner.
            forged = await sam.evaluate(f"""async () => {{ const c = {latest('contest')}; const n = c.rounds.length;
              try {{ await tableRef('{tid}').collection('checks').doc(c.id).update({{ ['rounds.r' + n]: {{ side: 'player', who: 'Kira', total: 99, effect: 12, dice: [{{ d: 6, v: 2, r: 'total' }}], hitches: 0, botch: false, at: Date.now() }}, n: n + 1, turn: 'gm', at: Date.now() }}); return 'allowed'; }} catch (e) {{ return e.code; }} }}""")
            assert forged == 'allowed', forged
            await until(gm, f"{latest('contest')}.status === 'done' && {latest('contest')}.winner === 'gm' && {latest('contest')}.rounds[2].total === 2", 'GM derives total 2 and the win')
            await until(sam, f"{latest('contest')}.status === 'done' && {latest('contest')}.winner === 'gm' && {latest('contest')}.rounds[2].total === 2", 'Sam app derives the same')
            chkId = await gm.evaluate(f"{latest('contest')}.id")
            await until(gm, f"(async () => {{ const s = await tableRef('{tid}').collection('checks').doc('{chkId}').get(); const d = s.data(); return d.status === 'done' && d.winner === 'gm'; }})()", 'GM app finalized the stored verdict')

            # ---------- kick = ban: rejoin with the same code fails until unbanned ----------
            await gm.evaluate("DB.ui.tab = 'online'; render()")
            await gm.click(f'[data-act="netKick"][data-uid="{leeUid}"]'); await gm.click('#cfYes')
            await until(gm, f"(NET.banned['{tid}']||[]).some(x => x.uid === '{leeUid}') && !(NET.members['{tid}']||[]).some(m => m.uid === '{leeUid}')", 'Lee banned and removed')
            await until(lee, f"!!(DB.net.tables['{tid}'] && DB.net.tables['{tid}'].gone)", 'Lee app loses the campaign')
            await lee.goto(PLAY_URL + '#code=' + code); await lee.reload()   # hash-only goto doesn't reload
            await until(lee, "!!document.querySelector('[data-act=netJoinGo]')", 'lee join card again'); await lee.click('[data-act="netJoinGo"]')
            await lee.wait_for_timeout(1500)
            assert await lee.evaluate(f"!!NET.joining && !(DB.net.tables['{tid}'] && !DB.net.tables['{tid}'].gone)"), 'banned Lee must not rejoin'
            assert await lee.evaluate("document.body.innerText.includes(\"Couldn't join\")"), 'Lee told he could not join'

            await gm.click(f'[data-act="netUnban"][data-uid="{leeUid}"]'); await gm.click('#cfYes')
            await until(gm, f"!(NET.banned['{tid}']||[]).length", 'Lee unbanned')
            await lee.click('[data-act="netJoinGo"]')
            await until(lee, f"DB.ui.tab === 'chars' && !!curS() && !(DB.net.tables['{tid}'] && DB.net.tables['{tid}'].gone)", 'Lee rejoins after unban')
            await until(gm, f"(NET.members['{tid}']||[]).some(m => m.uid === '{leeUid}')", 'GM sees Lee back')
            await gm.screenshot(path=str(OUT / '01-gm-online.png'), full_page=True)
            await b.close()
    finally:
        srv.kill(); web.kill()
    print('\n'.join(problems) if problems else 'no errors')

asyncio.run(main())
