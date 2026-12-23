// Магазин (13.12.2026): виден только тем, кому сервер разрешил (shop:true в /api/me); «Купить ⭐» → окно оплаты Telegram → «Надето»,
// тема меняет поле и блоки, аватар — на главном экране и в рейтинге. Сервер подменён заглушкой (режим приложения).
// Запуск: NODE_PATH=<папка с playwright> node tests/browser_shop.js
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.join(__dirname, "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "bm-shop-"));
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8")
  .replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>', '<script>window.Capacitor={isNativePlatform:()=>true,Plugins:{}}</script>');
fs.writeFileSync(path.join(TMP, "app.html"), html);

const out = [];
const ok = (n, v, x) => out.push((v ? "ok   " : "FAIL ") + n + (v ? "" : " " + JSON.stringify(x)));
(async () => {
  const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const run = async (beta, locale, tgPay = true) => {
    const c = await b.newContext({ locale, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    const p = await c.newPage();
    const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
    // заглушка окна оплаты Telegram: «оплатил» → сервер-заглушка уже записал предмет
    if (tgPay) await p.addInitScript(() => { window.Telegram = { WebApp: { initData: "q=1", openInvoice: (link, cb) => { window.__inv = (window.__inv || 0) + 1; setTimeout(() => cb(window.__cancel ? "cancelled" : "paid"), 50); } } }; });
    await p.route("**/fonts.googleapis.com/**", (r) => r.fulfill({ body: "" }));
    const srv = { items: ["theme:classic", "fx:std", "avatar:miner"], equip: { theme: "classic", fx: "std", avatar: "miner" }, acts: [], coins: 120, day: 2, ready: true };
    const prices = { "theme:gold": 900, "theme:dia": 1500, "fx:gold": 500, "fx:fire": 600, "avatar:gnome": 250, "avatar:mole": 250, "avatar:robot": 400, "avatar:golem": 500, "avatar:fox": 300 };
    const cs = () => ({ coins: srv.coins, coinPrices: prices, daily: { ready: srv.ready, day: srv.day, rewards: [5, 10, 15, 20, 25, 30, 60] }, spin: { ready: !srv.spun }, tasks: { d: new Date().toISOString().slice(0, 10), list: [{ k: "games", n: 3, c: 10, v: 1, done: false }, { k: "lines", n: 40, c: 10, v: 40, done: true }, { k: "best", n: 500, c: 15, v: 120, done: srv.all }].map((x) => srv.all ? { ...x, done: true } : x) }, ach: { done: ["games10", "score1000", "score3000"], games: 12, best: 4000, vBest: 3500, bestCombo: 3, vLines: 20, streak: 1 } });
    await p.route("**/api/**", async (r) => {
      const u = r.request().url(), body = JSON.parse(r.request().postData() || "{}");
      const j = (o, s = 200) => r.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(o) });
      if (srv.slow && u.endsWith("/api/me")) await new Promise((res) => setTimeout(res, 3000));
      if (u.endsWith("/api/app/register")) return j({ token: "a1." + "cd".repeat(32), name: "ХитрыйКрот" });
      if (u.endsWith("/api/me")) return j(Object.assign({ name: "ХитрыйКрот", linked: false }, beta ? Object.assign({ shop: true, items: srv.items, equip: srv.equip }, cs()) : {}));
      if (u.endsWith("/api/coins") && body.action === "spin") { if (srv.spun) return j(Object.assign({ error: "already" }, cs()), 409); srv.spun = true; srv.coins += 25; return j(Object.assign({ ok: true, prize: { coins: 25 } }, cs())); }
      if (u.endsWith("/api/coins")) { if (!srv.ready) return j(Object.assign({ error: "already" }, cs()), 409); srv.ready = false; srv.coins += 10; return j(Object.assign({ ok: true, got: 10, chest: 0, day: 2, achGot: [] }, cs())); }
      if (u.endsWith("/api/shop")) {
        if (!beta) return j({ error: "closed" }, 403);
        srv.acts.push(body); const [k, id] = body.item.split(":");
        if (body.action === "buy") { srv.buys = (srv.buys || 0) + 1; if (!srv.cancel && !srv.items.includes(body.item)) srv.items.push(body.item); return j({ ok: true, link: "https://t.me/$inv" }); }
        if (body.action === "coins") { const pr = prices[body.item]; if (srv.coins < pr) return j(Object.assign({ error: "no coins" }, cs()), 402); srv.coins -= pr; srv.items.push(body.item); return j(Object.assign({ ok: true, items: srv.items, equip: srv.equip }, cs())); }
        if (body.action === "equip") { if (srv.eqDelay) await new Promise((res) => setTimeout(res, srv.eqDelay)); if (srv.eqFail) return j({ error: "bad" }, 500); srv.equip[k] = id; }
        return j({ ok: true, items: srv.items, equip: srv.equip });
      }
      if (u.endsWith("/api/stats")) return j({ mode: "all", period: "all", top: [{ name: "ХитрыйКрот", score: 345, me: true, av: srv.equip.avatar === "miner" ? undefined : srv.equip.avatar }, { name: "Карина", score: 300 }], me: { score: 345, place: 1 }, personal: { best: 345, games: 1, avg: 345, bestCombo: 2, hidden: false } });
      return j({ ok: true });
    });
    await p.goto("file://" + path.join(TMP, "app.html")); await p.waitForTimeout(900);
    return { p, c, srv, errs };
  };

  // 1) обычный игрок: магазина нет
  {
    const { p, c, errs } = await run(false, "ru-RU");
    ok("обычный игрок: кнопки «Магазин» на главном экране нет", !(await p.isVisible("#homeShop")));
    ok("обычный игрок: аватара на главном нет", !(await p.isVisible("#hme")));
    ok("обычный игрок: карточки заданий нет", !(await p.isVisible("#homeTasks")));
    ok("обычный игрок: ошибок JS нет", errs.length === 0, errs);
    await c.close();
  }
  // 2) владелец (пробная версия)
  const { p, c, srv, errs } = await run(true, "ru-RU");
  ok("владелец: кнопка «Магазин» есть", await p.isVisible("#homeShop"));
  srv.slow = true; await p.reload(); await p.waitForTimeout(500);
  ok("повторное открытие: монеты и «Задания» видны сразу, не ждут сервер", (await p.isVisible("#homeTasks")) && (await p.isVisible("#hcoin")) && (await p.textContent("#hcoin")).includes("120"));
  await p.waitForTimeout(3000); srv.slow = false;
  for (const [w, h] of [[360, 640], [390, 844]]) {
    await p.setViewportSize({ width: w, height: h }); await p.evaluate(() => showHome(true)); await p.waitForTimeout(150);
    const fit = await p.evaluate(() => { const H = document.getElementById("home"), r = H.getBoundingClientRect(), it = [...H.children].filter((e) => !e.hidden && e.offsetHeight && getComputedStyle(e).position !== "absolute");
      return getComputedStyle(H).overflowY === "hidden" && it[0].getBoundingClientRect().top >= r.top && it[it.length - 1].getBoundingClientRect().bottom <= r.bottom; });
    ok(`главный экран ${w}×${h} с «Продолжить» и заданиями: всё помещается, не прокручивается`, fit);
  }
  await p.setViewportSize({ width: 390, height: 844 }); await p.evaluate(() => showHome(false)); await p.waitForTimeout(150);
  ok("владелец: аватар и имя на главном экране", (await p.isVisible("#hme")) && (await p.textContent("#hme")).includes("ХитрыйКрот"));
  await p.screenshot({ path: path.join(TMP, "home.png") });
  await p.click("#homeShop"); await p.waitForTimeout(300);
  ok("магазин открылся: 16 тем, «Шахта» надета", (await p.$$eval("#shopGrid .shc", (x) => x.length)) === 16 && (await p.textContent("#shopGrid .shc.on")).includes("Шахта"));
  ok("цены в звёздах, кнопка «Купить ⭐ 150»", (await p.textContent("#shopGrid .shc:nth-child(2) button")) === "Купить ⭐ 150" && !(await p.textContent("#shopGrid")).includes("Забрать"));
  ok("цена не дублируется: в карточке только на кнопке", (await p.textContent("#shopGrid .shc:nth-child(2)")).split("150").length === 2);
  await p.screenshot({ path: path.join(TMP, "shop_themes.png") });
  srv.cancel = true; await p.evaluate(() => (window.__cancel = true));
  await p.click("#shopGrid .shc:nth-child(2) button"); await p.waitForTimeout(400);
  ok("отмена оплаты: предмета нет, подсказка «Оплата отменена»", !srv.items.includes("theme:gold") && (await p.textContent("#shopHint")).includes("отменена"));
  srv.cancel = false; await p.evaluate(() => (window.__cancel = false));
  await p.click("#shopGrid .shc:nth-child(2) button"); await p.waitForTimeout(1200);
  ok("покупка золота: окно оплаты открылось, куплено и сразу надето", (await p.evaluate(() => window.__inv)) === 2 && srv.items.includes("theme:gold") && srv.equip.theme === "gold" && (await p.textContent("#shopGrid .shc.on")).includes("Золото"), srv);
  ok("тема применилась к игре", await p.evaluate(() => document.body.classList.contains("th-gold")));
  await p.click('#shopTabs [data-t="avatar"]'); await p.waitForTimeout(200);
  ok("вкладка «Аватары»: 14 аватаров", (await p.$$eval("#shopGrid .shc", (x) => x.length)) === 14);
  await p.click("#shopGrid .shc:nth-child(2) button"); await p.waitForTimeout(1200);
  ok("аватар «Золотой гном» куплен и надет", srv.equip.avatar === "gnome");
  await p.screenshot({ path: path.join(TMP, "shop_avatars.png") });
  ok("вкладки «Эффекты» больше нет — эффект входит в тему", !(await p.$('#shopTabs [data-t="fx"]')));
  await p.click('#shopTabs [data-t="theme"]'); await p.waitForTimeout(200);
  ok("в карточке темы — её фон и эффект", /Неоновое сияние/.test(await p.textContent("#shopGrid")) && /Молния/.test(await p.textContent("#shopGrid")));
  ok("вкладки «Моё» нет — только «Темы» и «Аватары»", (await p.$$eval("#shopTabs .tab", (x) => x.map((t) => t.dataset.t).join(","))) === "theme,avatar");
  // выбор темы — сразу, даже если сервер отвечает 2 с (жалоба владельца 18.12)
  srv.eqDelay = 2000;
  await p.click("#shopGrid .shc:nth-child(1) button"); await p.waitForTimeout(120);
  ok("«Выбрать»: тема сменилась сразу, не дожидаясь сервера", !(await p.evaluate(() => document.body.classList.contains("th-gold"))) && (await p.textContent("#shopGrid .shc:nth-child(1) button")) === "✓ Выбрано");
  await p.waitForTimeout(2200);
  ok("«Выбрать»: сервер подтвердил", srv.equip.theme === "classic");
  srv.eqDelay = 300; srv.eqFail = true;
  await p.click("#shopGrid .shc:nth-child(2) button"); await p.waitForTimeout(80);
  const inst = await p.evaluate(() => document.body.classList.contains("th-gold"));
  await p.waitForTimeout(600);
  ok("«Выбрать» без связи: сначала сразу, потом откат и подсказка", inst && !(await p.evaluate(() => document.body.classList.contains("th-gold"))) && (await p.textContent("#shopHint")).includes("Нет связи"));
  srv.eqDelay = 0; srv.eqFail = false;
  await p.click("#shopGrid .shc:nth-child(2) button"); await p.waitForTimeout(300);
  ok("на кнопках «Выбрать», а не «Надеть»", (await p.textContent("#shopGrid")).includes("Выбрать") && !(await p.textContent("#shopGrid")).includes("Надет"));
  // монеты
  ok("монеты: на главном 🪙 120 и красная точка (награда ждёт)", (await p.textContent("#hcoin")).includes("120") && (await p.isVisible("#hcoin .dot")));
  ok("главный: картинка и «Пригласить» на месте, 6 плиток (Задания, Колесо фортуны + 4)", (await p.isVisible("#home .pmart")) && (await p.isVisible("#homeInvite")) && (await p.isVisible("#homeWheel")) && (await p.$$eval("#homeRow .tile:not([hidden])", (x) => x.length)) === 6);
  ok("главный: все 6 плиток одного размера", await p.evaluate(() => { const r = [...document.querySelectorAll("#homeRow .tile:not([hidden])")].map((e) => e.getBoundingClientRect()); return r.every((x) => Math.abs(x.width - r[0].width) < 1.5 && Math.abs(x.height - r[0].height) < 1.5); }));
  ok("главный: у «Колеса фортуны» красная точка и нет слова «бесплатно»", (await p.isVisible("#hwDot")) && !(await p.textContent("#homeWheel")).includes("бесплат"));
  ok("главный: плитка «Задания» с «+10 🪙 за вход» и красной точкой", (await p.isVisible("#homeTasks")) && (await p.textContent("#htSub")).includes("+10") && (await p.isVisible("#htDot")));
    await p.click('#shopTabs [data-t="avatar"]'); await p.waitForTimeout(150);
  const cn = await p.$("#shopGrid .shc:nth-child(3) button.cn");
  ok("монеты: у крота кнопка «🪙 250» без «ещё», неактивна (монет мало)", cn && (await cn.textContent()) === "🪙 250" && (await cn.isDisabled()));
  ok("цена в монетах не подписана отдельной строкой", !(await p.textContent("#shop")).includes("Цены в монетах"));
  await p.click("#scoin"); await p.waitForTimeout(300);
  ok("задания: окно открылось, 7 дней, кнопка «Забрать +10 🪙»", (await p.isVisible("#tasks")) && (await p.$$eval("#tdays div", (x) => x.length)) === 7 && (await p.textContent("#tdaily")) === "Забрать +10 🪙");
  const tt = (await p.textContent("#tach")).replace(/\s/g, " "), td = (await p.textContent("#tday")).replace(/\s/g, " ");
  ok("достижения: 4 строки, выполненных нет — сразу следующая ступень", (await p.$$eval("#tach .ach", (x) => x.length)) === 4 && /Набери 5 000 за партию/.test(tt) && /Сыграй 100 партий/.test(tt) && !/1 000 за|3 000 за|Сыграй 10 партий/.test(tt), tt);
  ok("достижения: прогресс цифрами", /12 \/ 100/.test(tt) && /3 500 \/ 5 000/.test(tt) && /3 \/ 5/.test(tt), tt);
  ok("задания дня: выполненное исчезло, у остальных прогресс", (await p.$$eval("#tday .ach", (x) => x.length)) === 2 && /1 \/ 3/.test(td) && /120 \/ 500/.test(td) && !/линий/.test(td), td);
  await p.screenshot({ path: path.join(TMP, "tasks.png") });
  await p.click("#taskClose"); await p.waitForTimeout(150); await p.click("#shopClose"); await p.waitForTimeout(150);
  await p.click("#homeTasks"); await p.waitForTimeout(250);
  ok("карточка на главном открывает задания", await p.isVisible("#tasks"));
  await p.click("#tdaily"); await p.waitForTimeout(400);
  ok("ежедневная награда: +10, баланс 130, кнопка неактивна, точка у «Заданий» пропала", (await p.textContent("#tbal")) === "130" && (await p.isDisabled("#tdaily")) && !(await p.isVisible("#htDot")) && (await p.isVisible("#hcoin .dot")));
  await p.click("#taskClose"); await p.waitForTimeout(200);
  await p.click("#homeWheel"); await p.waitForTimeout(300);
  ok("колесо: окно открылось, 10 секторов, кнопка «Крутить»", (await p.isVisible("#wheel")) && (await p.$$eval("#whRot path", (x) => x.length)) === 10 && (await p.textContent("#whSpin")) === "Крутить");
  ok("колесо: шансов на экране нет (решение владельца)", !(await p.textContent("#wheel")).includes("%"));
  await p.screenshot({ path: path.join(TMP, "wheel.png") });
  await p.click("#whSpin"); await p.waitForTimeout(800);
  ok("колесо: во время вращения окно не закрывается", (await p.evaluate(() => { document.getElementById("whClose").click(); return document.getElementById("wheel").classList.contains("show"); })));
  await p.waitForTimeout(4200);
  const ang = await p.evaluate(() => { const a = parseFloat(document.getElementById("whRot").style.transform.replace("rotate(", "")); return ((a % 360) + 360) % 360; }), sec = Math.round(((360 - ang) % 360) / 36) % 10;
  ok("колесо: остановилось на секторе «25», «+25 🪙», баланс 155, кнопка «завтра», точки нет", sec === 3 && (await p.textContent("#whRes")) === "+25 🪙" && (await p.textContent("#hcoin")).includes("155") && (await p.isDisabled("#whSpin")) && !(await p.isVisible("#hwDot")) && !(await p.isVisible("#hcoin .dot")), [sec, await p.textContent("#whRes")]);
  await p.screenshot({ path: path.join(TMP, "wheel_done.png") });
  await p.click("#whClose"); await p.waitForTimeout(200); await p.click("#homeTasks"); await p.waitForTimeout(200);
  await p.click("#taskClose"); await p.waitForTimeout(200); await p.click("#homeShop"); await p.waitForTimeout(200);
  srv.coins = 1000; await p.evaluate(() => loadMe()); await p.waitForTimeout(300); await p.evaluate(() => renderShop());
  await p.click("#shopGrid .shc:nth-child(3) button.cn"); await p.waitForTimeout(700);
  ok("покупка крота за 250 монет: куплен, надет, баланс 750", srv.items.includes("avatar:mole") && srv.equip.avatar === "mole" && (await p.textContent("#scoin")).includes("750"));
  await p.screenshot({ path: path.join(TMP, "shop_coins.png") });
  await p.click("#shopClose"); await p.waitForTimeout(200);
  await p.click("#homeRate"); await p.waitForTimeout(500);
  ok("рейтинг: аватары у строк", (await p.$$eval("#rlist .rrow .avb", (x) => x.length)) >= 2);
  await p.screenshot({ path: path.join(TMP, "rating.png") });
  await p.click("#statsClose"); await p.waitForTimeout(200);
  await p.click("#homePlay"); await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(TMP, "game_gold.png") });
  ok("игра: блоки в фигурах — золотые", await p.evaluate(() => [...document.querySelectorAll(".blk")].every((e) => ["#f5c542","#e8a93a","#ffd76a","#d4a02c","#f0b84a","#ffcf4d"].includes(e.style.getPropertyValue("--c")))));
  await p.reload(); await p.waitForTimeout(150);
  ok("после перезапуска тема сразу из памяти телефона", await p.evaluate(() => document.body.classList.contains("th-gold")));
  ok("владелец: ошибок JS нет", errs.length === 0, errs);
  await c.close();
  // 2б) приложение без Telegram: купить нельзя, кнопка объясняет где
  {
    const { p, c, errs } = await run(true, "ru-RU", false);
    await p.click("#homeShop"); await p.waitForTimeout(300);
    const bt = await p.$("#shopGrid .shc:nth-child(2) button");
    const all = await p.textContent("#shopGrid");
    ok("приложение (правила Google Play): нет звёзд и «Покупка — в Telegram», только кнопка монет", (await bt.textContent()).startsWith("🪙") && !all.includes("⭐") && !all.includes("Telegram") && !(await p.textContent("#promoT")).includes("Telegram"), [await bt.textContent(), await p.textContent("#promoT")]);
    ok("приложение: ошибок JS нет", errs.length === 0, errs);
    await c.close();
  }
  // 3) английский
  {
    const { p, c } = await run(true, "en-US");
    await p.click("#homeShop"); await p.waitForTimeout(300);
    for (const t of ["theme", "avatar"]) {
      await p.click(`#shopTabs [data-t="${t}"]`); await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(TMP, "en_shop_" + t + ".png") });
      const tx = await p.textContent("#shop");
      if (/[А-Яа-яЁё]/.test(tx)) { ok("английский: магазин без русских букв (" + t + ")", false, tx.match(/[А-Яа-яЁё][^ ]*/g)); break; }
    }
    ok("английский: магазин переведён", (await p.textContent("#shop")).includes("Shop"));
    await p.click("#scoin"); await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(TMP, "en_tasks.png") });
    const tt = await p.textContent("#tasks");
    ok("английский: задания без русских букв", !/[А-Яа-яЁё]/.test(tt), tt.match(/[А-Яа-яЁё][^ ]*/g));
    await c.close();
  }
  console.log(out.join("\n"));
  console.log("скриншоты:", TMP);
  console.log(out.some((x) => x.startsWith("FAIL")) ? "ЕСТЬ ОШИБКИ" : "ВСЕ ПРОВЕРКИ МАГАЗИНА ПРОЙДЕНЫ");
  await b.close();
  process.exit(out.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})();
