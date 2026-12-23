// Приложение на настоящем Android (виртуальный телефон в GitHub Actions, android-test.yml): игра обновляется сама,
// связь с Android (кнопка «Назад», отступы) жива, без интернета открывается скачанная версия.
const { _android } = require("playwright-core"), { execSync } = require("child_process");
const PKG = "com.blockminer.puzzle", apk = process.argv[2], sh = (c) => execSync(c, { encoding: "utf8" }), zz = (n) => new Promise((r) => setTimeout(r, n));
let bad = 0; const ok = (n, v, x) => { if (!v) bad++; console.log((v ? "ok   " : "FAIL ") + n + " " + (x === undefined ? "" : JSON.stringify(x))); };
(async () => {
  sh(`adb install -r ${apk}`);
  const run = async () => { sh(`adb shell am force-stop ${PKG}`); await zz(1500); sh(`adb shell monkey -p ${PKG} -c android.intent.category.LAUNCHER 1`); await zz(14000);
    const [d] = await _android.devices(); const p = await (await d.webView({ pkg: PKG }, { timeout: 60000 })).page();
    const r = await p.evaluate(() => { const css = document.documentElement.style.cssText; return { src: window.__bmSrc, ok: window.__bmOk, url: location.href, native: !!(window.Capacitor && Capacitor.isNativePlatform()), plugins: Object.keys(Capacitor.Plugins || {}), css, home: document.querySelector("#homePlay")?.offsetHeight || 0, w: innerWidth, h: innerHeight, up: localStorage.bm_up, proba: localStorage.proba || "", ver: (() => { try { return APP_VER; } catch (e) { return String(e); } })() }; });
    return { d, p, r }; };
  const shot = (n) => { try { execSync(`adb exec-out screencap -p > /tmp/${n}.png`); console.log("SHOT " + n + " " + execSync(`python3 -c "import sys;from PIL import Image" 2>/dev/null; convert /tmp/${n}.png -resize 270x -quality 55 jpg:- | base64 -w0`, { encoding: "utf8" })); } catch (e) { console.log("нет снимка", String(e).slice(0, 100)); } };
  let a = await run(); console.log(JSON.stringify(a.r)); shot("s1");
  ok("с интернетом: игра с сайта", (a.r.src === "net" || a.r.src === "stored") && a.r.home > 0 && a.r.ok === 1, a.r.src);
  ok("в версии видна дата игры", a.r.src !== "net" || /^1\.0\.99 · \d\d\.\d\d$/.test(a.r.ver), a.r.ver);
  ok("связь с Android жива, плагины на месте", a.r.native && a.r.plugins.includes("App") && a.r.plugins.includes("Share") && a.r.plugins.includes("InAppReview"), a.r.plugins);
  ok("отступы экрана переданы игре", /--tg-safe-area-inset-top:\s*\d+px/.test(a.r.css), a.r.css);
  await a.p.evaluate(() => { localStorage.proba = "777"; document.querySelector("#homePlay").click(); }); await zz(1500); shot("s2");
  sh("adb shell input keyevent 4"); await zz(1500);
  ok("кнопка «Назад» телефона: из игры на главный", await a.p.evaluate(() => document.querySelector("#home").classList.contains("show")));
  sh("adb shell input keyevent 4"); await zz(1000); ok("ещё раз «Назад»: вопрос «Выйти из игры?»", await a.p.evaluate(() => document.querySelector("#exitAsk").classList.contains("show")));
  a = await run(); ok("второй запуск: игра открылась, данные на месте", a.r.home > 0 && a.r.proba === "777", [a.r.src, a.r.up]);
  sh("adb shell cmd connectivity airplane-mode enable"); await zz(4000);
  a = await run(); shot("s3"); ok("без интернета: последняя скачанная версия", a.r.src === "stored" && a.r.home > 0 && a.r.proba === "777" && a.r.native, [a.r.src, a.r.ver]);
  ok("отступы экрана и без интернета", /--tg-safe-area-inset-top:\s*\d+px/.test(a.r.css), a.r.css);
  await a.p.evaluate(() => caches.delete("bm-game")); a = await run(); ok("без интернета и без скачанной: встроенная игра", a.r.src === "bundle" && a.r.home > 0, [a.r.src, a.r.ver]);
  console.log(bad ? "ЕСТЬ ОШИБКИ: " + bad : "ПРИЛОЖЕНИЕ НА ANDROID ПРОВЕРЕНО"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL", e); try { console.log(sh("adb logcat -d -t 80 *:E")); } catch (x) {} process.exit(1); });
