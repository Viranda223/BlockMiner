// Статистика экспедиции: каждая попытка уходит на сервер один раз, при обрыве связи ждёт и досылается. NODE_PATH=<playwright> node tests/browser_expstat.js
const { chromium } = require("playwright"), fs = require("fs"), path = require("path");
let html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8").replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>', '<script>window.Telegram={WebApp:{initData:"x=1",initDataUnsafe:{},ready(){},expand(){}}}</script>')
  .replace("\n/* при открытии — продолжаем", "\nwindow.__S={start:lvStart,exit:lvExit,stuck:lvStuck,move:(l)=>{st.moves++;st.active=42;if(l!=null)LV.left=l+1;lvMove(0,null)},win:()=>{st.moves++;st.active=42;for(const k in LV.goal)LV.got[k]=LV.goal[k];lvMove(0,null)}};\n/* при открытии — продолжаем");
let bad = 0; const ok = (n, c, x) => { console.log(c ? "ok  " : "FAIL", n, c ? "" : JSON.stringify(x)); if (!c) bad++; };
(async () => { const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 390, height: 844 } }), got = [], errs = []; let down = false, me = null;
  p.on("pageerror", (e) => errs.push(String(e)));
  await p.route(/^https?:/, (r) => { const u = r.request().url(); if (u === "http://bm.test/") return r.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    if (u.endsWith("/api/exp") && !down) { const j = JSON.parse(r.request().postData()); got.push(j); return r.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" }, body: '{"ok":true}' }); }
    if (u.endsWith("/api/me") && me) return r.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(me) }); return r.abort(); });
  await p.addInitScript(() => { localStorage.bm_pmask = "skip"; localStorage.bm_lang = "ru"; }); await p.goto("http://bm.test/"); await p.waitForTimeout(600);
  const T = (f) => p.evaluate(f), all = () => got.flatMap((g) => g.a);
  await T(() => { __S.start(1); __S.exit(); }); await p.waitForTimeout(1800); ok("открыл и вышел без хода — не считается", !got.length, got);
  await T(() => { __S.start(2); __S.win(); __S.exit(); }); await p.waitForTimeout(1900); ok("победа отправлена один раз", all().length === 1 && all()[0][0] === 2 && all()[0][1] === "w" && all()[0][3] > 0 && all()[0][4] === 42 && got[0].v >= 2, got);
  down = true; await T(() => { __S.start(3); __S.move(0); __S.start(4); __S.move(); __S.stuck(); __S.start(5); __S.move(); __S.exit(); }); await p.waitForTimeout(1900);
  ok("нет связи — ждут в телефоне", (await T(() => JSON.parse(localStorage.bm_exp_q).length)) === 3);
  down = false; await T(() => { __S.start(6); __S.move(); __S.start(6); }); await p.waitForTimeout(1900);
  ok("связь есть — досланы все", all().slice(1).map((x) => x[0] + x[1]).join() === "3m,4s,5q,6q", all()); ok("очередь пуста", (await T(() => localStorage.bm_exp_q)) === "[]"); 
  ok("звёзды уходят вместе с попытками", /^0[1-3]$/.test(got[got.length - 1].p), got[got.length - 1]);
  // другой телефон: звёзды приходят с сервера, лучшее по каждому уровню, лишнее досылается
  const n0 = got.length, own = (await T(() => JSON.parse(localStorage.bm_exp)))[2]; me = { name: "Тест", exp: true, es: "31" + "2" }; await p.reload(); await p.waitForTimeout(1200);
  const d = await T(() => JSON.parse(localStorage.bm_exp)); ok("звёзды с сервера", d[1] === 3 && d[2] === own && d[3] === 2, d); ok("кнопка: уровень 4", /4/.test(await T(() => document.getElementById("homeExpS").textContent)));
  ok("лишнее дослано один раз", got.length - n0 === (own > 1 ? 1 : 0) && (own < 2 || got[got.length - 1].p === "3" + own + "2"), got.slice(n0)); me = { name: "Тест", exp: true, es: "<b>9" }; await p.reload(); await p.waitForTimeout(900); ok("мусор с сервера не ломает", (await T(() => JSON.parse(localStorage.bm_exp)))[1] === 3);
  ok("без ошибок JS", !errs.length, errs);
  await b.close(); console.log(bad ? "ПРОБЛЕМ: " + bad : "СТАТИСТИКА ЭКСПЕДИЦИИ РАБОТАЕТ"); process.exit(bad ? 1 : 0); })();
