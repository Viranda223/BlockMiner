// ПЛАВНОСТЬ (правило владельца 22.12.2026: всё новое — сразу без лагов). Телефон имитируется замедлением процессора ×4.
// Сцены: главный экран и карта в покое, ход, сгорание 3 линий (бесконечная игра в двух темах и уровень экспедиции с рудой).
// Считается: время хода, пересчёты раскладки за ход, самая долгая задача после хода, работа «в покое», анимации, которые
// перерисовываются каждый кадр (разрешены только transform/opacity). Видеокарту телефона тест НЕ видит.
// Запуск: NODE_PATH=<playwright> node tests/browser_perf.js   (гонять ОДИН, не вместе с другими тестами)
const { chromium } = require("playwright"); const fs = require("fs"), path = require("path");
const LIM = { move: 25, layouts: 6, longest: 80, idle: 60 }; // мс (ход), штук, мс (задача), мс работы за секунду покоя
let html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8").replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>', "").replace("\n/* при открытии — продолжаем", `
window.__T={place,lvGo,mole:()=>$('lvMole').dataset.m,lvStart,lvExit,setExp,rich:()=>{window.Telegram={WebApp:{initData:'x=1'}};shopSt={items:[],equip:{}};setCoins({coins:5,coinPrices:{},daily:{},spin:{},ach:{done:[]}});okSave('3'.repeat(40));for(let i=1;i<=40;i++)expDone[i]=3;const t=performance.now();expOpen();return performance.now()-t},poor:()=>{window.Telegram=undefined;okSave('');expDone={};hide('expMap')},pz:()=>{pzShow('c20')},setShop,prep:(clear,k)=>{const lv=!!LV;grid=Array(64).fill(null);tray=[0,1,2].map(()=>({shape:[[1],[1],[1]],color:COLORS[k%COLORS.length]}));
 if(clear)for(let r=0;r<3;r++)for(let c=0;c<7;c++)grid[r*8+c]=COLORS[(r+c+k)%COLORS.length];else grid[63]=COLORS[0];
 if(lv){LV.over=false;LV.left=20;LV.goal={g:99,d:99,f:99,r:99,l:99,h:99};LV.got={g:0,d:0,f:0,r:0,l:0,h:0};LV.mk=[];if(LV.t!=='h')LV.t='or';lvFOff();LV.ore=Array(64).fill(0);LV.ob=Array(64).fill(0);if(clear)[1,4,10,13,17,22].forEach((i,j)=>LV.ore[i]=j%2?'d':'g');if(clear===2){[2,5,11,18,21,26,28,34].forEach((i,j)=>{LV.ob[i]=j%2?2:1;LV.ore[i]=0;grid[i]=ROCK});[12,19].forEach(i=>{LV.ob[i]='b';LV.ore[i]=0;grid[i]=BARR});[24,25,27,29,33,35].forEach((i,j)=>{grid[i]=COLORS[j];if(j%2)LV.ore[i]='g'})}}
 if(lv&&LV.f){LV.m=LV.f[0]-1;LV.mk=[40,45,50];grid[45]=COLORS[1];if(LV.k)[6,14].forEach(i=>{if(grid[i])LV.ore[i]='f'})}
 combo=clear?3:0;boardVer++;drawBoard();drawTray();if(lv){lvUi(true);if(LV.mk.length)lvMk(true)}}};window.__dig=()=>expDig(()=>{});
/* при открытии — продолжаем`);
let fails = 0; const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }), U = "http://bm.test/"; let errs = 0; p.on("pageerror", (e) => { errs++; console.log("ОШИБКА", e.message); });
  await p.route(/^https?:/, (r) => r.request().url() === U ? r.fulfill({ contentType: "text/html; charset=utf-8", body: html }) : r.abort());
  await p.addInitScript(() => { Object.assign(localStorage, { bm_pmask: "skip", bm_lang: "ru", bm_exp_in: "2", bm_music: "0" }); window.__lt = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lt.push([e.startTime, e.duration]))).observe({ entryTypes: ["longtask"] }); });
  await p.goto(U); await p.waitForTimeout(1500); const c = await p.context().newCDPSession(p); await c.send("Performance.enable"); await c.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const M = async () => Object.fromEntries((await c.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const say = (n, t, bad) => { if (bad) fails++; console.log((bad ? "FAIL " : "ок   ") + n + ": " + t); };
  const idle = async (n) => { await p.waitForTimeout(3500); const a = await M(); await p.waitForTimeout(2000); const z = await M(), ms = (z.TaskDuration - a.TaskDuration) * 500;
    const bad = await p.evaluate(() => { const r = new Set(); document.getAnimations().forEach((x) => { if (x.playState !== "running") return; const e = x.effect.target; if (!e || !e.getClientRects().length) return; x.effect.getKeyframes().forEach((k) => Object.keys(k).forEach((q) => { if (!/^(offset|computedOffset|easing|composite|transform|opacity|translate|scale|rotate|visibility)$/.test(q)) r.add((e.id || e.className.baseVal || e.className) + ":" + q); })); }); return [...r]; });
    say(n + " (покой)", `работы ${ms.toFixed(0)} мс за секунду, раскладок ${z.LayoutCount - a.LayoutCount}` + (bad.length ? ", тяжёлые анимации: " + bad.join(", ") : ""), ms > LIM.idle || bad.length); };
  const move = async (n, clear) => { const T = [], L = [], W = []; for (let k = 0; k < (clear === 2 ? 15 : 9); k++) { // у взрыва разброс большой — больше попыток, предел тот же
     
      await p.evaluate(([cl, k]) => __T.prep(cl, k), [clear, k]); await p.waitForTimeout(clear ? 500 : 250); const a = await M(); const r = await p.evaluate((cl) => { const t = performance.now(); __T.place(0, 0, 7); return [t, performance.now() - t]; }, clear); const z = await M();
      await p.waitForTimeout(clear === 2 ? 2300 : clear ? 1300 : 400); const lt = await p.evaluate((t) => Math.max(0, ...window.__lt.filter((x) => x[0] >= t - 5).map((x) => x[1])), r[0]); if (k > 1) { T.push(r[1]); L.push(z.LayoutCount - a.LayoutCount); W.push(lt); } }
    say(n, `ход ${med(T).toFixed(1)} мс, раскладок ${med(L)}, самая долгая задача ${med(W).toFixed(0)} мс`, med(T) > LIM.move || med(L) > LIM.layouts || med(W) > LIM.longest); };
  await p.evaluate(() => { __T.setExp(true); fitHome(); }).catch(() => {}); await idle("Главный экран");
  await p.click("#homeExp"); await idle("Карта экспедиции"); await p.click("#expX");
  { const t = await p.evaluate(() => __T.rich()); say("Карта с сундуками, открытие", t.toFixed(0) + " мс", t > LIM.longest); await idle("Карта, все три приза ждут"); await p.evaluate(() => __T.pz()); await idle("Открытый сундук"); await p.evaluate(() => { document.getElementById("expPz").classList.remove("show"); __T.poor(); }); }
  await p.evaluate(() => document.getElementById("home").classList.remove("show"));
  for (const t of ["classic", "neon", "stone"]) { await p.evaluate((t) => __T.setShop({ equip: { theme: t }, items: [], coins: 0 }), t); await p.waitForTimeout(1500); await move(`Бесконечная, ${t}, обычный ход`, 0); await move(`Бесконечная, ${t}, 3 линии`, 1); await idle(`Бесконечная, ${t}`); }
  { const t = await p.evaluate(() => { const t = performance.now(); __T.lvGo(16); document.body.offsetHeight; return performance.now() - t; }); say("Окошко с целью, открытие", t.toFixed(0) + " мс", t > LIM.longest); await idle("Окошко с целью"); await p.click("#lgGo"); }
  await p.evaluate(() => __T.lvStart(7)); await p.waitForTimeout(1500); await move("Экспедиция, обычный ход", 0); await move("Экспедиция, 3 линии с рудой", 1); await move("Экспедиция, 3 линии: камни, 2 бочки, руда", 2); await idle("Экспедиция, Пухляш гуляет"); await p.waitForTimeout(12000); await idle("Экспедиция, Пухляш спит");
  // слой 2: обвал (камни падают в тот же ход), темнота с фонарями, Голем; перетаскивание в темноте; мини-видео «дорылся до камня»
  await p.evaluate(() => __T.lvStart(21)); await p.waitForTimeout(1500); await move("Камень, ход с обвалом", 0); await move("Камень, 3 линии и обвал", 1);
  await p.evaluate(() => __T.lvStart(35)); await p.waitForTimeout(1500); await move("Темнота, 3 линии, фонари, обвал", 1); await p.evaluate(() => __T.lvStart(35)); await idle("Темнота, глаза моргают");
  { const s = await p.locator("#tray .slot").nth(1).boundingBox(); await p.mouse.move(s.x + 50, s.y + 40); await p.mouse.down(); await p.waitForTimeout(200); const a = await M(); for (let i = 0; i < 60; i++) { await p.mouse.move(80 + i * 4, 640 - Math.abs(30 - i) * 8); await p.waitForTimeout(16); } const z = await M(), ms = (z.TaskDuration - a.TaskDuration) * 1000 / 60; await p.mouse.move(3, 840); await p.mouse.up(); say("Темнота, тащу фигуру", `${ms.toFixed(1)} мс на движение`, ms > LIM.move); }
  await p.evaluate(() => __T.lvStart(40)); await p.waitForTimeout(1500); await move("Голем, 3 линии: удар и обвал", 1); await p.evaluate(() => __T.lvStart(40)); await idle("Голем ждёт");
  { const n0 = await p.evaluate(() => { window.__lt.length = 0; const t = performance.now(); __dig(); return performance.now() - t; }); const a = await M(); await p.waitForTimeout(6000); const z = await M(), w = await p.evaluate(() => Math.max(0, ...window.__lt.slice(1).map((x) => x[1]))); say("Мини-видео «дорылся до камня»", `подготовка ${n0.toFixed(0)} мс, работы ${((z.TaskDuration - a.TaskDuration) * 1000 / 6).toFixed(0)} мс за секунду, самая долгая задача ${w.toFixed(0)} мс`, n0 > LIM.longest || w > LIM.longest); }
  await b.close(); if (errs) fails++; console.log(fails ? "ЕСТЬ ТОРМОЗА: " + fails : "ПЛАВНОСТЬ В НОРМЕ"); process.exit(fails ? 1 : 0);
})();
