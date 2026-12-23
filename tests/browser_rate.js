// Просьба оценить игру (карточка Google Play, только приложение): когда показывается и когда нет.
// Запуск: NODE_PATH=<playwright> node tests/browser_rate.js
const { chromium } = require("playwright"), fs = require("fs"), path = require("path");
const TG = '<script src="https://telegram.org/js/telegram-web-app.js"></script>', src = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const page = (cap) => src.replace(TG, `<script>window.__ask=0;${cap}</script>`).replace("\n/* при открытии — продолжаем", "\nwindow.__T={end:(n)=>{st.moves=12;score=n;gameOver()},lv:(w,k)=>{LV={n:3,t:'l',left:5,s3:9,s2:4,stars:k,got:{l:9,g:9,d:9,r:9},goal:{l:9}};lvEnd(w,'moves')}};\n/* при открытии — продолжаем");
const APP = "window.Capacitor={isNativePlatform:()=>true,Plugins:{App:{addListener(){}},InAppReview:{requestReview(){window.__ask++;return Promise.reject(new Error('нет карточки'))}}}};", OLD = "window.Capacitor={isNativePlatform:()=>true,Plugins:{App:{addListener(){}}}};";
const D = 864e5, now = Date.now(), READY = { bm_best: 100, bm_games: 9, bm_rate: JSON.stringify({ f: now - 3 * D }) };
let bad = 0; const ok = (n, v, x) => { if (!v) bad++; console.log((v ? "ok   " : "FAIL ") + n + (v ? "" : " " + JSON.stringify(x))); };
(async () => {
  const b = await chromium.launch();
  const run = async (cap, ls, act, after) => { const c = await b.newContext({ locale: "ru-RU", viewport: { width: 390, height: 844 } }), p = await c.newPage(), errs = []; p.on("pageerror", (e) => errs.push(String(e)));
    await p.route("**/*", (r) => r.request().url() === "https://localhost/" ? r.fulfill({ contentType: "text/html; charset=utf-8", body: page(cap) }) : r.abort());
    await p.addInitScript((ls) => { if (!localStorage.getItem("__s")) { localStorage.setItem("__s", 1); localStorage.setItem("bm_epoch", "2"); for (const k in ls) localStorage.setItem(k, ls[k]); } }, ls);
    await p.goto("https://localhost/"); await p.waitForTimeout(300); if (await p.isVisible("#homePlay")) await p.click("#homePlay"); await p.waitForTimeout(200);
    await p.evaluate(act); await p.waitForTimeout(400); await p.evaluate(() => document.querySelector("#endBlock.on")?.click()); if (after) await after(p); await p.waitForTimeout(2300);
    const r = await p.evaluate(() => ({ ask: window.__ask, rate: JSON.parse(localStorage.bm_rate || "null"), rec: document.querySelector("#newrec").textContent, over: document.querySelector("#over").classList.contains("show"), lv: document.querySelector("#lvEnd").classList.contains("show") })); await c.close(); return { ...r, errs }; };
  const rec = () => window.__T.end(345), no = (x) => x.ask === 0 && !x.errs.length;
  const R = await Promise.all([
    run(APP, READY, rec), run(APP, READY, () => window.__T.lv(true, 3)), run(APP, READY, () => window.__T.lv(true, 2)), run(APP, READY, () => window.__T.lv(false, 0)),
    run(APP, READY, () => window.__T.end(50)), run(APP, { ...READY, bm_rate: JSON.stringify({ f: now - D / 2 }) }, rec), run(APP, { ...READY, bm_games: 1 }, rec),
    run(APP, { ...READY, bm_rate: JSON.stringify({ f: 1, t: now - 20 * D, n: 1 }) }, rec), run(APP, { ...READY, bm_rate: JSON.stringify({ f: 1, t: now - 70 * D, n: 1 }) }, rec), run(APP, { ...READY, bm_rate: JSON.stringify({ f: 1, t: now - 700 * D, n: 3 }) }, rec),
    run(OLD, READY, rec), run("", READY, rec), run(APP, READY, rec, async (p) => { await p.waitForTimeout(300); await p.click("#restart"); }), run(APP, { bm_best: 100, bm_games: 9 }, rec)]);
  ok("новый рекорд: карточка один раз, отказ Google игру не ломает", R[0].ask === 1 && R[0].over && R[0].rate.n === 1 && !R[0].errs.length, R[0]);
  ok("уровень на 3 звезды: карточка", R[1].ask === 1 && R[1].lv && !R[1].errs.length, R[1]);
  ok("уровень на 2 звезды: не просим", no(R[2]) && R[2].lv, R[2]); ok("проигранный уровень: не просим", no(R[3]) && R[3].lv, R[3]);
  ok("обычная партия без рекорда: не просим", no(R[4]) && R[4].over, R[4]); ok("первый день: не просим", no(R[5]), R[5]); ok("сыграно мало партий: не просим", no(R[6]), R[6]);
  ok("просили 20 дней назад: не просим", no(R[7]), R[7]); ok("просили 70 дней назад: можно ещё раз", R[8].ask === 1 && R[8].rate.n === 2, R[8]); ok("уже просили 3 раза: больше никогда", no(R[9]), R[9]);
  ok("старое приложение без карточки: тихо ничего", no(R[10]) && R[10].over && R[10].rate.n === undefined, R[10]); ok("не приложение (Telegram, браузер): ничего", no(R[11]) && R[11].over, R[11]);
  ok("уже начали новую партию: не мешаем", no(R[12]) && !R[12].over, R[12]); ok("первый запуск: запомнили день, не просим", no(R[13]) && R[13].rate.f > now - 6e4, R[13]);
  await b.close(); console.log(bad ? "ЕСТЬ ОШИБКИ: " + bad : "ВСЕ ПРОВЕРКИ ПРОСЬБЫ ОБ ОЦЕНКЕ ПРОЙДЕНЫ"); process.exit(bad ? 1 : 0);
})();
