// Проверка фоновой музыки и переключателей звука (запуск: NODE_PATH=<путь к playwright> node tests/browser_music.js).
const { chromium } = require('playwright');
const fs = require('fs');
const D = require('os').tmpdir() + '/';
// тестовая сборка: подключаем «микрофон» к общему выходу, чтобы мерить громкость
let s = fs.readFileSync(require('path').resolve(__dirname, '..', 'index.html'), 'utf8')
  .replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>', '')
  .replace('\n/* при открытии — продолжаем', '\nwindow.__M={mus:()=>mus,on:()=>musicOn,muted:()=>muted,peak:()=>{if(!ac)return 0;if(!window.__an){window.__an=ac.createAnalyser();mus.bus&&mus.bus.connect(window.__an)}const d=new Float32Array(window.__an.fftSize);window.__an.getFloatTimeDomainData(d);let m=0;for(const x of d)m=Math.max(m,Math.abs(x));return m}};\n/* при открытии — продолжаем');
fs.writeFileSync(D + 'gm.html', s);
const check = [];
const ok = (n, v, x) => { check.push((v ? 'ok   ' : 'FAIL ') + n + (v ? '' : ' ' + JSON.stringify(x))); };
(async () => {
  const b = await chromium.launch();
  const c = await b.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 } });
  const p = await c.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '' }));
  await p.route('**/api/**', r => r.abort());
  await p.goto('file://' + D + 'gm.html'); await p.waitForTimeout(400);
  ok('до касания музыка не играет', !(await p.evaluate(() => window.__M.mus().on)));
  await p.click('#homePlay'); await p.waitForTimeout(3500);
  ok('после касания музыка играет', await p.evaluate(() => window.__M.mus().on));
  await p.evaluate(() => window.__M.peak()); await p.waitForTimeout(600); const pk = await p.evaluate(() => window.__M.peak()); ok('звук реально идёт', pk > 0.005, pk);
  // 🔊 в шапке — выключить всё
  await p.click('#snd'); await p.waitForTimeout(300);
  ok('🔊 выключает и музыку, и звуки', !(await p.evaluate(() => window.__M.mus().on)) && await p.evaluate(() => window.__M.muted()) && !(await p.evaluate(() => window.__M.on())));
  ok('значок 🔇', (await p.textContent('#snd')) === '🔇');
  await p.click('#snd'); await p.waitForTimeout(300);
  ok('🔊 включает всё обратно', await p.evaluate(() => window.__M.mus().on) && !(await p.evaluate(() => window.__M.muted())));
  // настройки: выключаем только музыку
  await p.click('#menuBtn'); await p.click('#mSet'); await p.waitForTimeout(200);
  ok('в настройках оба переключателя включены', await p.isChecked('#setMus') && await p.isChecked('#setSnd'));
  await p.evaluate(() => document.getElementById('setMus').click()); await p.waitForTimeout(200);
  ok('выключена только музыка, звуки остались', !(await p.evaluate(() => window.__M.mus().on)) && !(await p.evaluate(() => window.__M.muted())));
  ok('значок в шапке 🔊 (звуки ещё есть)', (await p.textContent('#snd')) === '🔊');
  await p.evaluate(() => document.getElementById('setSnd').click()); await p.waitForTimeout(100);
  ok('выключили и звуки — в шапке 🔇', (await p.textContent('#snd')) === '🔇');
  await p.evaluate(() => document.getElementById('setMus').click()); await p.waitForTimeout(200);
  ok('включили музыку отдельно, звуки остались выключены', await p.evaluate(() => window.__M.mus().on) && await p.evaluate(() => window.__M.muted()));
  await p.click('#setClose');
  // перезагрузка — выбор запомнился
  await p.reload(); await p.waitForTimeout(400);
  ok('после перезапуска: музыка вкл, звуки выкл', await p.evaluate(() => window.__M.on()) && await p.evaluate(() => window.__M.muted()));
  // сворачивание
  await p.click('#homePlay'); await p.waitForTimeout(300);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForTimeout(200);
  ok('свернули игру — музыка замолкла', !(await p.evaluate(() => window.__M.mus().on)));
  ok('ошибок JS нет', errs.length === 0, errs);
  console.log(check.join('\n'));
  const bad = check.some(x => x.startsWith('FAIL'));
  console.log(bad ? 'ЕСТЬ ПРОБЛЕМЫ' : 'ВСЕ ПРОВЕРКИ МУЗЫКИ ПРОЙДЕНЫ');
  await b.close();
  process.exit(bad ? 1 : 0);
})();
