// ЭКСПЕДИЦИЯ в браузере: кнопка только у допущенных, карта, уровень (ход перетаскиванием), пауза, победа, поражение,
// возврат бесконечной партии, экраны от 280 до 1024 px, английский без русских букв.
// Запуск: NODE_PATH=<playwright> node tests/browser_exp.js [папка_для_скриншотов]
const { chromium } = require("playwright"); const fs = require("fs"), path = require("path");
const SHOTS = process.argv[2] || ""; let html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
html = html.replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>', "").replace("\n/* при открытии — продолжаем", `
window.__T={setShop,lvExit,get:()=>({grid,tray,score,moves:st.moves,LV,best,save:localStorage.getItem('bm_save')}),fits,place,lvStart,near:()=>{/* почти готовая победа */LV.ore.forEach((o,k)=>{if(o){LV.got[o]++;LV.ore[k]=0}});LV.got.l=LV.goal.l;const o=Object.keys(LV.goal).find(k=>LV.goal[k]);LV.got[o]--;const i=0;LV.ore[i]=o==='l'?0:o;for(let c=0;c<8;c++)grid[c]=c<7?'#f7931a':null;tray[0]={shape:[[1]],color:'#2ee6a6'};drawBoard();drawTray()},left:n=>{LV.left=n},save:saveGame,setExp};window.fitHome=fitHome;
/* при открытии — продолжаем`);
const URL0 = "http://bm.test/";
const SCREENS = [["ru", 390, 844, 1], ["en", 390, 844, 1], ["ru", 320, 568, 1], ["en", 280, 653, 1], ["ru", 360, 640, 1], ["ru", 430, 932, 1], ["ru", 820, 1180, 0], ["en", 1280, 800, 0]];
let oks = 0, fails = 0; const ok = (n, c, x) => { if (c) oks++; else { fails++; console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x)); } };
async function run(b, [lang, w, h, phone]) {
  const N = `${w}x${h} ${lang}`, ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: SHOTS ? 2 : 1 }), p = await ctx.newPage(), errs = [];
  p.on("pageerror", (e) => errs.push(String(e))); await p.route(/^https?:/, (r) => r.request().url() === URL0 ? r.fulfill({ contentType: "text/html; charset=utf-8", body: html }) : r.abort());
  await p.addInitScript(([l, ph]) => { if (!localStorage.bm_lang) { localStorage.bm_lang = l; localStorage.bm_pmask = "skip"; }
    if (ph) document.addEventListener("DOMContentLoaded", () => { const s = document.documentElement.style, old = innerHeight <= 700; s.setProperty("--tg-safe-area-inset-top", old ? "24px" : "47px"); s.setProperty("--tg-content-safe-area-inset-top", "46px"); s.setProperty("--tg-safe-area-inset-bottom", old ? "0px" : "34px"); }); }, [lang, phone]);
  const shot = async (n) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `${w}_${lang}_${n}.png`) }); };
  const T = (f, a) => p.evaluate(f, a), wait = (t) => p.waitForTimeout(t);
  const lay = async (n, sel, noScroll) => { const r = await T(([s, ns]) => { const W = innerWidth, H = innerHeight, bad = [], R = document.querySelector(s); const vis = (e) => { for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x); if (c.display === "none" || x.hidden) return false; } return true; };
      R.querySelectorAll("*").forEach((e) => { if (!vis(e) || e.closest(".lvconf,.rk,.mole,.shard,.fxcv") || e.closest("svg") && e.tagName !== "svg") return; const q = e.getBoundingClientRect(); if (!q.width) return; if (q.left < -1 || q.right > W + 1) bad.push("вбок " + (e.id || e.className.baseVal || e.className)); if (ns && (q.bottom > H + 1 || q.top < -1)) bad.push("вниз/вверх " + (e.id || e.className.baseVal || e.className || e.tagName)); });
      return bad.slice(0, 5); }, [sel, noScroll]); ok(`${N}: ${n} помещается`, !r.length, r);
    if (lang === "en") { const t = await T((s) => document.querySelector(s).innerText, sel); ok(`${N}: ${n} — без русских букв`, !/[а-яё]/i.test(t), (t.match(/.*[а-яё].*/i) || [])[0]); } };
  await p.goto(URL0); await wait(700);
  ok(`${N}: без разрешения кнопки нет`, !(await p.isVisible("#homeExp")));
  // начать бесконечную партию: 2 хода
  await p.click("#homePlay"); for (let k = 0; k < 2; k++) { await T(() => { const { tray } = __T.get(); for (let i = 0; i < 3; i++) if (tray[i]) for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (__T.fits(tray[i].shape, r, c)) return __T.place(i, r, c); }); await wait(200); }
  await T(() => __T.setExp(true)); await wait(500); await p.reload(); await wait(700);
  await T(() => { setShop({ equip: { theme: "classic", avatar: "miner" }, items: [], coins: 1424 }); setCoins({ coins: 1424, daily: { day: 3, ready: true, rewards: [5, 10, 15, 20, 25, 30, 60] }, spin: { ready: true }, ach: { done: [], games: 12, best: 900 } }); fitHome(); }); await wait(200);
  const before = await T(() => { __T.save(); const g = __T.get(); const v = JSON.parse(g.save) || {}; if (v.st) delete v.st.active; delete v.t; delete v.ts; return JSON.stringify([g.grid, g.tray, g.score, g.moves, g.best, v]); });
  ok(`${N}: кнопка видна`, await p.isVisible("#homeExp")); await lay("главный", "#home", true); const al = async (label, strict) => { const q = await T((lb) => { const P = document.getElementById("homePlay"); if (lb) { P.textContent = lb; fitHome(); } const rg = (e) => { const w = document.createTreeWalker(e, 4); let n, t; while ((t = w.nextNode())) if (/\p{L}/u.test(t.nodeValue)) n = t; const r = document.createRange(); r.setStart(n, n.nodeValue.search(/\p{L}/u)); r.setEnd(n, n.nodeValue.length); return r.getBoundingClientRect(); }; const a = rg(P), b = rg(document.getElementById("homeExpT")), c = rg(document.getElementById("homeExpS")), m = document.querySelector("#homeExpM svg").getBoundingClientRect(), B = document.getElementById("homeExp").getBoundingClientRect(); return { mid: (a.left + a.right - b.left - b.right) / 2, u: c.left - a.left, inside: m.left > B.left + 4 && b.right < B.right - 4 && m.right < b.left }; }, label); ok(`${N}: «Экспедиция» по центру слова ${label || "на кнопке"}`, Math.abs(q.mid) < 1 && q.inside && (!strict || Math.abs(q.u) < 1), q); };
 
  // оформление: в уровне всегда «Земля», после выхода — купленная тема как была
  { const th = () => T(() => [...document.body.classList].filter((c) => /^th-|^dep$/.test(c)).join() + "|" + document.getElementById("mine").firstChild.style.backgroundImage.length + "|" + document.getElementById("depth").hidden);
    for (const t of ["neon", "matrix", "classic"]) { await T((t) => __T.setShop({ equip: { theme: t }, items: [], coins: 0 }), t); await wait(60); const a = await th(); await T(() => __T.lvStart(7)); await wait(60); const m = await th();
      await T((t) => __T.setShop({ equip: { theme: t }, items: [], coins: 1 }), t); const m2 = await th(); if (t === "neon") await shot("4earth"); await T(() => __T.lvExit()); await wait(60); const z = await th();
      ok(`${N}: в уровне «Земля», потом снова ${t}`, /^th-earth\|/.test(m) && m === m2 && a === z && a !== m, { a, m, m2, z }); }
    await T(() => __T.setShop(null)); await T(() => { fitHome(); }); }
 await al(); if (lang === "ru") { await al("▶ Играть", true); await shot("1play"); } await shot("1home");
  await p.click("#homeExp"); await wait(300);
  const X = await T(() => { const x = document.getElementById("xin"); const an = document.getAnimations().filter((a) => x.contains(a.effect.target)); const at = (t) => { an.forEach((a) => { a.pause(); a.currentTime = t; }); const c = x.querySelector(".xcg").getBoundingClientRect(), s = x.querySelector(".xwr svg").getBoundingClientRect(), d = x.querySelector(".xdk").getBoundingClientRect(); return c.left > 0 && c.right < innerWidth && c.top > 0 && c.bottom < innerHeight && s.left <= 0 && s.right >= innerWidth && s.top <= 0 && s.bottom >= innerHeight && d.left <= 0 && d.right >= innerWidth && d.bottom >= innerHeight; }; window.__at = at; const r = [0, 1000, 2000, 2880, 3999].map(at); return r; });
  ok(`${N}: спуск — лифт на экране, фон без дыр`, X.every(Boolean), X); if (SHOTS) for (const t of [100, 1200, 3400]) { await T((t) => __at(t), t); await shot("9lift" + t); }
  await p.mouse.click(w / 2, h - 30); await wait(500); ok(`${N}: тап пропускает спуск, открыта карта`, !(await p.locator("#xin").count()) && await p.isVisible("#expMap") && await T(() => !__T.get().LV));
  await p.click("#expX"); await p.click("#homeExp"); await wait(200); ok(`${N}: второй раз — сразу карта`, !(await p.locator("#xin").count()) && await p.isVisible("#expMap"));
  await p.click("#expPlq"); await wait(300); ok(`${N}: табличка повторяет спуск`, (await p.locator("#xin").count()) === 1); await wait(4500); ok(`${N}: спуск сам заканчивается`, !(await p.locator("#xin").count())); await lay("карта", "#expMap"); ok(`${N}: кнопка уровня видна`, await p.isVisible("#expGo")); await shot("2map");
  ok(`${N}: закрытые уровни не нажимаются`, (await p.locator(".nd[disabled]").count()) === 19);
  await p.click("#expGo"); await wait(500); await lay("уровень", ".app", true); await shot("3level");
  const G = await T(() => { const b = document.getElementById("board").getBoundingClientRect(), l = document.getElementById("lvTop").getBoundingClientRect(), o = [...document.querySelectorAll("#lvOre i")].map((e) => { const r = e.getBoundingClientRect(), c = document.querySelectorAll("#board>.cell")[+e.dataset.k].getBoundingClientRect(); return Math.abs(r.left - c.left) + Math.abs(r.top - c.top); }); return { y: b.top, w: b.width, top: l.bottom <= b.top + 1, ore: Math.max(...o), n: o.length, tray: [...document.querySelectorAll("#tray .slot .piece")].every((e) => e.getBoundingClientRect().top >= b.bottom - 2) }; });
  ok(`${N}: руда ровно на блоках`, G.n === 2 && G.ore < 2, G); ok(`${N}: шапка не налезает на поле`, G.top, G); ok(`${N}: фигуры под полем`, G.tray, G); ok(`${N}: поле не мелкое`, G.w >= 210, G);
  // настоящий ход пальцем
  const mv = await T(() => { const { tray } = __T.get(); for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (__T.fits(tray[0].shape, r, c)) return [r, c, tray[0].shape.length, tray[0].shape[0].length]; });
  const sl = await p.locator("#tray .slot").first().boundingBox(), bd = await p.locator("#board").boundingBox(), z = await T(() => +document.documentElement.style.zoom || 1), cs = (bd.width / z - 31) / 8, st = cs + 3;
  const tx = bd.x + (5 + mv[1] * st + (mv[3] * st - 3) / 2) * z, ty = bd.y + (5 + mv[0] * st + (mv[2] * st - 3) / 2) * z, sx = sl.x + sl.width / 2, sy = sl.y + sl.height / 2, l0 = await T(() => __T.get().LV.left);
  await p.mouse.move(sx, sy); await p.mouse.down(); for (let i = 1; i <= 5; i++) await p.mouse.move(sx + (tx - sx) * i / 5, sy + (ty - sy) * i / 5); await p.mouse.up(); await wait(300);
  ok(`${N}: ход перетаскиванием`, (await T(() => __T.get().LV.left)) === l0 - 1);
  await p.click("#lvPauseB"); await wait(150); await lay("пауза", "#lvPause", true); await shot("3pause"); await p.click("#lvRes");
  // в главное меню: домик (после хода — двойное нажатие) и пункт в паузе
  await p.click("#lvHomeB"); await wait(150); ok(`${N}: домик после хода сначала предупреждает`, (await T(() => !!__T.get().LV)) && await p.isVisible(".flash")); await lay("предупреждение", "body"); await shot("3home");
  await p.click("#lvHomeB"); await wait(200); ok(`${N}: домик ведёт в главное меню`, (await T(() => !__T.get().LV)) && await p.isVisible("#homePlay") && !(await p.isVisible("#expMap")));
  await p.click("#homeExp"); await p.click("#expGo"); await wait(200); await p.click("#lvPauseB"); await p.click("#lvMenu"); await wait(200); ok(`${N}: «В главное меню» в паузе`, (await T(() => !__T.get().LV)) && await p.isVisible("#homePlay"));
  await p.click("#homeExp"); await p.click("#expGo"); await wait(200); await p.click("#lvHomeB"); await wait(200); ok(`${N}: без ходов домик выходит сразу`, await p.isVisible("#homePlay")); await p.click("#homeExp"); await p.click("#expGo"); await wait(200);
  // победа
  await T(() => { __T.lvStart(1); __T.near(); __T.place(0, 0, 7); }); await wait(1700); ok(`${N}: победа`, await p.isVisible("#lvEnd h2") && (await p.locator("#leS .st.on").count()) === 3); await lay("победа", "#lvEnd", true); await shot("4win");
  await p.click("#leGo"); await wait(300); const top2 = await T(() => document.getElementById("board").getBoundingClientRect().top); ok(`${N}: поле не прыгает от реплик`, Math.abs(top2 - G.y) < 1, [top2, G.y]); ok(`${N}: «Дальше» — уровень 2`, (await T(() => __T.get().LV.n)) === 2); await shot("5lines");
  // 2 звезды: понятная подпись (уровень 4, 19 ходов, осталось 3 → пройден за 16, для трёх звёзд — за 14)
  await T(() => { __T.lvStart(4); __T.near(); __T.left(4); __T.place(0, 0, 7); }); await wait(1700); const hint = await p.innerText("#leH");
  ok(`${N}: подпись про звёзды`, hint === (lang === "en" ? "Completed in 16 moves.\nFor 3 stars, do it in 14." : "Уровень пройден за 16 ходов.\nДля 3 звёзд нужно за 14."), hint); await lay("победа на 2 звезды", "#lvEnd", true); await shot("8two");
  await T(() => { document.getElementById("lvEnd").classList.remove("show"); __T.lvStart(2); });
  // поражение: последний ход
  await T(() => { __T.left(1); const { tray } = __T.get(); for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (__T.fits(tray[0].shape, r, c)) return __T.place(0, r, c); }); await wait(1500);
  ok(`${N}: поражение`, await p.isVisible("#lvEnd.lose")); await lay("поражение", "#lvEnd", true); await shot("6lose");
  await p.click("#leMap"); await wait(300); ok(`${N}: на карте 1 и 4 пройдены, 2 открыт`, (await p.locator(".nd.done").count()) === 2 && (await p.locator(".nd.cur").getAttribute("data-n")) === "2"); await shot("7map2");
  await p.click("#expX"); await p.click("#homePlay"); await wait(200);
  const after = await T(() => { const g = __T.get(); const v = JSON.parse(g.save) || {}; if (v.st) delete v.st.active; delete v.t; delete v.ts; return JSON.stringify([g.grid, g.tray, g.score, g.moves, g.best, v]); }); ok(`${N}: бесконечная партия вернулась как была`, after === before, after === before ? 0 : [before.slice(-700), after.slice(-700)]); ok(`${N}: обычная шапка вернулась`, await p.isVisible("header"));
  await p.reload(); await wait(600); ok(`${N}: звёзды сохранились`, (await T(() => JSON.parse(localStorage.bm_exp)["1"])) === 3);
  ok(`${N}: без ошибок`, !errs.length, errs.slice(0, 3)); await ctx.close();
}
(async () => { const b = await chromium.launch(); for (let i = 0; i < SCREENS.length; i += 3) await Promise.all(SCREENS.slice(i, i + 3).map((s) => run(b, s).catch((e) => ok(s.join(), false, String(e).slice(0, 300))))); await b.close();
  console.log(`Пройдено ${oks} из ${oks + fails}`); console.log(fails ? "ЕСТЬ ОШИБКИ" : "ЭКСПЕДИЦИЯ ПРОВЕРЕНА"); process.exit(fails ? 1 : 0); })();
