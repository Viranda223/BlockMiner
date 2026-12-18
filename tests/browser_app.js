// Проверка режима Android-приложения (Capacitor) в браузере: ник userN без регистрации, отправка партий
// с ключом приложения, смена ника в настройках, работа без сети. Сервер подменён заглушкой.
// Запуск: NODE_PATH=<папка с playwright> node tests/browser_app.js
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.join(__dirname, "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "bm-app-"));
let html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8")
  .replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>', '<script>window.__shared=[];window.__exit=0;window.__ext=[];window.__goExt=u=>window.__ext.push(u);window.Capacitor={isNativePlatform:()=>true,Plugins:{App:{addListener:(e,f)=>{if(e=="backButton")window.__back=f},exitApp:()=>{window.__exit++}},Share:{share:async(o)=>{window.__shared.push(o);return{}}}}}</script>')
  .replace("\n/* при открытии — продолжаем", "\nwindow.__T={endGame:()=>{st.moves=12;score=345;gameOver()}};\n/* при открытии — продолжаем");
fs.writeFileSync(path.join(TMP, "app.html"), html);

const out = [];
const ok = (n, v, x) => out.push((v ? "ok   " : "FAIL ") + n + (v ? "" : " " + JSON.stringify(x)));
(async () => {
  const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const c = await b.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 } });
  const p = await c.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
  await p.route("**/fonts.googleapis.com/**", (r) => r.fulfill({ body: "" }));
  // заглушка сервера
  let online = false, regs = 0, autos = 0, dels = 0, games = [], names = [], links = [];
  const srv = { token: "a1." + "ab".repeat(32), name: "user42" };
  await p.route("**/api/**", async (r) => {
    if (!online) return r.abort();
    const u = r.request().url(), body = JSON.parse(r.request().postData() || "{}");
    const j = (o, s = 200) => r.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(o) });
    if (u.endsWith("/api/app/register")) { regs++; return j({ token: srv.token, name: srv.name }); }
    if (u.endsWith("/api/game")) { games.push(body); return j({ ok: true }); }
    if (u.endsWith("/api/app/delete")) { dels++; return j({ ok: true }); }
    if (u.endsWith("/api/app/name") && body.auto) { autos++; srv.name = "ХитрыйКрот"; return j({ ok: true, name: srv.name }); }
    if (u.endsWith("/api/me")) return j({ name: srv.name, custom: false, linked: !!srv.linked });
    if (u.endsWith("/api/app/link")) { links.push(body); return body.check ? j(srv.linked ? { linked: true, name: srv.name } : { linked: false }) : j({ linked: false, url: "https://t.me/MineTheBlock_bot?start=link_" + "c".repeat(32) }); }
    if (u.endsWith("/api/app/name") || u.endsWith("/api/name")) { names.push(body); return body.name === "занятый" ? j({ error: "taken", msg: "Этот ник уже занят" }, 409) : j({ ok: true, name: body.name }); }
    if (u.endsWith("/api/stats")) return j({ mode: "all", period: "all", players: 1, threshold: 300, top: body.app ? [{ name: srv.name, score: 345, me: true }] : [], me: body.app ? { score: 345, place: 1 } : null, personal: body.app ? { best: 345, games: 1, avg: 345, bestCombo: 2, hidden: false } : null });
    return j({ ok: true });
  });

  // 1) первый запуск без интернета: игра работает, партия ждёт в очереди
  await p.goto("file://" + path.join(TMP, "app.html")); await p.waitForTimeout(400);
  ok("без сети: главный экран открылся", await p.isVisible("#homePlay"));
  ok("без сети: экрана разрешения Telegram нет", !(await p.isVisible("#pmgate")));
  await p.click("#homePlay");
  await p.evaluate(() => window.__T.endGame()); await p.waitForTimeout(8500);
  ok("без сети: партия сохранена в очереди", (await p.evaluate(() => JSON.parse(localStorage.getItem("bm_pending") || "[]").length)) === 1);
  ok("без сети: ник ещё не выдан", (await p.evaluate(() => localStorage.getItem("bm_app"))) === null);
  await p.click("#restart").catch(() => {});

  // 2) появилась сеть — перезапуск: тихо получаем ник, досылаем партию
  online = true;
  await p.reload(); await p.waitForTimeout(1500);
  const acc = await p.evaluate(() => JSON.parse(localStorage.getItem("bm_app") || "null"));
  ok("с сетью: ник выдан без экранов регистрации", acc && acc.token === srv.token && regs === 1, { acc, regs });
  ok("старый ник user42 сам заменён прозвищем", acc && acc.name === "ХитрыйКрот" && autos === 1, { acc, autos });
  ok("с сетью: партия из очереди дослана с ключом приложения", games.length === 1 && games[0].app === srv.token && games[0].score === 345 && !games[0].initData, games);
  ok("с сетью: очередь пуста", (await p.evaluate(() => JSON.parse(localStorage.getItem("bm_pending") || "[]").length)) === 0);
  await p.reload(); await p.waitForTimeout(800);
  ok("повторный запуск: ник не перерегистрируется", regs === 1, regs);

  // 3) новая партия уходит сразу
  await p.click("#homePlay"); await p.evaluate(() => window.__T.endGame()); await p.waitForTimeout(1200);
  ok("партия отправлена сразу с ключом", games.length === 2 && games[1].app === srv.token, games.length);
  await p.click("#restart").catch(() => {});

  // 4) рейтинг: виден ник и место
  await p.click("#menuBtn"); await p.click("#mRate"); await p.waitForTimeout(600);
  ok("рейтинг: строка с ником и меткой «вы»", (await p.textContent("#rlist")).includes("ХитрыйКрот") && (await p.textContent("#rlist")).includes("вы"));
  await p.click("#statsClose"); await p.waitForTimeout(200);
  if (await p.isVisible("#over")) await p.click("#restart");

  // 5) смена ника в настройках
  await p.click("#menuBtn"); await p.click("#mSet"); await p.waitForTimeout(400);
  ok("настройки: показан ник", (await p.isVisible("#nickRow")) && (await p.textContent("#nickName")) === "ХитрыйКрот");
  ok("настройки: переключатель «показывать меня» есть", await p.isVisible("#hideRow"));
  ok("настройки: надпись «доступен через Telegram» скрыта", !(await p.isVisible("#noRate")));
  await p.click("#nickEdit");
  await p.fill("#nickIn", "занятый"); await p.click("#nickSave"); await p.waitForTimeout(300);
  ok("ник: занятый — понятное сообщение", (await p.textContent("#nickHint")) === "Этот ник уже занят");
  await p.fill("#nickIn", "Шахтёр"); await p.press("#nickIn", "Enter"); await p.waitForTimeout(300);
  ok("ник: новый ник сохранён и показан", (await p.textContent("#nickName")) === "Шахтёр" && !(await p.isVisible("#nickForm")) && names.at(-1).app === srv.token);
  ok("ник: запомнился в телефоне", (await p.evaluate(() => JSON.parse(localStorage.getItem("bm_app")).name)) === "Шахтёр");
  // привязка к Telegram: ссылка на бота, ожидание подтверждения, имя из Telegram
  ok("привязка: кнопка «Привязать Telegram» видна", (await p.isVisible("#linkTg")) && (await p.textContent("#linkTxt")).includes("Привязать"));
  await p.evaluate(() => { window.__ext = []; window.__goExt = (u) => window.__ext.push(u); });
  await p.click("#linkTg"); await p.waitForTimeout(400);
  const ext = await p.evaluate(() => window.__ext);
  ok("привязка: открыта ссылка на бота с кодом", ext.length === 1 && /^https:\/\/t\.me\/MineTheBlock_bot\?start=link_[0-9a-f]{32}$/.test(ext[0]) && links[0].app === srv.token, ext);
  ok("привязка: подсказка «нажмите Запустить»", (await p.textContent("#linkHint")).includes("Запустить"));
  srv.linked = true; srv.name = "Карл";
  await p.waitForTimeout(3600);
  ok("привязка: подтверждение получено, ник = имя из Telegram", (await p.textContent("#linkTxt")).includes("привязан") && (await p.textContent("#nickName")) === "Карл" && (await p.isDisabled("#linkTg")));
  ok("привязка: запомнилась в телефоне", (await p.evaluate(() => JSON.parse(localStorage.getItem("bm_app")).linked)) === true);
  await p.screenshot({ path: path.join(TMP, "settings.png") });
  // 6) «Пригласить друга»: системное окно «Поделиться» с умной ссылкой play/, без ссылки на Telegram-бота
  await p.click("#setClose").catch(() => {}); await p.waitForTimeout(200);
  await p.click("#menuBtn"); await p.click("#mInvite"); await p.waitForTimeout(300);
  const sh = await p.evaluate(() => window.__shared);
  ok("пригласить: открыто окно «Поделиться» Android", sh.length === 1 && sh[0].dialogTitle === "Пригласить друга", sh);
  ok("пригласить: ссылка сразу в игру в Telegram", sh[0] && sh[0].text.includes("▶ Играть: https://t.me/MineTheBlock_bot?startapp=invite") && !sh[0].text.includes("github.io"), sh);
  // 6б) кнопка «Назад» Android и «Оценить игру» (18.12.2026)
  {
    const back = () => p.evaluate(() => window.__back && window.__back());
    await p.evaluate(() => { document.querySelectorAll(".modal.show").forEach((m) => m.classList.remove("show")); });
    ok("назад: обработчик кнопки подключён", await p.evaluate(() => typeof window.__back === "function"));
    await back(); await p.waitForTimeout(200);
    ok("назад: из игры — на главный экран", await p.isVisible("#home"));
    await p.click("#homeSet"); await p.waitForTimeout(200); await back(); await p.waitForTimeout(200);
    ok("назад: закрывает окно настроек, главный остаётся", !(await p.isVisible("#settings")) && (await p.isVisible("#home")));
    await back(); await p.waitForTimeout(200);
    ok("назад: на главном — вопрос «Выйти из игры?»", await p.isVisible("#exitAsk"));
    await back(); await p.waitForTimeout(200);
    ok("назад: повторное «Назад» закрывает вопрос, не выходит", !(await p.isVisible("#exitAsk")) && (await p.evaluate(() => window.__exit)) === 0);
    await back(); await p.click("#exitNo"); await p.waitForTimeout(150);
    ok("«Остаться» — вопрос закрыт, из игры не вышли", !(await p.isVisible("#exitAsk")) && (await p.evaluate(() => window.__exit)) === 0);
    await back(); await p.click("#exitYes"); await p.waitForTimeout(150);
    ok("«Выйти» — приложение закрывается", (await p.evaluate(() => window.__exit)) === 1);
    await p.click("#homeSet"); await p.waitForTimeout(200);
    ok("настройки: в приложении есть «Оценить игру»", await p.isVisible("#setRate"));
    await p.click("#setRate");
    ok("«Оценить игру» ведёт на страницу в Google Play", (await p.evaluate(() => window.__ext)).includes("https://play.google.com/store/apps/details?id=com.blockminer.puzzle"));
    await p.click("#setClose"); await p.click("#homePlay"); await p.waitForTimeout(200);
  }
  // 7) удаление аккаунта: двойное нажатие, данные стираются, игра заводит новый аккаунт
  await p.click("#menuBtn"); await p.click("#mSet"); await p.waitForTimeout(300);
  ok("настройки: кнопка удаления видна в приложении", await p.isVisible("#delAcc"));
  await p.click("#delAcc");
  ok("удаление: первое нажатие только просит подтвердить", dels === 0 && (await p.isVisible("#delHint")));
  ok("удаление: у привязанного предупреждает про Telegram", (await p.textContent("#delHint")).includes("в Telegram"));
  await p.click("#delAcc"); await p.waitForTimeout(1200);
  ok("удаление: запрос отправлен, данные на телефоне стёрты, создан новый аккаунт", dels === 1 && regs >= 2, { dels, regs });
  ok("ошибок JS нет", errs.length === 0, errs);
  console.log(out.join("\n"));
  console.log("скриншот настроек:", path.join(TMP, "settings.png"));
  console.log(out.some((x) => x.startsWith("FAIL")) ? "ЕСТЬ ОШИБКИ" : "ВСЕ ПРОВЕРКИ ПРИЛОЖЕНИЯ ПРОЙДЕНЫ");
  await b.close();
  process.exit(out.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})();
