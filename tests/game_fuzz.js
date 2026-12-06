// Стресс-тест логики игры: гоняет тысячи партий разными «ботами» прямо по коду из index.html
// (DOM заменён заглушками) и проверяет инварианты после каждого хода.
// Запуск: node tests/game_fuzz.js [число_партий]
const fs = require("fs");
const path = require("path");
const GAMES = parseInt(process.argv[2] || "10000", 10);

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
global.document = { getElementById: (id) => els[id] || (els[id] = mk()), createElement: () => mk(), addEventListener() {}, visibilityState: "visible", querySelectorAll: () => [], querySelector: () => null };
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

// ---------- загрузка кода игры ----------
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const src = html.match(/<script>\n\{([\s\S]*)\}\n<\/script>/)[1];
const T = {};
let gameOverCalls = 0, falseOver = 0;
eval(src + `
T.get = () => ({ grid, tray, score, combo, st });
T.set = (k, v) => { if (k === 'score') score = v; };
T.place = place; T.fits = fits; T.noMoves = noMoves; T.start = start; T.solvable = solvable; T.lines = lines;
T.saveGame = saveGame; T.loadSave = loadSave; T.fairTray = fairTray;
const _go = gameOver; gameOver = function () { gameOverCalls++; if (!noMoves()) falseOver++; _go(); };
const _ft = fairTray; fairTray = function () { const r = _ft(); T.lastDealt = r; T.dealtOk = solvable(grid.map(v => v ? 1 : 0), r.map(p => p.shape)); return r; };
const _ht = helperTray; helperTray = function () { const r = _ht(); T.lastDealt = r; T.dealtOk = solvable(grid.map(v => v ? 1 : 0), r.map(p => p.shape)); return r; };
`);

// ---------- боты ----------
function options() {
  const { tray } = T.get(); const o = [];
  tray.forEach((p, i) => { if (!p) return; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (T.fits(p.shape, r, c)) o.push([i, r, c]); });
  return o;
}
function linesAfter(i, r, c) {
  const { grid, tray } = T.get(); const g = grid.slice(); tray[i].shape.forEach((row, y) => row.forEach((v, x) => { if (v) g[(r + y) * 8 + c + x] = 1; }));
  const L = T.lines(g); return L.rows.length + L.cols.length;
}
const bots = {
  random: (o) => o[Math.floor(Math.random() * o.length)],
  greedy: (o) => { let best = o[0], bv = -1; for (const m of o) { const v = linesAfter(...m) * 100 + Math.random(); if (v > bv) { bv = v; best = m; } } return best; },
  corner: (o) => o.slice().sort((a, b) => (a[1] + a[2]) - (b[1] + b[2]))[0],
};

// ---------- прогон ----------
const fails = [];
const fail = (msg) => { if (fails.length < 20) fails.push(msg); };
let moves = 0, dealt = 0, dealtBad = 0, saves = 0, totalScore = 0, maxScore = 0, exceptions = 0;
const t0 = Date.now();
const botNames = Object.keys(bots);
for (let g = 0; g < GAMES; g++) {
  const bot = bots[botNames[g % botNames.length]];
  try {
    T.start(); flush();
    for (let step = 0; step < 2000; step++) {
      const o = options(); if (!o.length) break;
      const m = bot(o);
      const before = T.get(); const sc0 = before.score, combo0 = before.combo;
      const piece = before.tray[m[0]]; const n = piece.shape.flat().filter(Boolean).length;
      const cnt = linesAfter(...m);
      T.lastDealt = null;
      T.place(...m); moves++;
      const after = T.get();
      // 1) счёт сходится с правилами
      const comboNow = cnt ? combo0 + 1 : 0;
      const expect = sc0 + n + (cnt ? cnt * cnt * 10 * comboNow : 0);
      if (after.score !== expect) fail(`счёт: ожидалось ${expect}, стало ${after.score}`);
      // 2) после хода нет полных линий
      const L = T.lines(after.grid); if (L.rows.length + L.cols.length) fail("после хода остались полные линии");
      // 3) новый набор фигур всегда ставится
      if (T.lastDealt) { dealt++; if (!T.dealtOk) { dealtBad++; fail("выдан нерешаемый набор"); } }
      // 4) сохранение = текущее состояние
      if (Math.random() < 0.05) {
        T.saveGame(); saves++;
        const s = T.loadSave();
        if (!s || JSON.stringify(s.grid) !== JSON.stringify(after.grid) || s.score !== after.score || JSON.stringify(s.tray) !== JSON.stringify(after.tray)) fail("сохранение не совпало с состоянием");
      }
      if (Math.random() < 0.5) flush(); // иногда «быстрая игра»: таймеры ещё не сработали
    }
    flush();
    const s = T.get().score; totalScore += s; maxScore = Math.max(maxScore, s);
  } catch (e) { exceptions++; fail("исключение: " + (e && e.stack || e).toString().split("\n").slice(0, 2).join(" ")); }
}
// 5) битые сохранения не роняют игру
const junk = ["{", "null", "[]", '{"v":1}', '{"v":1,"grid":[1,2],"tray":[],"st":{}}', '{"v":1,"grid":' + JSON.stringify(Array(64).fill(null)) + ',"tray":[1,2,3],"st":{}}', '{"v":2}'];
let junkOk = 0;
for (const j of junk) { store.bm_save = j; try { const r = T.loadSave(); if (r === null) junkOk++; else fail("битое сохранение принято: " + j); } catch (e) { fail("битое сохранение уронило игру: " + j); } }

console.log(JSON.stringify({
  партий: GAMES, ходов: moves, наборов_выдано: dealt, нерешаемых_наборов: dealtBad, проверок_сохранения: saves,
  концов_игры: gameOverCalls, ложных_концов: falseOver, исключений: exceptions, битых_сохранений_отклонено: `${junkOk}/${junk.length}`,
  средний_счёт: Math.round(totalScore / GAMES), макс_счёт: maxScore, отчётов_на_сервер: sent.length, секунд: ((Date.now() - t0) / 1000).toFixed(1),
}, null, 1));
if (fails.length) { console.log("ОШИБКИ:\n" + fails.join("\n")); process.exit(1); }
console.log("ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ");
