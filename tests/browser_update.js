// Самообновление игры в Android-приложении (android-app/loader.html): быстрая сеть, медленная, нет сети, битая версия.
// Запуск: NODE_PATH=<playwright> node tests/browser_update.js
const { chromium } = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
const game = fs.readFileSync(path.join(R, "index.html"), "utf8"), loader = fs.readFileSync(path.join(R, "android-app/loader.html"), "utf8");
let bad = 0; const ok = (n, v, x) => { if (!v) bad++; console.log((v ? "ok   " : "FAIL ") + n + (v ? "" : " " + JSON.stringify(x))); };
const mark = (m) => game.replace("</head>", `<meta name="tv" content="${m}"></head>`);
(async () => {
  const b = await chromium.launch(), c = await b.newContext({ locale: "ru-RU", viewport: { width: 390, height: 844 } });
  const S = { build: "1.0.20", bundle: mark("встроенная"), net: mark("v1"), delay: 0, mode: "ok", asks: 0 }; let errs = [];
  await c.addInitScript(() => { window.__exit = 0; window.Capacitor = { isNativePlatform: () => true, Plugins: { App: { addListener: (e, f) => { if (e === "backButton") window.__back = f; }, exitApp: () => window.__exit++ } } }; });
  await c.route(/^https?:/, async (r) => { const u = r.request().url();
    if (u === "https://localhost/") return r.fulfill({ contentType: "text/html; charset=utf-8", body: loader.replace("BUILD='0'", `BUILD='${S.build}'`) });
    if (u === "https://localhost/game.html") return r.fulfill({ contentType: "text/html; charset=utf-8", body: S.bundle });
    if (u.startsWith("https://viranda223.github.io/")) { S.asks++; if (S.mode === "off") return r.abort(); const x = S.net, code = S.mode === "500" ? 500 : 200; if (S.delay) await new Promise((q) => setTimeout(q, S.delay));
      return r.fulfill({ status: code, contentType: "text/html; charset=utf-8", headers: { "access-control-allow-origin": "*", "last-modified": "Wed, 23 Dec 2026 12:00:00 GMT" }, body: x }).catch(() => {}); }
    return r.abort(); });
  const start = async (wait = 600, page) => { const p = page || await c.newPage(); p.on("pageerror", (e) => errs.push(String(e))); const t = Date.now(); await p.goto("https://localhost/", { waitUntil: "commit" });
    await p.waitForFunction(() => window.__bmSrc && document.querySelector('meta[name="tv"]'), null, { timeout: 15000 }); const ms = Date.now() - t; await p.waitForTimeout(wait);
    return { p, ms, ...(await p.evaluate(() => ({ v: document.querySelector('meta[name="tv"]')?.content, src: window.__bmSrc, home: !!document.querySelector("#homePlay") && document.querySelector("#homePlay").offsetHeight > 0, tg: !!document.querySelector('script[src*="telegram.org"]'), up: JSON.parse(localStorage.bm_up || "{}") }))) }; };
  S.mode = "off"; let r = await start(); ok("первый запуск без интернета: встроенная игра", r.v === "встроенная" && r.src === "bundle" && r.home && !r.tg, r); await r.p.close();
  S.mode = "ok"; r = await start(); ok("быстрый интернет: сразу обновлённая игра", r.v === "v1" && r.src === "net" && r.home && !r.tg && r.ms < 1800, r);
  await r.p.evaluate(() => localStorage.setItem("proba", "777")); await r.p.click("#homePlay"); await r.p.waitForTimeout(300);
  ok("игра рабочая: поле и фигуры на экране, «Назад» подключена", await r.p.evaluate(() => document.querySelectorAll("#board .cell").length === 64 && document.querySelectorAll("#tray .slot").length === 3 && typeof window.__back === "function"));
  await r.p.evaluate(() => window.__back()); await r.p.waitForTimeout(300); ok("«Назад» из игры — на главный", await r.p.isVisible("#homePlay"));
  await r.p.evaluate(() => document.querySelector("#homeSet,#homeSettings")?.click()); await r.p.waitForTimeout(300); ok("в настройках: версия приложения и дата игры", /1\.0\.20 · 23\.12/.test(await r.p.textContent("#setVer")), await r.p.textContent("#setVer")); await r.p.close();
  S.mode = "off"; r = await start(); ok("нет интернета: последняя скачанная, данные на месте", r.v === "v1" && r.src === "stored" && r.home && (await r.p.evaluate(() => localStorage.proba)) === "777", r); await r.p.close();
  S.mode = "ok"; S.net = mark("v2"); S.delay = 4000; r = await start(3500); ok("медленный интернет: через ~2 с открылась прошлая версия", r.v === "v1" && r.src === "stored" && r.ms < 3000, r);
  ok("пока играем, новая докачалась, игра не перезапустилась", r.up.h && (await r.p.evaluate(async () => (await (await (await caches.open("bm-game")).match("/bm-game")).text()).includes('content="v2"'))) && (await r.p.evaluate(() => document.querySelector('meta[name="tv"]').content)) === "v1"); await r.p.close();
  S.mode = "off"; S.delay = 0; r = await start(); ok("следующий запуск — уже новая", r.v === "v2" && r.src === "stored", r); await r.p.close();
  S.mode = "ok"; ok("запуски без ошибок", errs.length === 0, errs); errs = [];
  for (const [n, h] of [["обрезанный файл", mark("обрезок").slice(0, 200000)], ["страница-заглушка вместо игры", "<html><body>404</body></html>"], ["игра для более новой оболочки", mark("v9").replace("bm-shell:1", "bm-shell:99")]]) { S.net = h; r = await start(); ok(n + ": не берём, играем в прошлую", r.v === "v2" && r.src === "stored" && r.home, r); await r.p.close(); }
  S.net = mark("v3"); S.mode = "500"; r = await start(); ok("ошибка сайта: прошлая версия", r.v === "v2", r); await r.p.close(); S.mode = "ok";
  S.net = mark("сломанная").replace("window.__bmOk=1", "null.x;window.__bmOk=1"); let p = await c.newPage(); await p.goto("https://localhost/", { waitUntil: "commit" }); await p.waitForTimeout(4500);
  let z = await p.evaluate(() => ({ v: document.querySelector('meta[name="tv"]')?.content, src: window.__bmSrc, home: document.querySelector("#homePlay")?.offsetHeight > 0, up: JSON.parse(localStorage.bm_up) }));
  ok("сломанная версия: сама откатилась на рабочую", z.v === "встроенная" && z.home && z.up.bad && !z.up.h, z); await p.close();
  r = await start(); ok("сломанную второй раз не берём", r.v === "встроенная" && r.home, r); await r.p.close();
  S.net = mark("v4"); r = await start(); ok("исправленная версия приходит как обычно", r.v === "v4" && r.src === "net", r);
  await r.p.evaluate(() => { const s = JSON.parse(localStorage.bm_up); s.t = 2; localStorage.bm_up = JSON.stringify(s); }); await r.p.close(); S.mode = "off"; r = await start(); ok("версия, дважды зависшая при запуске, отброшена", r.v === "встроенная", r); await r.p.close();
  S.mode = "ok"; S.net = mark("v5"); r = await start(); await r.p.close(); S.mode = "off"; S.build = "1.0.21"; S.bundle = mark("новая встроенная"); r = await start(); ok("поставили новое приложение: берётся его игра, а не старая скачанная", r.v === "новая встроенная", r); await r.p.close();
  S.mode = "ok"; S.net = mark("v6"); r = await start(0); await r.p.evaluate(() => { caches.delete("bm-game"); }); await r.p.close(); S.mode = "off"; r = await start(); ok("память телефона очищена: встроенная игра", r.v === "новая встроенная" && r.home, r); await r.p.close();
  await b.close(); console.log(bad ? "ЕСТЬ ОШИБКИ: " + bad : "ВСЕ ПРОВЕРКИ САМООБНОВЛЕНИЯ ПРОЙДЕНЫ"); process.exit(bad ? 1 : 0);
})();
