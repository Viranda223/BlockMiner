// Приложение на настоящем Android (виртуальный телефон в GitHub Actions, android-test.yml): игра обновляется сама,
// связь с Android (кнопка «Назад», отступы) жива, без интернета открывается скачанная версия.
const { _android } = require("playwright-core"), { execSync } = require("child_process");
const PKG = "com.blockminer.puzzle", apk = process.argv[2], sh = (c) => execSync(c, { encoding: "utf8" }), zz = (n) => new Promise((r) => setTimeout(r, n));
let bad = 0; const ok = (n, v, x) => { if (!v) bad++; console.log((v ? "ok   " : "FAIL ") + n + " " + (x === undefined ? "" : JSON.stringify(x))); };
(async () => {
  sh(`adb install -r ${apk}`);
  // подсказка Android «вы в полноэкранном режиме» на новом телефоне забирает все нажатия — на виртуальном отключаем заранее
  sh("adb shell settings put secure immersive_mode_confirmations confirmed"); let last = null;
  const focus = () => sh("adb shell dumpsys window").split("\n").filter((l) => /mCurrentFocus/.test(l)).map((l) => l.trim()).join(" | ");
  const run = async () => { if (last) await last.close().catch(() => {}); sh(`adb shell am force-stop ${PKG}`); await zz(1500); sh(`adb shell monkey -p ${PKG} -c android.intent.category.LAUNCHER 1`); await zz(14000);
    let p = null; for (let k = 0; !p; k++) { const [d] = await _android.devices(); last = d; try { p = await (await d.webView({ pkg: PKG }, { timeout: 20000 })).page(); } catch (e) { const f = focus(); console.log("подключение не вышло, ещё раз", f, "\nпочему закрывалось приложение:\n" + sh(`adb shell dumpsys activity exit-info ${PKG} | grep -E "reason=|timestamp|description" | head -12 || true`) + "\nвылеты:\n" + sh("adb logcat -b crash -d | tail -40 || true"));
      // вылет приложения — это ошибка; если Android просто не открыл его (рабочий стол) — запускаем ещё раз
      if (sh("adb logcat -b crash -d || true").includes(PKG)) { bad++; console.log("FAIL приложение вылетело"); } if (!f.includes(PKG)) { sh(`adb shell am start -W -n ${PKG}/.MainActivity`); await zz(10000); } await d.close().catch(() => {}); if (k >= 3) throw e; await zz(2000); } }
    const r = await p.evaluate(() => { const css = document.documentElement.style.cssText; return { src: window.__bmSrc, ok: window.__bmOk, url: location.href, native: !!(window.Capacitor && Capacitor.isNativePlatform()), plugins: Object.keys(Capacitor.Plugins || {}), css, home: document.querySelector("#homePlay")?.offsetHeight || 0, w: innerWidth, h: innerHeight, up: localStorage.bm_up, proba: localStorage.proba || "", ver: (() => { document.querySelector("#homeSet").click(); const v = document.querySelector("#setVer").textContent; document.querySelector("#setClose").click(); return v; })() }; });
    return { p, r }; };
  const shot = (n) => { try { console.log("SHOT " + n + " " + sh(`adb exec-out screencap -p > /tmp/${n}.png; python3 -c "import base64,io;from PIL import Image;i=Image.open('/tmp/${n}.png').convert('RGB');i.thumbnail((270,600));b=io.BytesIO();i.save(b,'JPEG',quality=60);print(base64.b64encode(b.getvalue()).decode())"`).trim()); } catch (e) { console.log("нет снимка", String(e).slice(0, 200)); } };
  let a = await run(); console.log(JSON.stringify(a.r)); shot("s1");
  ok("первый запуск с интернетом: игра открылась (" + (a.r.src === "net" ? "сразу свежая" : "встроенная, свежая докачана") + ")", a.r.home > 0 && a.r.ok === 1 && !!JSON.parse(a.r.up).h, [a.r.src, a.r.up]);
  ok("в версии видна дата игры", a.r.src !== "net" || /1\.0\.99 · \d\d\.\d\d$/.test(a.r.ver), a.r.ver);
  ok("связь с Android жива, плагины на месте", a.r.native && a.r.plugins.includes("App") && a.r.plugins.includes("Share") && a.r.plugins.includes("InAppReview"), a.r.plugins);
  ok("отступы экрана переданы игре", /--tg-safe-area-inset-top:\s*\d+px/.test(a.r.css), a.r.css);
  const back = async (p) => { sh("adb shell input keyevent 4"); await zz(1500); };
  await a.p.evaluate(() => { localStorage.proba = "777"; window.__bk = 0; Capacitor.Plugins.App.addListener("backButton", () => window.__bk++); document.querySelector("#homePlay").click(); }); await zz(1500);
  console.log("окно Android:", focus()); shot("s2");
  const see = () => a.p.evaluate(() => ({ home: document.querySelector("#home").classList.contains("show"), exit: document.querySelector("#exitAsk").classList.contains("show"), bk: window.__bk }));
  await back(); let v = await see(); shot("s4"); ok("кнопка «Назад» телефона: из игры на главный", v.home && !v.exit, [v, focus()]);
  await back(); v = await see(); shot("s5"); ok("ещё раз «Назад»: вопрос «Выйти из игры?»", v.exit, [v, focus()]);
  a = await run(); ok("второй запуск: свежая игра, данные на месте", a.r.src !== "bundle" && a.r.home > 0 && a.r.proba === "777", [a.r.src, a.r.up]);
  sh("adb shell cmd connectivity airplane-mode enable"); await zz(4000);
  a = await run(); shot("s3"); ok("без интернета: последняя скачанная версия", a.r.src === "stored" && a.r.home > 0 && a.r.proba === "777" && a.r.native, [a.r.src, a.r.ver]);
  ok("отступы экрана и без интернета", /--tg-safe-area-inset-top:\s*\d+px/.test(a.r.css), a.r.css);
  await a.p.evaluate(() => caches.delete("bm-game")); a = await run(); ok("без интернета и без скачанной: встроенная игра", a.r.src === "bundle" && a.r.home > 0, [a.r.src, a.r.ver]);
  console.log(bad ? "ЕСТЬ ОШИБКИ: " + bad : "ПРИЛОЖЕНИЕ НА ANDROID ПРОВЕРЕНО"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL", e); try { console.log(sh("adb logcat -d -t 80 *:E")); } catch (x) {} process.exit(1); });
