# Проверка игры в настоящем браузере (Chrome): реальное перетаскивание мышью, разные экраны,
# конец игры, «Майнить заново», пауза + восстановление после перезагрузки, рейтинг при недоступном сервере,
# ошибки JavaScript в консоли. Запуск: python3 tests/browser_e2e.py
import json, re, sys, random, pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
html = (ROOT / "index.html").read_text()
# тестовая сборка: без внешних скриптов + «окошко» во внутреннее состояние для выбора хода
html = html.replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>', "")
html = html.replace("\n/* при открытии — продолжаем", "\nwindow.__T={get:()=>({grid,tray,score}),fits:(s,r,c)=>fits(s,r,c),load:(g,t)=>{grid=g;tray=t;drawBoard();drawTray()}};\n/* при открытии — продолжаем", 1)
pathlib.Path("/tmp/e2e.html").write_text(html)

STATS = {"mode": "all", "period": "all", "players": 3, "threshold": 300,
         "top": [{"name": "Тест", "score": 100, "me": False}], "me": None, "personal": None}
results, problems = [], []

def legal_moves(pg):
    return pg.evaluate("""()=>{const {tray}=__T.get();const o=[];tray.forEach((p,i)=>{if(!p)return;
      for(let r=0;r<8;r++)for(let c=0;c<8;c++)if(__T.fits(p.shape,r,c))o.push([i,r,c,p.shape.length,p.shape[0].length])});return o}""")

