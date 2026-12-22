// ЭКСПЕДИЦИЯ: боты играют уровни прямо по коду index.html (DOM — заглушки).
// Проверка: node tests/levels_bots.js [партий] [уровни, напр. 1-20]  — проходимость каждого уровня, счёт руды, возврат бесконечной партии.
// Подбор ходов: TUNE=1 node tests/levels_bots.js 400 1-5 — печатает [ходы, 2★, 3★] под нужную долю побед.
const fs = require("fs"), path = require("path");
const GAMES = parseInt(process.argv[2] || "100", 10), [A, B] = (process.argv[3] || "1-20").split("-").map(Number), TUNE = !!process.env.TUNE;
// ---------- заглушки браузера ----------
const mk = () => ({
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  style: { setProperty() {}, removeProperty() {} },
  dataset: {}, appendChild() {}, append() {}, remove() {}, removeAttribute() {}, addEventListener() {},
  getBoundingClientRect: () => ({ width: 40, height: 40, top: 0, left: 0 }), children: [mk0(), mk0(), mk0()], focus() {},
  set textContent(v) {}, set innerHTML(v) {}, set className(v) {}, set onclick(f) {}, set onchange(f) {}, set hidden(v) {}, set checked(v) {}, set disabled(v) {},
});
function mk0() { return { classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, style: { setProperty() {}, removeProperty() {} }, appendChild() {}, set innerHTML(v) {}, addEventListener() {} }; }
const els = {};
const store = {};
global.document = { body: { classList: Object.assign([], { add() {}, remove() {}, toggle() {}, contains: () => false }), appendChild() {}, append() {} }, getElementById: (id) => els[id] || (els[id] = mk()), createElement: () => mk(), addEventListener() {}, visibilityState: "visible", querySelectorAll: () => [], querySelector: () => null };
global.window = { addEventListener() {}, AudioContext: null };
global.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
global.navigator = {};
global.getComputedStyle = () => ({ paddingLeft: "5px", paddingTop: "5px", paddingRight: "5px" });
global.Blob = class {};
let sent = [];
global.fetch = (url, opt) => { sent.push(JSON.parse(opt.body)); return Promise.resolve({ json: () => Promise.resolve({}) }); };
const timers = [];
global.setTimeout = (f) => timers.push(f);
global.setInterval = () => 0;
const flush = () => { while (timers.length) timers.shift()(); };

// ---------- код игры ----------
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const src = html.match(/<script>\n\{([\s\S]*)\}\n<\/script>/)[1];
const T = {};
(() => { eval(src + `
T.get = () => ({ grid, tray, score, combo, st, LV, best }); T.place = place; T.fits = fits; T.start = start; T.lines = lines; T.noMoves = noMoves;
T.lvStart = lvStart; T.lvExit = lvExit; T.LEVELS = LEVELS; T.unlimit = () => { LV.left = 9999; };
`); })();
function options() { const { tray } = T.get(); const o = []; tray.forEach((p, i) => { if (!p) return; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (T.fits(p.shape, r, c)) o.push([i, r, c]); }); return o; }
// оценка хода человеком: собрать цель, приблизить линии с рудой, не наделать дырок
function value([i, r, c]) {
  const { grid, tray, LV } = T.get(), g = grid.map((v) => (v ? 1 : 0)); tray[i].shape.forEach((row, y) => row.forEach((v, x) => { if (v) g[(r + y) * 8 + c + x] = 1; }));
  const L = T.lines(g), del = new Set(); L.rows.forEach((q) => { for (let x = 0; x < 8; x++) del.add(q * 8 + x); }); L.cols.forEach((q) => { for (let y = 0; y < 8; y++) del.add(y * 8 + q); });
  let v = (L.rows.length + L.cols.length) * 25; del.forEach((k) => { if (LV.ore[k]) v += 35; g[k] = 0; });
  if (LV.t === "o") for (let q = 0; q < 8; q++) { let a = 0, b = 0, oa = 0, ob = 0; for (let z = 0; z < 8; z++) { a += g[q * 8 + z]; b += g[z * 8 + q]; if (LV.ore[q * 8 + z] && !del.has(q * 8 + z)) oa++; if (LV.ore[z * 8 + q] && !del.has(z * 8 + q)) ob++; } v += oa * a * a * 0.12 + ob * b * b * 0.12; }
  let rough = 0, holes = 0; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const u = g[y * 8 + x]; if (x < 7 && u !== g[y * 8 + x + 1]) rough++; if (y < 7 && u !== g[(y + 1) * 8 + x]) rough++;
    if (!u && (x === 0 || g[y * 8 + x - 1]) && (x === 7 || g[y * 8 + x + 1]) && (y === 0 || g[(y - 1) * 8 + x]) && (y === 7 || g[(y + 1) * 8 + x])) holes++; }
  return v - rough - holes * 6 + Math.random() * 0.5;
}
// «игрок»: в основном думает, но каждый четвёртый ход — наугад среди неплохих (люди ошибаются)
function player(o) { const s = o.map((m) => [value(m), m]).sort((a, b) => b[0] - a[0]); return Math.random() < 0.75 ? s[0][1] : s[Math.floor(Math.random() * Math.min(s.length, 12))][1]; }

