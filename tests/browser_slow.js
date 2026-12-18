// Плохой интернет (17.12.2026, просьба владельца): медленная загрузка, сервер отвечает через 8 с, сервер «завис» (не отвечает),
// связь пропала. Игра не должна зависать: окна закрываются, кнопки не залипают, партия играется, итоги показываются сразу.
// Запуск: NODE_PATH=<папка с playwright> node tests/browser_slow.js
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http"), zlib = require("zlib");
const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8")
  .replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>', '<script>window.Capacitor={isNativePlatform:()=>true,Plugins:{}}</script>')
  .replace("let st={};", "let st={};window.__t=()=>({st,tray,fits,place});"); // доступ теста к партии (бот ставит фигуры)
if (!html.includes("window.__t=")) throw new Error("нет let st={}");
const gz = zlib.gzipSync(html);
const out = [];
const ok = (n, v, x) => out.push((v ? "ok   " : "FAIL ") + n + (v ? "" : " " + JSON.stringify(x)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  // страница с настоящего (местного) сервера со сжатием, как на GitHub Pages — чтобы работало «замедление сети»
  const srvH = http.createServer((q, r) => { r.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Encoding": "gzip" }); r.end(gz); });
  await new Promise((r) => srvH.listen(0, r));
  const URL_ = "http://127.0.0.1:" + srvH.address().port + "/";
  const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const run = async (mode, net, fontsHang) => {
    const c = await b.newContext({ locale: "ru-RU", viewport: { width: 390, height: 844 } });
    const p = await c.newPage(); p.setDefaultTimeout(5000); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
    if (net) { const cdp = await c.newCDPSession(p); await cdp.send("Network.enable"); await cdp.send("Network.emulateNetworkConditions", Object.assign({ offline: false }, net)); }
    await p.route("**/fonts.googleapis.com/**", (r) => fontsHang ? undefined : r.fulfill({ body: "" }));
    await p.route("**/fonts.gstatic.com/**", (r) => fontsHang ? undefined : r.fulfill({ body: "" }));
    const S = { coins: 120, ready: true, spun: false, mode, calls: [] };
    const cs = () => ({ coins: S.coins, coinPrices: { "avatar:gnome": 250 }, daily: { ready: S.ready, day: 2, rewards: [5, 10, 15, 20, 25, 30, 60] }, spin: { ready: !S.spun }, ach: { done: [], games: 3, best: 700, bestCombo: 3, streak: 1 } });
    await p.route("**/api/**", async (r) => {
      const u = r.request().url(), body = JSON.parse(r.request().postData() || "{}"), name = u.split("/api/")[1];
      S.calls.push(name + (body.action ? ":" + body.action : ""));
      const j = (o, s = 200) => r.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(o) }).catch(() => {});
      if (name === "app/register") return j({ token: "a1." + "cd".repeat(32), name: "ХитрыйКрот" });
      if (name === "me" && S.mode !== "warm") { /* профиль загрузился ещё при хорошей связи */ }
      const m = name === "me" && !S.meDone ? "fast" : S.mode;
      if (m === "hang") return; // сервер не отвечает вообще
      if (m === "down") return r.abort("internetdisconnected");
      if (m === "slow") await sleep(8000);
      if (name === "me") { S.meDone = true; return j(Object.assign({ name: "ХитрыйКрот", linked: false, shop: true, items: ["theme:classic", "fx:std", "avatar:miner"], equip: { theme: "classic", fx: "std", avatar: "miner" } }, cs())); }
      if (name === "coins" && body.action === "spin") { if (S.spun) return j(Object.assign({ error: "already" }, cs()), 409); S.spun = true; S.coins += 25; return j(Object.assign({ ok: true, prize: { coins: 25 } }, cs())); }
      if (name === "coins") { if (!S.ready) return j(Object.assign({ error: "already" }, cs()), 409); S.ready = false; S.coins += 10; return j(Object.assign({ ok: true, got: 10, chest: 0, day: 2, achGot: [] }, cs())); }
      if (name === "stats") return j({ mode: "all", period: "all", top: [{ name: "ХитрыйКрот", score: 700, me: true }], me: { score: 700, place: 1 }, personal: { best: 700, games: 3 } });
      if (name === "game") { S.games = (S.games || 0) + 1; return j({ ok: true }); }
      return j({ ok: true });
    });
    const t0 = Date.now();
    await p.goto(URL_, { waitUntil: "commit", timeout: 60000 });
    await p.waitForSelector("#home.show", { timeout: 30000 }).catch(() => {});
    const load = Date.now() - t0;
    await p.waitForFunction(() => !document.getElementById("homeWheel").hidden, null, { timeout: 15000 }).catch(() => {});
    return { p, c, S, errs, load };
  };
  const vis = (p, s) => p.isVisible(s);
  const playToEnd = async (p) => {
    await p.click("#homePlay"); await sleep(200);
    // ставим фигуры, пока ходы есть (как бот), затем ждём итоги
    for (let k = 0; k < 400; k++) {
      const moved = await p.evaluate(() => {
        const { st, tray, fits, place } = window.__t(); if (st.over) return false;
        for (let s = 0; s < 3; s++) { const pc = tray[s]; if (!pc) continue;
          for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (fits(pc.shape, r, c)) { place(s, r, c); return true; } }
        return false; });
      if (!moved) break;
      await sleep(30);
    }
    await p.waitForSelector("#over.show", { timeout: 15000 }).catch(() => {});
  };

  // 1) медленный мобильный интернет (как слабый 3G: задержка 1,5 с, 40 КБ/с)
  {
    const { p, c, errs, load } = await run("fast", { latency: 1500, downloadThroughput: 40 * 1024, uploadThroughput: 20 * 1024 });
    ok("слабый 3G: игра открылась (главный экран) за " + (load / 1000).toFixed(1) + " с — не дольше 12 с", load < 12000, load);
    ok("слабый 3G: ошибок JS нет", errs.length === 0, errs);
    await c.close();
  }
  // 1б) серверы шрифтов Google не отвечают (бывает в некоторых странах) — игра всё равно открывается
  {
    const { c, errs, load } = await run("fast", null, true);
    ok("шрифты Google не отвечают: игра открылась за " + (load / 1000).toFixed(1) + " с — не дольше 3 с", load < 3000, load);
    ok("шрифты Google не отвечают: ошибок JS нет", errs.length === 0, errs);
    await c.close();
  }
  // 2) сервер отвечает через 8 с
  {
    const { p, c, S, errs } = await run("slow");
    // награда за вход — сразу
    await p.click("#homeTasks"); await sleep(300);
    const t = Date.now(); await p.click("#tdaily"); await sleep(150);
    ok("медленный сервер: награда за вход видна сразу (баланс 130 через 0,15 с)", (await p.textContent("#tbal")) === "130", await p.textContent("#tbal"));
    await sleep(9000);
    ok("медленный сервер: после ответа баланс 130, кнопка неактивна", (await p.textContent("#tbal")) === "130" && (await p.isDisabled("#tdaily")));
    await p.click("#taskClose"); await sleep(300);
    // колесо: сразу видно, что «крутится», окно можно закрыть и открыть
    await p.click("#homeWheel"); await sleep(300);
    await p.click("#whSpin"); await sleep(600);
    const spinning = await p.evaluate(() => getComputedStyle(document.getElementById("whRot")).transform !== "none" || document.getElementById("whRot").classList.contains("wait"));
    ok("медленный сервер: колесо начинает крутиться сразу, не ждёт сервер", spinning);
    await sleep(14000);
    ok("медленный сервер: приз пришёл (+25 🪙)", /\+25/.test(await p.textContent("#whRes")), await p.textContent("#whRes"));
    await p.click("#whClose"); await sleep(300);
    ok("медленный сервер: окно колеса закрылось", !(await vis(p, "#wheel.show")));
    // партия до конца — итоги показываются, не дожидаясь сервера
    await playToEnd(p);
    ok("медленный сервер: партия доиграна, итоги показаны", await vis(p, "#over.show"));
    await sleep(9000);
    ok("медленный сервер: партия дошла до сервера", S.games === 1, S.games);
    ok("медленный сервер: ошибок JS нет", errs.length === 0, errs);
    await c.close();
  }
  // 3) сервер «завис» — не отвечает совсем
  {
    const { p, c, S, errs } = await run("hang");
    await p.click("#homeTasks"); await sleep(300); await p.click("#tdaily"); await sleep(200);
    ok("завис: награда показана сразу", (await p.textContent("#tbal")) === "130");
    await sleep(17000);
    ok("завис: через ~15 с откат и «Нет связи»", (await p.textContent("#tbal")) === "120" && /связи/.test(await p.textContent("#thint")) && !(await p.isDisabled("#tdaily")), [await p.textContent("#tbal"), await p.textContent("#thint")]);
    await p.click("#taskClose"); await sleep(300);
    await p.click("#homeWheel"); await sleep(300); await p.click("#whSpin"); await sleep(1000);
    await p.click("#whClose"); await sleep(400);
    ok("завис: окно колеса можно закрыть, пока ждём сервер", !(await vis(p, "#wheel.show")));
    await p.click("#homeWheel"); await sleep(17000);
    ok("завис: через ~15 с колесо пишет «Нет связи», кнопка «Крутить» снова активна", /связи/.test(await p.textContent("#whRes")) && !(await p.isDisabled("#whSpin")), [await p.textContent("#whRes")]);
    await p.click("#whClose"); await sleep(300);
    await p.click("#homeRate"); await sleep(800);
    ok("завис: рейтинг открылся (загрузка/кэш), окно закрывается", await vis(p, "#stats.show"));
    await p.evaluate(() => document.querySelector("#stats .xbtn, #statsClose, #stats button")?.click()); await sleep(300);
    await p.evaluate(() => { for (const m of document.querySelectorAll(".modal.show")) if (m.id !== "home") m.classList.remove("show"); });
    await playToEnd(p);
    ok("завис: партия играется и итоги показаны", await vis(p, "#over.show"));
    ok("завис: ошибок JS нет", errs.length === 0, errs);
    await c.close();
  }
  // 4) связь пропала (запросы сразу с ошибкой)
  {
    const { p, c, errs } = await run("down");
    await p.click("#homeTasks"); await sleep(300); await p.click("#tdaily"); await sleep(600);
    ok("нет связи: награда вернулась, «Нет связи»", (await p.textContent("#tbal")) === "120" && /связи/.test(await p.textContent("#thint")));
    await p.click("#taskClose"); await sleep(300);
    await p.click("#homeWheel"); await sleep(300); await p.click("#whSpin"); await sleep(1500);
    ok("нет связи: колесо — «Нет связи», вращение не потрачено", /связи/.test(await p.textContent("#whRes")) && !(await p.isDisabled("#whSpin")), await p.textContent("#whRes"));
    await p.click("#whClose"); await sleep(300);
    await playToEnd(p);
    ok("нет связи: партия играется и итоги показаны", await vis(p, "#over.show"));
    const pend = await p.evaluate(() => JSON.parse(localStorage.getItem("bm_pending") || "[]").length);
    await sleep(8000);
    const pend2 = await p.evaluate(() => JSON.parse(localStorage.getItem("bm_pending") || "[]").length);
    ok("нет связи: партия ждёт в очереди на телефоне", pend2 === 1, [pend, pend2]);
    ok("нет связи: ошибок JS нет", errs.length === 0, errs);
    await c.close();
  }
  await b.close(); srvH.close();
  console.log(out.join("\n"));
  const bad = out.filter((x) => x.startsWith("FAIL"));
  console.log(bad.length ? "\nОШИБОК: " + bad.length : "\nВСЕ ПРОВЕРКИ ПЛОХОГО ИНТЕРНЕТА ПРОЙДЕНЫ");
  process.exit(bad.length ? 1 : 0);
})();
