// Два языка (12.12.2026): язык определяется сам (ru/uk/be/kk/ky → русский, остальные → английский),
// переключатель в Настройках, приглашение на языке игрока со ссылкой https://.
// Запуск: NODE_PATH=<папка с playwright> node tests/browser_lang.js
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.join(__dirname, "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "bm-lang-"));
const src = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const TGS = '<script src="https://telegram.org/js/telegram-web-app.js"></script>';
fs.writeFileSync(path.join(TMP, "web.html"), src.replace(TGS, ""));
fs.writeFileSync(path.join(TMP, "app.html"), src.replace(TGS, '<script>window.__shared=[];window.Capacitor={isNativePlatform:()=>true,Plugins:{Share:{share:async(o)=>{window.__shared.push(o);return{}}}}}</script>'));
const out = [];
const ok = (n, v, x) => out.push((v ? "ok   " : "FAIL ") + n + (v ? "" : " " + JSON.stringify(x)));
const cyr = (p) => p.evaluate(() => {
  ["home", "over", "pause", "stats", "settings", "how"].forEach((id) => { const e = document.getElementById(id); if (e) e.classList.add("show"); });
  const o = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const n = w.currentNode, t = n.parentNode.nodeName; if (t === "SCRIPT" || t === "STYLE" || n.nodeValue.trim() === "Русский") continue; if (/[А-Яа-яЁё]/.test(n.nodeValue)) o.push(n.nodeValue.trim()); }
  document.querySelectorAll("[aria-label],[placeholder]").forEach((e) => ["aria-label", "placeholder"].forEach((a) => { const v = e.getAttribute(a); if (v && /[А-Яа-яЁё]/.test(v)) o.push(v); }));
  return o;
});
(async () => {
  const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const errs = [];
  const open = async (locale, file) => {
    const c = await b.newContext({ locale, viewport: { width: 390, height: 844 } });
    const p = await c.newPage(); p.on("pageerror", (e) => errs.push(String(e)));
    await p.route("**/fonts.googleapis.com/**", (r) => r.fulfill({ body: "" }));
    await p.route("**/api/**", (r) => r.abort());
    await p.goto("file://" + path.join(TMP, file)); await p.waitForTimeout(400);
    return { c, p };
  };
  // 1) английский телефон → английский, ни одной русской надписи
  let { c, p } = await open("en-US", "web.html");
  ok("en-US: язык английский", (await p.evaluate(() => document.documentElement.lang)) === "en");
  ok("en-US: на экранах нет русского текста", (await cyr(p)).length === 0, await cyr(p));
  ok("en-US: главный экран «▶ Play»", (await p.textContent("#homePlay")) === "▶ Play");
  await c.close();
  // 2) немецкий → тоже английский; украинский, казахский, русский → русский
  for (const [loc, want] of [["de-DE", "en"], ["uk-UA", "ru"], ["kk-KZ", "ru"], ["ru-RU", "ru"]]) {
    ({ c, p } = await open(loc, "web.html"));
    ok(loc + ": язык " + want, (await p.evaluate(() => document.documentElement.lang)) === want);
    await c.close();
  }
  // 3) переключатель в Настройках: English → Русский, выбор запоминается
  ({ c, p } = await open("en-US", "web.html"));
  await p.click("#homeSet"); await p.waitForTimeout(200);
  ok("настройки: выбран English", (await p.getAttribute("#langSeg button.on", "data-l")) === "en" && (await p.textContent("#sett")) === "Settings");
  await Promise.all([p.waitForEvent("load"), p.click("#langSeg button[data-l=ru]")]); await p.waitForTimeout(400);
  ok("переключение: после выбора — русский", (await p.evaluate(() => document.documentElement.lang)) === "ru" && (await p.textContent("#homePlay")) === "▶ Играть");
  ok("переключение: запомнено", (await p.evaluate(() => localStorage.getItem("bm_lang"))) === "ru");
  await p.reload(); await p.waitForTimeout(300);
  ok("переключение: после перезапуска остаётся русский", (await p.textContent("#homePlay")) === "▶ Играть");
  await c.close();
  // 4) приложение на английском: приглашение на английском, ссылка с https://
  ({ c, p } = await open("en-US", "app.html"));
  await p.click("#homeInvite"); await p.waitForTimeout(300);
  let sh = await p.evaluate(() => window.__shared);
  ok("приложение en: приглашение на английском со ссылкой https", sh.length === 1 && sh[0].text.includes("▶ Play: https://t.me/MineTheBlock_bot?startapp=invite") && !/[А-Яа-яЁё]/.test(sh[0].text) && sh[0].dialogTitle === "Invite a friend", sh);
  await c.close();
  // 5) приложение на русском: русский текст, тоже https://
  ({ c, p } = await open("ru-RU", "app.html"));
  await p.click("#homeInvite"); await p.waitForTimeout(300);
  sh = await p.evaluate(() => window.__shared);
  ok("приложение ru: приглашение на русском со ссылкой https", sh.length === 1 && sh[0].text.includes("▶ Играть: https://t.me/MineTheBlock_bot?startapp=invite") && sh[0].dialogTitle === "Пригласить друга", sh);
  await c.close();
  ok("ошибок JS нет", errs.length === 0, errs);
  console.log(out.join("\n"));
  console.log(out.some((x) => x.startsWith("FAIL")) ? "ЕСТЬ ОШИБКИ" : "ВСЕ ПРОВЕРКИ ЯЗЫКОВ ПРОЙДЕНЫ");
  await b.close();
  process.exit(out.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})();