const fails = []; const fail = (m) => { if (fails.length < 10) fails.push(m); };
// бесконечная партия до уровня: должна вернуться один в один
T.start(); flush(); for (let k = 0; k < 9; k++) { const o = options(); if (!o.length) break; T.place(...o[Math.floor(Math.random() * o.length)]); flush(); }
const snap = () => { const g = T.get(); return JSON.stringify([g.grid, g.tray, g.score, g.combo, g.st.moves, g.st.mv, g.best, store.bm_save, store.bm_best]); };
const before = snap(), sentBefore = sent.length;
const target = (n) => n <= 3 ? 0.97 : n <= 6 ? 0.92 : n <= 10 ? 0.84 : n <= 14 ? 0.74 : n <= 19 ? 0.64 : 0.5; // доля побед «игрока»
for (let n = A; n <= B; n++) {
  const wins = [], stars = [0, 0, 0, 0]; let stuck = 0, out = 0;
  for (let g = 0; g < GAMES; g++) {
    T.lvStart(n); flush(); if (TUNE) T.unlimit();
    const L = T.get().LV, total = L.ore.filter(Boolean).length; let mv = 0;
    if (total !== L.goal.g + L.goal.d) fail(`${n}: руда на поле не равна цели`);
    while (!T.get().LV.over && mv < 400) {
      const o = options(); if (!o.length) { fail(`${n}: ходов нет, а уровень не закончился`); break; }
      const l0 = L.left; T.place(...player(o)); flush(); mv++;
      if (L.left !== l0 - 1) fail(`${n}: ход посчитан неверно`);
      if (L.ore.filter(Boolean).length + L.got.g + L.got.d !== total) fail(`${n}: руда потерялась`);
      const { grid } = T.get(); if (L.ore.some((x, k) => x && !grid[k])) fail(`${n}: руда без блока`);
    }
    const won = L.t === "l" ? L.got.l >= L.goal.l : L.got.g >= L.goal.g && L.got.d >= L.goal.d;
    if (won) { wins.push(mv); stars[L.stars]++; if (!(L.stars >= 1 && L.stars <= 3)) fail(`${n}: звёзды`); } else if (L.left > 0) { stuck++; if (!T.noMoves()) fail(`${n}: ложный тупик`); } else out++;
  }
  wins.sort((a, b) => a - b); const q = (p) => wins[Math.min(wins.length - 1, Math.floor(p * GAMES))];
  if (TUNE) { const lim = q(Math.min(target(n), wins.length / GAMES - 0.02)); console.log(JSON.stringify({ n, moves: lim, s2: Math.max(2, lim - q(target(n) * 0.68)), s3: Math.max(3, lim - q(target(n) * 0.33)), застрял: +(stuck / GAMES).toFixed(2), быстрее_всех: wins[0], медиана: q(0.5) })); }
  else { console.log(`уровень ${n}: пройден ${Math.round(100 * wins.length / GAMES)}% | ★ ${stars[1]} ★★ ${stars[2]} ★★★ ${stars[3]} | тупик ${stuck}, ходы вышли ${out}`); if (!wins.length) fail(`${n}: ни разу не пройден`); if (!stars[3]) fail(`${n}: три звезды недостижимы`); }
}
T.lvExit(); flush();
if (snap() !== before) fail("бесконечная партия вернулась не такой, как была");
if (sent.length !== sentBefore) fail("уровень отправил статистику на сервер");
console.log(fails.length ? "ЕСТЬ ОШИБКИ:\n" + fails.join("\n") : "УРОВНИ ПРОВЕРЕНЫ"); process.exit(fails.length ? 1 : 0);