def drag(pg, i, r, c, h, w):
    slot = pg.locator("#tray .slot").nth(i).bounding_box()
    # геометрию берём по полю (клетки во время анимации сгорания сжимаются)
    bd = pg.locator("#board").bounding_box()
    pad, gap = 5, 3
    cs = (bd["width"] - 2 * pad - 7 * gap) / 8; step = cs + gap
    cell0 = {"x": bd["x"] + pad, "y": bd["y"] + pad}
    pw, ph = w * cs + (w - 1) * (step - cs), h * cs + (h - 1) * (step - cs)
    tx, ty = cell0["x"] + c * step + pw / 2, cell0["y"] + r * step + ph / 2
    pg.mouse.move(slot["x"] + slot["width"] / 2, slot["y"] + slot["height"] / 2)
    pg.mouse.down()
    for k in range(1, 6):
        pg.mouse.move(slot["x"] + slot["width"] / 2 + (tx - slot["x"] - slot["width"] / 2) * k / 5,
                      slot["y"] + slot["height"] / 2 + (ty - slot["y"] - slot["height"] / 2) * k / 5)
    pg.mouse.up()

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for (vw, vh) in [(360, 740), (390, 844), (412, 915), (768, 1024)]:
        for api_ok in (True, False):
            ctx = b.new_context(locale="ru-RU", viewport={"width": vw, "height": vh}, device_scale_factor=2)
            pg = ctx.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.on("console", lambda m: errs.append(m.text) if m.type == "error" and "ERR_" not in m.text and "Failed to load resource" not in m.text else None)
            def route(rt, req=None, ok=api_ok):
                u = rt.request.url
                if u.startswith("file:"): return rt.continue_()
                if "/api/" in u and ok:
                    return rt.fulfill(status=200, headers={"Access-Control-Allow-Origin": "*", "Content-Type": "application/json"},
                                      body=json.dumps(STATS if "/api/stats" in u else {"ok": True}))
                return rt.abort()
            pg.route("**/*", route)
            pg.goto("file:///tmp/e2e.html"); pg.wait_for_timeout(300)
            home_ok = pg.is_visible("#home") and pg.inner_text("#homePlay") == "▶ Играть"
            pg.click("#homePlay"); pg.wait_for_timeout(100)
            home_ok = home_ok and not pg.is_visible("#home")
            name = f"{vw}x{vh} {'сервер OK' if api_ok else 'сервер недоступен'}"
            placed, misses = 0, 0
            for _ in range(400):
                if pg.is_visible("#over"): break
                mv = legal_moves(pg)
                if not mv: pg.wait_for_timeout(500); continue
                m = random.choice(mv)
                s0 = pg.evaluate("__T.get().score")
                drag(pg, *m); pg.wait_for_timeout(60)
                if pg.evaluate("__T.get().score") > s0: placed += 1
                else: misses += 1
            pg.wait_for_timeout(600)
            over = pg.is_visible("#over")
            final = pg.inner_text("#final") if over else None
            # «Майнить заново»
            ok_restart = False
            if over:
                pg.click("#restart"); pg.wait_for_timeout(200)
                ok_restart = pg.inner_text("#score") == "0" and not pg.is_visible("#over")
            # пауза + восстановление после перезагрузки
            for _ in range(3):
                mv = legal_moves(pg)
                if mv: drag(pg, *random.choice(mv)); pg.wait_for_timeout(60)
            sc = pg.evaluate("__T.get().score")
            pg.click("#pauseBtn"); pg.wait_for_timeout(150)
            paused = pg.is_visible("#pause")
            pg.reload(); pg.wait_for_timeout(400)
            restored = pg.is_visible("#home") and pg.inner_text("#homePlay") == "▶ Продолжить" and pg.evaluate("__T.get().score") == sc
            pg.click("#homePlay"); pg.wait_for_timeout(100)
            # меню ☰: открывается, звук/вибрация/настройки работают
            pg.click("#snd"); muted = pg.evaluate("localStorage.getItem('bm_mute')") == "1"; pg.click("#snd")
            pg.click("#menuBtn"); pg.wait_for_timeout(150)
            menu_ok = pg.is_visible("#sheet")
            pg.click("#mSet"); pg.wait_for_timeout(150)
            set_ok = pg.is_visible("#settings") and not pg.is_visible("#sheet") and pg.is_checked("#setSnd")
            pg.evaluate("document.getElementById('setVib').click()")
            vib_ok = pg.evaluate("localStorage.getItem('bm_vib')") == "0"
            pg.evaluate("document.getElementById('setVib').click()")
            pg.click("#setHow"); how_ok = pg.is_visible("#how"); pg.click("#howClose")
            pg.click("#setClose"); set_ok = set_ok and not pg.is_visible("#settings")
            menu_ok = menu_ok and muted and vib_ok and how_ok
            # «Новая игра» из меню: двойное нажатие
            pg.click("#menuBtn"); pg.click("#mNew"); first = pg.evaluate("__T.get().score") == sc and pg.is_visible("#sheet")
            pg.click("#mNew"); pg.wait_for_timeout(150)
            newg = first and pg.inner_text("#score") == "0" and not pg.is_visible("#sheet")
            menu_ok = menu_ok and newg
            # рейтинг через меню
            pg.click("#menuBtn"); pg.click("#mRate"); pg.wait_for_timeout(500)
            rtext = pg.inner_text("#rlist")
            stats_ok = ("Тест" in rtext) if api_ok else ("Не удалось" in rtext or "Тест" in rtext)
            pg.click("#statsClose")
            # шапка не вылезает за экран
            hdr = pg.evaluate("(()=>{const h=document.querySelector('header');return h.scrollWidth<=h.clientWidth+1})()")
            row = {"экран": name, "ходов_мышью": placed, "промахов": misses, "конец_игры": over, "итог": final,
                   "заново": ok_restart, "пауза": paused, "восстановление": restored, "главный_экран": home_ok, "меню": menu_ok, "настройки": set_ok, "рейтинг": stats_ok, "шапка_влезает": hdr, "ошибки_js": errs[:3]}
            results.append(row)
            if not (over and ok_restart and paused and restored and stats_ok and hdr and home_ok and menu_ok and set_ok) or errs or misses:
                problems.append(row)
            ctx.close()
    # регрессия: быстрая установка сразу после сгорания линии через угловую клетку
    ctx = b.new_context(locale="ru-RU", viewport={"width": 360, "height": 740}, device_scale_factor=2); pg = ctx.new_page()
    pg.route("**/*", lambda rt, req=None: rt.continue_() if rt.request.url.startswith("file:") else rt.abort())
    pg.goto("file:///tmp/e2e.html"); pg.wait_for_timeout(200); pg.click("#homePlay")
    fast_ok = 0
    for k in range(10):
        pg.evaluate("""()=>{const g=Array(64).fill(null);for(let c=1;c<8;c++)g[c]='#f7931a';__T.load(g,[{shape:[[1]],color:'#5b8cff'},{shape:[[1,1],[1,1]],color:'#2ee6a6'},{shape:[[1,1,1]],color:'#ff5c8a'}])}""")
        drag(pg, 0, 0, 0, 1, 1); pg.wait_for_timeout(30)   # сжигаем верхнюю строку (с угловой клеткой)
        s0 = pg.evaluate("__T.get().score")
        drag(pg, 1, 3 + (k % 3), 2 + (k % 4), 2, 2); pg.wait_for_timeout(30)  # и тут же ставим квадрат
        if pg.evaluate("__T.get().score") > s0: fast_ok += 1
    results.append({"экран": "быстрый ход сразу после сгорания линии", "успешно": f"{fast_ok}/10"})
    if fast_ok < 10: problems.append(results[-1])
    ctx.close()
    b.close()

for r in results: print(json.dumps(r, ensure_ascii=False))
if problems: print("ПРОБЛЕМЫ:", len(problems)); sys.exit(1)
print("ВСЕ ПРОВЕРКИ В БРАУЗЕРЕ ПРОЙДЕНЫ")
