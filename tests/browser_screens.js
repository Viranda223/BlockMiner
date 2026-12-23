// Проверка игры на разных экранах: от старого 4" телефона до 12,9" планшета (и планшет боком).
// На телефонах — отступы как в полноэкранном Telegram (строка состояния + кнопки Telegram сверху, полоска снизу).
// Для каждого экрана: главный экран без прокрутки и без вылезающих элементов, шапка игры без наложений,
// поле и фигуры целиком на экране, 6 ходов настоящим перетаскиванием, окна (магазин, задания, колесо,
// настройки, рейтинг, итоги, выход) помещаются по ширине, ✕ видна, обрезанного текста нет.
// Запуск: NODE_PATH=<playwright> node tests/browser_screens.js [папка_для_скриншотов]
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const SHOTS = process.argv[2] || "";
let html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
html = html.replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>', "");
html = html.replace("\n/* при открытии — продолжаем", "\nwindow.__T={get:()=>({grid,tray,score,moves:st.moves}),fits:(s,r,c)=>fits(s,r,c),over:()=>{st.over=true;gameOver()}};\n/* при открытии — продолжаем");
const TMP = path.join(require("os").tmpdir(), "bm_screens.html");
fs.writeFileSync(TMP, html);

// [название, ширина, высота, телефон?]
const SCREENS = [
  ["4\" iPhone 5/SE", 320, 568, 1],
  ["Galaxy Fold (узкий)", 280, 653, 1],
  ["5\" Android", 360, 640, 1],
  ["4,7\" iPhone 8", 375, 667, 1],
  ["6,1\" Galaxy S10", 360, 760, 1],
  ["6,1\" iPhone 14", 390, 844, 1],
  ["6,3\" Pixel 7", 412, 915, 1],
  ["6,7\" iPhone Pro Max", 430, 932, 1],
  ["7,6\" Galaxy Z Fold (раскрыт)", 673, 841, 1],
  ["8,3\" iPad mini", 744, 1133, 0],
  ["10,9\" iPad", 820, 1180, 0],
  ["12,9\" iPad Pro", 1024, 1366, 0],
  ["11\" планшет боком", 1280, 800, 0],
  ["12,9\" iPad Pro боком", 1366, 1024, 0],
];
let fails = 0, oks = 0;
const ok = (name, cond, extra) => { if (cond) oks++; else { fails++; console.log("FAIL", name, extra ? JSON.stringify(extra) : ""); } };

// всё видимое, что вылезает за экран по ширине или у чего обрезан текст
const LAYOUT = `(root)=>{const W=innerWidth,H=innerHeight,bad=[];const R=document.querySelector(root)||document.body;
 const vis=e=>{for(let x=e;x;x=x.parentElement){const s=getComputedStyle(x);if(s.display==='none'||s.visibility==='hidden'||x.hidden)return false}return true};
 R.querySelectorAll('*').forEach(e=>{if(!vis(e))return;const r=e.getBoundingClientRect();if(!r.width||!r.height)return;
  if(e.closest('#mine,svg,.shard,#fx,#float,.wrot,#whRot'))return;
  if(r.left<-1||r.right>W+1)bad.push('за краем: '+(e.id||e.className||e.tagName)+' '+Math.round(r.left)+'..'+Math.round(r.right));
  const s=getComputedStyle(e);if(e.children.length===0&&e.textContent.trim()&&(s.overflow==='hidden'||s.textOverflow==='ellipsis')&&e.scrollWidth>e.clientWidth+2&&!e.closest('.rname,.nm,.pname'))
   bad.push('обрезан текст: '+(e.id||e.className)+' «'+e.textContent.trim().slice(0,30)+'»')});
 return bad.slice(0,6)}`;

