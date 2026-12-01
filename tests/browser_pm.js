// Проверка окна «Разрешить боту писать» при входе в игру (запуск: NODE_PATH=<путь к playwright> node tests/browser_pm.js).
// Telegram подменяется заглушкой: смотрим, когда игра вызывает requestWriteAccess и что отправляет серверу.
const { chromium } = require('playwright');
const path = require('path');
const FILE = 'file://' + path.resolve(__dirname, '..', 'index.html');
let bad = 0;
const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ' — ' + JSON.stringify(extra))); if (!ok) bad++; };

async function run(b, { allows, version = '8.0', answer = true, storage = null, reopen = false }) {
  const c = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await c.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(String(e)));
  await p.route('**/telegram-web-app.js', r => r.fulfill({ body: '' }));
  await p.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '' }));
  let welcome = 0;
  await p.route('**/api/welcome', r => { welcome++; r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"ok":true}' }); });
  await p.route('**/api/stats', r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"error":"x"}' }));
  await p.addInitScript(({ allows, version, answer, storage }) => {
    window.__asked = 0;
    if (storage) { try { localStorage.setItem('bm_pmask', storage); } catch (e) {} }
    const user = { id: 1, first_name: 'T' };
    if (allows) user.allows_write_to_pm = true;
    window.Telegram = { WebApp: { initData: 'x', initDataUnsafe: { user }, platform: 'android', ready() {}, expand() {}, isVersionAtLeast(v) { return parseFloat(version) >= parseFloat(v); },
      setHeaderColor() {}, setBackgroundColor() {}, setBottomBarColor() {}, disableVerticalSwipes() {}, requestFullscreen() {}, lockOrientation() {}, HapticFeedback: {},
      requestWriteAccess(cb) { window.__asked++; cb(answer); } } };
  }, { allows, version, answer, storage });
  await p.goto(FILE);
  await p.waitForTimeout(2200);
  const out = { asked: await p.evaluate(() => window.__asked), welcome, saved: await p.evaluate(() => localStorage.getItem('bm_pmask')), errs };
  await c.close();
  return out;
}

(async () => {
  const b = await chromium.launch();
  let r = await run(b, { allows: false, answer: true });
  check('нет разрешения: окно показано один раз, при согласии вызван /api/welcome', r.asked === 1 && r.welcome === 1 && JSON.parse(r.saved).n === 9 && !r.errs.length, r);
  r = await run(b, { allows: true });
  check('разрешение уже есть (чат с ботом): окно НЕ показывается', r.asked === 0 && r.welcome === 0, r);
  r = await run(b, { allows: false, answer: false });
  check('отказ: /api/welcome не вызывается, отказ запомнен', r.asked === 1 && r.welcome === 0 && JSON.parse(r.saved).n === 1, r);
  r = await run(b, { allows: false, answer: false, storage: JSON.stringify({ n: 1, t: Date.now() - 3600e3 }) });
  check('после отказа час назад — не спрашиваем снова', r.asked === 0, r);
  r = await run(b, { allows: false, answer: false, storage: JSON.stringify({ n: 1, t: Date.now() - 4 * 86400e3 }) });
  check('после отказа 4 дня назад — спрашиваем снова', r.asked === 1 && JSON.parse(r.saved).n === 2, r);
  r = await run(b, { allows: false, answer: false, storage: JSON.stringify({ n: 3, t: Date.now() - 30 * 86400e3 }) });
  check('после трёх отказов — больше не спрашиваем', r.asked === 0, r);
  r = await run(b, { allows: false, answer: true, storage: JSON.stringify({ n: 9, t: Date.now() - 30 * 86400e3 }) });
  check('уже согласился раньше — не спрашиваем', r.asked === 0, r);
  r = await run(b, { allows: false, version: '6.0' });
  check('старый Telegram (нет requestWriteAccess) — тихо пропускаем, без ошибок', r.asked === 0 && !r.errs.length, r);
  await b.close();
  console.log(bad ? 'НЕ ПРОЙДЕНО: ' + bad : 'ВСЕ ПРОВЕРКИ ОКНА РАЗРЕШЕНИЯ ПРОЙДЕНЫ');
  process.exit(bad ? 1 : 0);
})();
