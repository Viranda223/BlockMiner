// Проверка кнопки «Добавить на экран телефона» в настройках (запуск: NODE_PATH=<путь к playwright> node tests/browser_home.js).
// Telegram подменяется заглушкой: смотрим, когда кнопка видна и что вызывается.
const { chromium } = require('playwright');
const path = require('path');
const FILE = 'file://' + path.resolve(__dirname, '..', 'index.html');
let bad = 0;
const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ' — ' + JSON.stringify(extra))); if (!ok) bad++; };

async function open(b, { version = '8.0', status = 'missed', api = true, init = 'x' }) {
  const c = await b.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 } });
  const p = await c.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.route('**/telegram-web-app.js', r => r.fulfill({ body: '' }));
  await p.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '' }));
  await p.route('**/api/**', r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"error":"x"}' }));
  await p.addInitScript(({ version, status, api, init }) => {
    window.__added = 0; window.__ev = {};
    const W = { initData: init, initDataUnsafe: { user: { id: 1, first_name: 'T', allows_write_to_pm: true } }, platform: 'android', ready() {}, expand() {},
      isVersionAtLeast(v) { return parseFloat(version) >= parseFloat(v); }, setHeaderColor() {}, setBackgroundColor() {}, setBottomBarColor() {},
      disableVerticalSwipes() {}, requestFullscreen() {}, lockOrientation() {}, HapticFeedback: {}, onEvent(n, f) { window.__ev[n] = f; } };
    if (api) { W.addToHomeScreen = () => { window.__added++; }; W.checkHomeScreenStatus = cb => cb(status); }
    window.Telegram = { WebApp: W };
  }, { version, status, api, init });
  await p.goto(FILE); await p.waitForTimeout(500);
  await p.click('#homePlay'); await p.click('#menuBtn'); await p.click('#mSet'); await p.waitForTimeout(200);
  const vis = id => p.evaluate(i => !document.getElementById(i).hidden && getComputedStyle(document.getElementById(i)).display !== 'none', id);
  return { c, p, errs, vis };
}

(async () => {
  const b = await chromium.launch();
  let t = await open(b, {});
  check('ярлыка нет: кнопка видна, заметки нет', (await t.vis('setHome')) && !(await t.vis('homeNote')));
  await t.p.click('#setHome');
  check('нажатие вызывает addToHomeScreen один раз', (await t.p.evaluate(() => window.__added)) === 1);
  await t.p.evaluate(() => window.__ev.homeScreenAdded && window.__ev.homeScreenAdded());
  check('после добавления кнопка прячется, появляется «уже на экране»', !(await t.vis('setHome')) && (await t.vis('homeNote')));
  check('без ошибок JS', t.errs.length === 0, t.errs);
  await t.c.close();

  t = await open(b, { status: 'added' });
  check('ярлык уже добавлен: кнопки нет, есть заметка', !(await t.vis('setHome')) && (await t.vis('homeNote')));
  await t.c.close();

  t = await open(b, { status: 'unsupported' });
  check('телефон не поддерживает: ничего не показываем', !(await t.vis('setHome')) && !(await t.vis('homeNote')));
  await t.c.close();

  t = await open(b, { version: '7.10' });
  check('старый Telegram (<8.0): кнопки нет', !(await t.vis('setHome')));
  await t.c.close();

  t = await open(b, { api: false });
  check('нет функции в Telegram: кнопки нет, ошибок нет', !(await t.vis('setHome')) && t.errs.length === 0, t.errs);
  await t.c.close();

  t = await open(b, { init: '' });
  check('вне Telegram: кнопки нет', !(await t.vis('setHome')));
  await t.c.close();

  await b.close();
  console.log(bad ? 'ПРОБЛЕМ: ' + bad : 'ВСЕ ПРОВЕРКИ КНОПКИ «НА ЭКРАН ТЕЛЕФОНА» ПРОЙДЕНЫ');
  process.exit(bad ? 1 : 0);
})();
