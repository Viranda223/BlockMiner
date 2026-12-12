// Проверка экрана «Разреши боту писать тебе» при первом запуске (запуск: NODE_PATH=<путь к playwright> node tests/browser_pm.js).
// Telegram подменяется заглушкой: смотрим, когда виден экран, что вызывается и что отправляется серверу.
const { chromium } = require('playwright');
const path = require('path');
const FILE = 'file://' + path.resolve(__dirname, '..', 'index.html');
let bad = 0;
const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ' — ' + JSON.stringify(extra))); if (!ok) bad++; };

async function open(b, { allows = false, version = '8.0', answer = true, storage = null }) {
  const c = await b.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 } });
  const p = await c.newPage();
  const st = { errs: [], welcome: 0 };
  p.on('pageerror', e => st.errs.push(String(e)));
  await p.route('**/telegram-web-app.js', r => r.fulfill({ body: '' }));
  await p.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '' }));
  await p.route('**/api/welcome', r => { st.welcome++; r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"ok":true}' }); });
  await p.route('**/api/stats', r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"error":"x"}' }));
  await p.addInitScript(({ allows, version, answer, storage }) => {
    window.__asked = 0; window.__answer = answer;
    if (storage) { try { localStorage.setItem('bm_pmask', storage); } catch (e) {} }
    const user = { id: 1, first_name: 'T' };
    if (allows) user.allows_write_to_pm = true;
    window.Telegram = { WebApp: { initData: 'x', initDataUnsafe: { user }, platform: 'android', ready() {}, expand() {}, isVersionAtLeast(v) { return parseFloat(version) >= parseFloat(v); },
      setHeaderColor() {}, setBackgroundColor() {}, setBottomBarColor() {}, disableVerticalSwipes() {}, requestFullscreen() {}, lockOrientation() {}, HapticFeedback: {},
      requestWriteAccess(cb) { window.__asked++; cb(window.__answer); } } };
  }, { allows, version, answer, storage });
  await p.goto(FILE);
  await p.waitForTimeout(800);
  const visible = () => p.evaluate(() => document.getElementById('pmgate').classList.contains('show'));
  const asked = () => p.evaluate(() => window.__asked);
  const saved = () => p.evaluate(() => localStorage.getItem('bm_pmask'));
  return { c, p, st, visible, asked, saved };
}

(async () => {
  const b = await chromium.launch();
  let t = await open(b, {});
  check('нет разрешения, первый запуск: экран показан сразу, системное окно ещё не вызвано', (await t.visible()) && (await t.asked()) === 0 && !t.st.errs.length, t.st);
  check('экран перекрывает игру (таймер и пауза считают его окном)', await t.p.evaluate(() => { const r = document.getElementById('pmgate').getBoundingClientRect(); return r.width >= 389 && r.height >= 843 && !!document.querySelector('.modal.show'); }));
  await t.p.click('#pmAllow');
  await t.p.waitForTimeout(300);
  check('«Разрешить» → вызвано системное окно, экран закрыт, /api/welcome отправлен, запомнено', !(await t.visible()) && (await t.asked()) === 1 && t.st.welcome === 1 && (await t.saved()) === 'ok', { v: await t.visible(), a: await t.asked(), w: t.st.welcome });
  await t.c.close();

  t = await open(b, { answer: false });
  await t.p.click('#pmAllow');
  await t.p.waitForTimeout(300);
  check('отказ в системном окне: экран остаётся, подсказка показана, /api/welcome не вызван', (await t.visible()) && t.st.welcome === 0 && (await t.p.textContent('#pmHint')).length > 5, { v: await t.visible(), w: t.st.welcome });
  await t.p.click('#pmSkip');
  check('крестик: экран закрыт, запомнено, welcome не вызван, системное окно вызвано только один раз', !(await t.visible()) && (await t.saved()) === 'skip' && t.st.welcome === 0 && (await t.asked()) === 1);
  await t.c.close();

  t = await open(b, {});
  await t.p.click('#pmSkip');
  check('крестик сразу: системное окно не вызывалось', !(await t.visible()) && (await t.asked()) === 0 && (await t.saved()) === 'skip');
  await t.c.close();

  t = await open(b, { storage: 'skip' });
  check('после крестика при следующем запуске экран не показывается', !(await t.visible()));
  await t.c.close();

  t = await open(b, { storage: 'ok' });
  check('уже разрешал раньше — экран не показывается', !(await t.visible()));
  await t.c.close();

  t = await open(b, { allows: true });
  check('чат с ботом уже есть (allows_write_to_pm) — экран НЕ показывается', !(await t.visible()) && (await t.asked()) === 0);
  await t.c.close();

  t = await open(b, { version: '6.0' });
  check('старый Telegram — тихо пропускаем, без ошибок', !(await t.visible()) && !t.st.errs.length, t.st);
  await t.c.close();

  // на узком экране всё помещается: кнопка и крестик видны
  const c = await b.newContext({ locale: 'ru-RU', viewport: { width: 360, height: 640 } });
  const p = await c.newPage();
  await p.route('**/telegram-web-app.js', r => r.fulfill({ body: '' }));
  await p.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '' }));
  await p.addInitScript(() => { window.Telegram = { WebApp: { initData: 'x', initDataUnsafe: { user: { id: 1 } }, platform: 'android', ready() {}, expand() {}, isVersionAtLeast() { return true; }, setHeaderColor() {}, setBackgroundColor() {}, setBottomBarColor() {}, disableVerticalSwipes() {}, requestFullscreen() {}, lockOrientation() {}, HapticFeedback: {}, requestWriteAccess() {} } }; });
  await p.goto(FILE); await p.waitForTimeout(600);
  const fit = await p.evaluate(() => ['pmAllow', 'pmSkip'].every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; }));
  check('на экране 360×640 кнопка «Разрешить» и крестик помещаются', fit);
  await c.close();

  await b.close();
  console.log(bad ? 'НЕ ПРОЙДЕНО: ' + bad : 'ВСЕ ПРОВЕРКИ ЭКРАНА РАЗРЕШЕНИЯ ПРОЙДЕНЫ');
  process.exit(bad ? 1 : 0);
})();