(async () => {
  const b = await chromium.launch();
  for (const [name, w, h, phone] of SCREENS) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, locale: "ru-RU" });
    const p = await ctx.newPage();
    const errs = [];
    p.on("pageerror", e => errs.push(String(e)));
    await p.addInitScript(([ph]) => {
      try { localStorage.setItem("bm_lang", "ru"); localStorage.setItem("bm_pmask", "skip"); } catch (e) {}
      if (ph) document.addEventListener("DOMContentLoaded", () => {
        const s = document.documentElement.style;
        const old = innerHeight <= 700; // старые телефоны без «чёлки»: строка состояния 24px; новые: 47 сверху и 34 снизу
        s.setProperty("--tg-safe-area-inset-top", old ? "24px" : "47px"); s.setProperty("--tg-content-safe-area-inset-top", "46px");
        s.setProperty("--tg-safe-area-inset-bottom", old ? "0px" : "34px");
      });
    }, [phone]);
    await p.route(/fonts\.googleapis|fonts\.gstatic|workers\.dev|telegram\.org/, r => r.abort());
    await p.goto("file://" + TMP);
    await p.waitForTimeout(700);
    await p.evaluate(() => {
      setShop({ equip: { theme: "classic", avatar: "miner" }, items: [], coins: 1424 });
      setCoins({ coins: 1424, daily: { day: 3, ready: true, rewards: [5, 10, 15, 20, 25, 30, 60] }, spin: { ready: true }, tasks: { d: new Date().toISOString().slice(0, 10), list: [{ k: "sum", n: 1500, c: 10, v: 1450 }, { k: "ln", n: 20, c: 15, v: 3 }, { k: "games", n: 4, c: 10, v: 2 }] }, ach: { done: ["score1000", "score3000", "score5000", "score10000", "lines50", "lines100", "lines200"], games: 12, best: 10019, vBest: 10019, vLines: 379 } });
      if (typeof fitHome === "function") fitHome();
    });
    await p.waitForTimeout(400);
    const lay = sel => p.evaluate(`(${LAYOUT})(${JSON.stringify(sel)})`);
    const shot = async n => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `${w}x${h}_${n}.png`) }); };

    // 1. главный экран: не прокручивается, все плитки на экране
    const home = await p.evaluate(() => {
      const hm = document.getElementById("home"), H = innerHeight;
      const tiles = [...hm.querySelectorAll("button")].filter(e => e.offsetParent && !e.hidden);
      const out = tiles.filter(e => { const r = e.getBoundingClientRect(); return r.bottom > H + 1 || r.top < -1; }).map(e => e.id || e.textContent.trim().slice(0, 12));
      const pics = [...hm.querySelectorAll("svg,canvas,img")].filter(e => e.getBoundingClientRect().height > 40);
      const pic = Math.round(Math.max(0, ...pics.map(e => e.getBoundingClientRect().height)));
      return { scroll: hm.scrollHeight - hm.clientHeight, out, pic, hscroll: document.documentElement.scrollWidth - innerWidth };
    });
    ok(name + ": главный без прокрутки", home.scroll <= 2, home);
    ok(name + ": все кнопки главного на экране", home.out.length === 0, home.out);
    ok(name + ": нет прокрутки вбок", home.hscroll <= 0, home);
    ok(name + ": картинка на главном видна", home.pic >= 50, home);
    const lh = await lay("#home");
    ok(name + ": главный — ничего не вылезает и не обрезано", lh.length === 0, lh);
    await shot("1home");

    // 2. игра
    await p.click("#homePlay");
    await p.waitForTimeout(500);
    const g = await p.evaluate(() => {
      const H = innerHeight, W = innerWidth, r = id => document.getElementById(id).getBoundingClientRect();
      const bd = r("board");
      const hdr = [...document.querySelectorAll("header > *, header button")].filter(e => e.offsetParent).map(e => e.getBoundingClientRect());
      let overlap = 0;
      for (let i = 0; i < hdr.length; i++) for (let j = i + 1; j < hdr.length; j++) {
        const a = hdr[i], c = hdr[j];
        if (a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1 && !(a.left <= c.left && a.right >= c.right) && !(c.left <= a.left && c.right >= a.right)) overlap++;
      }
      return { board: [Math.round(bd.top), Math.round(bd.bottom), Math.round(bd.left), Math.round(bd.right), Math.round(bd.width)],
        boardIn: bd.top >= 0 && bd.bottom <= H && bd.left >= 0 && bd.right <= W,
        trayIn: [...document.querySelectorAll("#tray .slot *")].every(e => { const q = e.getBoundingClientRect(); return !q.height || (q.bottom <= H + 1 && q.top >= bd.bottom - 2); }), trayBottom: Math.round(Math.max(0, ...[...document.querySelectorAll("#tray .slot *")].map(e => e.getBoundingClientRect().bottom))), overlap, H };
    });
    ok(name + ": поле целиком на экране", g.boardIn, g);
    ok(name + ": фигуры целиком на экране", g.trayIn, g);
    ok(name + ": шапка игры без наложений", g.overlap === 0, g);
    if (phone) ok(name + ": поле не слишком мелкое", g.board[4] >= 220, g);
    else ok(name + ": на планшете игра крупная", g.board[4] >= Math.min(w, h) * 0.44, g);
    const lg = await lay(".app");
    ok(name + ": игра — ничего не вылезает и не обрезано", lg.length === 0, lg);

    // 6 ходов настоящим перетаскиванием
    let placed = 0;
    for (let k = 0; k < 6; k++) {
      const mv = await p.evaluate(() => { const { tray } = __T.get(); for (let i = 0; i < 3; i++) { const pc = tray[i]; if (!pc) continue;
        for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (__T.fits(pc.shape, r, c)) return [i, r, c, pc.shape.length, pc.shape[0].length]; } return null; });
      if (!mv) break;
      const before = await p.evaluate(() => __T.get().moves);
      const [i, r, c, ph, pw] = mv;
      const slot = await p.locator("#tray .slot").nth(i).boundingBox();
      const bd = await p.locator("#board").boundingBox();
      const pad = 5, gap = 3, cs = (bd.width - 2 * pad - 7 * gap) / 8, step = cs + gap;
      const tx = bd.x + pad + c * step + (pw * cs + (pw - 1) * gap) / 2, ty = bd.y + pad + r * step + (ph * cs + (ph - 1) * gap) / 2;
      const sx = slot.x + slot.width / 2, sy = slot.y + slot.height / 2;
      await p.mouse.move(sx, sy); await p.mouse.down();
      for (let s = 1; s <= 6; s++) await p.mouse.move(sx + (tx - sx) * s / 6, sy + (ty - sy) * s / 6);
      await p.mouse.up(); await p.waitForTimeout(450);
      if ((await p.evaluate(() => __T.get().moves)) > before) placed++;
    }
    ok(name + ": 6 ходов перетаскиванием", placed === 6, { placed });
    await shot("2game");

    // 3. окна
    const modal = async (label, open, sel, keep) => {
      if (!keep) await p.evaluate(() => document.querySelectorAll(".modal.show").forEach(m => m.classList.remove("show")));
      await p.evaluate(open); await p.waitForTimeout(600);
      const m = await p.evaluate(s => {
        const md = document.querySelector(s + ".show") || document.querySelector(s); const c = md.querySelector(".card") || md;
        const r = c.getBoundingClientRect(), W = innerWidth, H = innerHeight;
        const x = md.querySelector(".xbtn,#howClose,#exitStay");
        let xr = null; if (x) { const q = x.getBoundingClientRect(); xr = { vis: q.top >= 0 && q.bottom <= H && q.left >= 0 && q.right <= W, hit: document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2) === x || x.contains(document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)) }; }
        return { shown: md.classList.contains("show"), inW: r.left >= -1 && r.right <= W + 1, inH: r.top >= -1 && r.bottom <= H + 1, w: Math.round(r.width), xr };
      }, sel);
      ok(`${name}: окно «${label}» открылось`, m.shown, m);
      ok(`${name}: окно «${label}» помещается`, m.inW && m.inH, m);
      if (m.xr) ok(`${name}: окно «${label}» — кнопка закрытия видна и нажимается`, m.xr.vis && m.xr.hit, m.xr);
      const l = await lay(sel);
      ok(`${name}: окно «${label}» — ничего не вылезает и не обрезано`, l.length === 0, l);
      return m;
    };
    await modal("Магазин", () => openShop(), "#shop");
    await p.evaluate(() => { const c = document.querySelector(".shopc"); c.scrollTop = c.scrollHeight; }); await p.waitForTimeout(200);
    const sx = await p.evaluate(() => { const x = document.getElementById("shopClose").getBoundingClientRect(); return x.top >= 0 && x.bottom <= innerHeight; });
    ok(name + ": магазин внизу — ✕ видна", sx);
    await shot("3shop");
    await modal("Магазин/аватары", () => { openShop(); document.querySelector('#shopTabs [data-t=avatar]').click(); }, "#shop");
    await modal("Задания", () => openTasks(), "#tasks"); await shot("4tasks");
    await modal("Колесо", () => openWheel(), "#wheel"); await shot("5wheel");
    await modal("Настройки", () => document.getElementById("mSet").click(), "#settings");
    await modal("Рейтинг", () => document.getElementById("mRate").click(), "#stats");
    await modal("Как играть", () => document.getElementById("setHow") ? document.getElementById("setHow").click() : null, "#how");
    await p.evaluate(() => document.querySelectorAll(".modal.show").forEach(m => m.classList.remove("show")));
    await p.evaluate(() => __T.over()); await p.waitForTimeout(4200);
    await p.mouse.click(5, h / 2).catch(() => {}); await p.waitForTimeout(600);
    const ov = await modal("Итоги партии", () => {}, "#over", true);
    await shot("6over");
    ok(name + ": нет ошибок JavaScript", errs.length === 0, errs.slice(0, 3));
    console.log(`${name} ${w}×${h}: поле ${g.board[4]}px, картинка главного ${home.pic}px, ходов ${placed}/6`);
    await ctx.close();
  }
  await b.close();
  console.log(`Пройдено: ${oks} из ${oks + fails}`);
  console.log(fails ? "ЕСТЬ ОШИБКИ" : "ВСЕ ЭКРАНЫ ПРОЙДЕНЫ");
  process.exit(fails ? 1 : 0);
})();
