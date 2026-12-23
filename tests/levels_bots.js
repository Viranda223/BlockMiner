// ЭКСПЕДИЦИЯ: боты играют уровни прямо по коду index.html (DOM — заглушки).
// Проверка: node tests/levels_bots.js [партий] [уровни, напр. 1-20]  — проходимость каждого уровня, счёт руды, возврат бесконечной партии.
// Подбор ходов: TUNE=1 node tests/levels_bots.js 400 1-5 — печатает [ходы, 2★, 3★] под нужную долю побед.
const fs = require("fs"), path = require("path");
const GAMES = parseInt(process.argv[2] || "100", 10), [A, B] = (process.argv[3] || "1-40").split("-").map(Number), TUNE = !!process.env.TUNE, BOT = process.env.BOT || "";
// ---------- заглушки браузера ----------
const mk = () => ({
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  style: { setProperty() {}, removeProperty() {} },
  querySelector: (s) => (s[0] === '[' ? null : mk0()), dataset: {}, appendChild() {}, append() {}, remove() {}, removeAttribute() {}, addEventListener() {},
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
let timers = [], tid = 0;
global.setTimeout = (f, ms) => { timers.push([++tid, f, ms || 0]); return tid; }; global.clearTimeout = (id) => { timers = timers.filter((t) => t[0] !== id); };
global.setInterval = () => 0; global.cancelAnimationFrame = () => {}; global.requestAnimationFrame = () => 0;
// прошло ~2,5 с: таймеры по порядку времени (прогулки крота, которые заводят себя сами, — длиннее)
const flush = () => { for (let k = 0; k < 40; k++) { const q = timers.filter((t) => t[2] < 2500).sort((a, b) => a[2] - b[2])[0]; if (!q) break; timers = timers.filter((t) => t !== q); q[1](); } };

// ---------- код игры ----------
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const src = html.match(/<script>\n\{([\s\S]*)\}\n<\/script>/)[1];
const T = {};
(() => { eval(src + `
T.get = () => ({ grid, tray, score, combo, st, LV, best }); T.place = place; T.fits = fits; T.start = start; T.lines = lines; T.noMoves = noMoves;
T.lvStart = lvStart; T.lvExit = lvExit; T.LEVELS = LEVELS; T.simGrid = simGrid; T.simClear = simClear; T.boom = lvBoom; T.unlimit = () => { LV.left = 9999; };
`); })();
function options() { const { tray } = T.get(); const o = []; tray.forEach((p, i) => { if (!p) return; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (T.fits(p.shape, r, c)) o.push([i, r, c]); }); return o; }
// оценка хода человеком: собрать цель, приблизить линии с рудой, не наделать дырок
function value([i, r, c]) {
  const { grid, tray, LV } = T.get(), g = T.simGrid(), was = g.slice(); tray[i].shape.forEach((row, y) => row.forEach((v, x) => { if (v) g[(r + y) * 8 + c + x] = 1; }));
  const L = T.lines(g), del = new Set(); L.rows.forEach((q) => { for (let x = 0; x < 8; x++) del.add(q * 8 + x); }); L.cols.forEach((q) => { for (let y = 0; y < 8; y++) del.add(y * 8 + q); });
  let v = (L.rows.length + L.cols.length) * 25; T.simClear(g, del); const rocks = LV.goal.r > 0;
  was.forEach((a, k) => { if (!a) return; if (LV.ore[k] && !g[k]) v += 35; if (rocks && a !== g[k] && LV.ob[k] && LV.ob[k] !== "b") v += g[k] ? 30 : 40; }); // собрал руду, ударил или разбил камень
  LV.mk.forEach((k) => { if (!was[k] && g[k]) v += 0; if (g[k]) v += LV.goal.r && LV.t.includes("r") ? 22 : 9; }); // метка обвала накрыта — камень не останется
  if (LV.t === "h") was.forEach((a, k) => { if (a && !g[k] && LV.ob[k] === "b") v += 60; });
  const w = (k) => (g[k] ? 1 : 0), aim = (k) => (g[k] && (LV.ore[k] || (rocks && LV.ob[k])) ? 1 : 0);
  if (LV.t !== "l" && LV.t !== "h") for (let q = 0; q < 8; q++) { let a = 0, b = 0, oa = 0, ob = 0; for (let z = 0; z < 8; z++) { a += w(q * 8 + z); b += w(z * 8 + q); oa += aim(q * 8 + z); ob += aim(z * 8 + q); } v += oa * a * a * 0.12 + ob * b * b * 0.12; }
  let rough = 0, holes = 0; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const u = w(y * 8 + x); if (x < 7 && u !== w(y * 8 + x + 1)) rough++; if (y < 7 && u !== w((y + 1) * 8 + x)) rough++;
    if (!u && (x === 0 || g[y * 8 + x - 1]) && (x === 7 || g[y * 8 + x + 1]) && (y === 0 || g[(y - 1) * 8 + x]) && (y === 7 || g[(y + 1) * 8 + x])) holes++; }
  return v - rough - holes * 6 + Math.random() * 0.5;
}
// «игрок»: в основном думает, но каждый четвёртый ход — наугад среди неплохих (люди ошибаются)
function player(o) { const s = o.map((m) => [value(m), m]).sort((a, b) => b[0] - a[0]); return Math.random() < 0.75 ? s[0][1] : s[Math.floor(Math.random() * Math.min(s.length, 12))][1]; }

// вторая, независимая запись правил: линия, камень с двух ударов, бочка 3×3 с цепочкой — сверяется с игрой после каждого хода
function model(G, ob, ore, sh, r, c) { G = G.map((v) => (v ? 1 : 0)); ob = ob.slice(); let gr = 0, go = 0; sh.forEach((row, y) => row.forEach((v, x) => { if (v) G[(r + y) * 8 + c + x] = 1; }));
  const hit = new Set(); for (let q = 0; q < 8; q++) { const a = [], b = []; for (let z = 0; z < 8; z++) { a.push(q * 8 + z); b.push(z * 8 + q); } for (const l of [a, b]) if (l.every((k) => G[k])) l.forEach((k) => hit.add(k)); }
  const kill = (k) => { if (!G[k]) return; G[k] = 0; if (ob[k] === 1 || ob[k] === 2) gr++; if (ore[k]) go++; const b = ob[k] === "b"; ob[k] = 0; if (b) fire.push(k); }, fire = [];
  for (const k of hit) if (ob[k] === 2) ob[k] = 1; else kill(k);
  while (fire.length) { const k = fire.shift(); for (let j = 0; j < 64; j++) if (Math.abs((j >> 3) - (k >> 3)) < 2 && Math.abs(j % 8 - k % 8) < 2) kill(j); }
  return { G: G.join(""), ob: ob.join(), gr, go }; }
// обвал по правилам: камни падают на ходу a, a+b, a+2b…; на метке блок — оба разбились, пусто — камень, но линию он не закрывает
let blocked = 0, landed = 0, dust = 0, marksBad = 0;
function MF(L, M, mk, mv, n) { const [a, b] = L.f, m = mv, due = m >= a && (m - a) % b === 0, G = [...M.G].map(Number), ob = M.ob.split(","); if (!due || L.over && !mk.length) return;
  const left = L.left, doneBefore = L.over && L.mk.length === mk.length && mk.length; if (doneBefore) return; // уровень кончился этим ходом — обвала нет
  for (const k of mk) { if (G[k]) { G[k] = 0; ob[k] = "0"; M.gr++; blocked++; continue; } const r = k >> 3, c = k % 8; let x = 0, y = 0; for (let z = 0; z < 8; z++) { x += z !== c && G[r * 8 + z] ? 1 : 0; y += z !== r && G[z * 8 + c] ? 1 : 0; }
    if (x === 7 || y === 7) { dust++; continue; } G[k] = 1; ob[k] = "2"; landed++; } M.G = G.join(""); M.ob = ob.join(); }
let booms = 0, fast = 0, proofs = 0, forged = 0, deals = 0, tight = 0; const WINS = {}; const SRV = require("../worker/levels.js"), LV_VER = +html.match(/const LV_VER=(\d+)/)[1];
if (JSON.stringify(SRV.LEVELS[LV_VER]) !== JSON.stringify(T.LEVELS)) { console.log("КАРТЫ УРОВНЕЙ НА СЕРВЕРЕ И В ИГРЕ РАЗНЫЕ (worker/levels.js)"); process.exit(1); }
// «сильный игрок» (23.12): без случайных ошибок, продумывает все оставшиеся фигуры набора в любом порядке
function sharp() {
  const { tray, LV } = T.get(), rocks = LV.goal.r > 0, need = LV.t !== "l" && LV.t !== "h", W = 7;
  const pot = (h) => { const g = (k) => (h[k] ? 1 : 0), aim = (k) => (h[k] && (LV.ore[k] || (rocks && LV.ob[k] && LV.ob[k] !== "b")) ? 1 : 0); let v = 0, e = 0;
    for (let q = 0; q < 8; q++) { let a = 0, b = 0, oa = 0, ob = 0; for (let z = 0; z < 8; z++) { a += g(q * 8 + z); b += g(z * 8 + q); oa += aim(q * 8 + z); ob += aim(z * 8 + q); } if (need) v += (oa * a * a + ob * b * b) * 0.12; }
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const u = g(y * 8 + x); e += u; if (x < 7 && u !== g(y * 8 + x + 1)) v--; if (y < 7 && u !== g((y + 1) * 8 + x)) v--; if (!u && (x === 0 || g(y * 8 + x - 1)) && (x === 7 || g(y * 8 + x + 1)) && (y === 0 || g((y - 1) * 8 + x)) && (y === 7 || g((y + 1) * 8 + x))) v -= 6; }
    LV.mk.forEach((k) => { if (h[k]) v += LV.t.includes("r") ? 22 : 9; }); return v - Math.max(0, e - 30) * 1.5; };
  let beam = [{ h: T.simGrid(), left: [0, 1, 2].filter((i) => tray[i]), gain: 0, m: null, v: 0 }], best = null;
  for (let d = 0; d < 3 && beam.length; d++) { const next = [];
    for (const b of beam) for (const i of b.left) { const s = tray[i].shape; for (let r = 0; r + s.length <= 8; r++) for (let c = 0; c + s[0].length <= 8; c++) {
      let ok = true; for (let y = 0; ok && y < s.length; y++) for (let x = 0; x < s[0].length; x++) if (s[y][x] && b.h[(r + y) * 8 + c + x]) { ok = false; break; } if (!ok) continue;
      const h = b.h.slice(); s.forEach((row, y) => row.forEach((v, x) => { if (v) h[(r + y) * 8 + c + x] = 1; })); const L = T.lines(h), n = L.rows.length + L.cols.length; let gain = b.gain - 2;
      if (n) { const del = new Set(); L.rows.forEach((q) => { for (let x = 0; x < 8; x++) del.add(q * 8 + x); }); L.cols.forEach((q) => { for (let y = 0; y < 8; y++) del.add(y * 8 + q); }); const was = h.slice(); T.simClear(h, del); gain += need ? n * 8 : n * 45;
        was.forEach((a, k) => { if (a && a !== h[k]) { if (LV.ore[k] && !h[k]) gain += 45; else if (rocks && LV.ob[k] && LV.ob[k] !== "b") gain += h[k] ? 35 : 45; else if (LV.t === "h" && LV.ob[k] === "b") gain += 120; } }); }
      next.push({ h, left: b.left.filter((j) => j !== i), gain, m: b.m || [i, r, c], v: gain + pot(h) }); } }
    next.sort((a, b) => b.v - a.v); if (next.length) { best = next[0]; } beam = next.slice(0, W).filter((b) => b.left.length); }
  return best && best.m; }

const fails = []; const fail = (m) => { if (fails.length < 10) fails.push(m); };
// бесконечная партия до уровня: должна вернуться один в один
T.start(); flush(); for (let k = 0; k < 9; k++) { const o = options(); if (!o.length) break; T.place(...o[Math.floor(Math.random() * o.length)]); flush(); }
const snap = () => { const g = T.get(); return JSON.stringify([g.grid, g.tray, g.score, g.combo, g.st.moves, g.st.mv, g.best, store.bm_save, store.bm_best]); };
const before = snap(), sentBefore = sent.length;
const target = (n) => n <= 3 ? 0.97 : n <= 6 ? 0.92 : n <= 10 ? 0.84 : n <= 14 ? 0.74 : n <= 19 ? 0.64 : 0.5; // доля побед «игрока»
for (let n = A; n <= B; n++) {
  { // бочка должна доставать до цели (замечание владельца 23.12): руда или камни уровня; где цель — линии, рядом камни-помехи
    const [t, , map] = T.LEVELS[n - 1], b = map.replace(/\s/g, ""), want = t === "o" ? /[gd]/ : t === "or" ? /[gdr]/ : t === "h" ? /./ : t.includes("f") ? /[fgd]/ : /r/;
    [...b].forEach((c, k) => { if (c !== "b") return; let near = ""; for (let j = 0; j < 64; j++) if (Math.abs((j >> 3) - (k >> 3)) < 2 && Math.abs(j % 8 - k % 8) < 2) near += b[j]; if (!want.test(near)) fail(`${n}: бочка в клетке ${k} ни до чего не достаёт`); }); }
  const wins = [], stars = [0, 0, 0, 0]; let stuck = 0, out = 0;
  for (let g = 0; g < GAMES; g++) {
    T.lvStart(n); flush(); if (TUNE) T.unlimit();
    { const o = options(), t = T.get().tray; deals++; if (t.some((q, i) => !o.some((m) => m[0] === i))) tight++; } // жалоба владельца 23.12: фигура без места в первой раздаче
    const L = T.get().LV, total = L.ore.filter(Boolean).length; let mv = 0;
    if (total !== L.goal.g + L.goal.d + L.goal.f) fail(`${n}: руда на поле не равна цели`); if (!(L.f && L.t === "r") && L.ob.filter((x) => x === 2).length !== L.goal.r) fail(`${n}: камни не равны цели`);
    while (!T.get().LV.over && mv < 400) {
      let o = options(); if (!o.length) { flush(); if (T.get().LV.over) break; o = options(); } if (!o.length) { fail(`${n}: ходов нет, а уровень не закончился`); break; }
      const l0 = L.left, m = BOT === "sharp" ? sharp() : player(o), was = T.get(), g0 = L.got.g + L.got.d + L.got.f, r0 = L.got.r, mk0 = L.mk.slice(), M = model(was.grid, L.ob, L.ore, was.tray[m[0]].shape, m[1], m[2]);
      T.place(...m); if (L.ob.includes("b") || M.go) booms++; if (Math.random() < 0.3) fast++; else flush(); mv++; // 30% ходов — сразу следующий, не дожидаясь взрыва
      if (L.f) M.fell = MF(L, M, mk0, mv, n); // камни обвала — по независимой записи правил
      if (T.get().grid.map((v) => (v ? 1 : 0)).join("") !== M.G || L.ob.join() !== M.ob || L.got.r - r0 !== M.gr || L.got.g + L.got.d + L.got.f - g0 !== M.go) fail(`${n}: камни/бочки/руда посчитаны не так, как по правилам`);
      if (L.left !== l0 - 1) fail(`${n}: ход посчитан неверно`);
      if (L.ore.filter(Boolean).length + L.got.g + L.got.d + L.got.f !== total) fail(`${n}: руда потерялась`);
      const { grid } = T.get(); if (L.ore.some((x, k) => x && !grid[k])) fail(`${n}: руда без блока`);
    }
    flush(); const won = L.t === "l" ? L.got.l >= L.goal.l : L.t === "h" ? L.got.h >= L.goal.h : (!L.t.includes("f") || L.got.f >= L.goal.f) && (!L.t.includes("o") || (L.got.g >= L.goal.g && L.got.d >= L.goal.d)) && (!L.t.includes("r") || L.got.r >= L.goal.r);
    if (won) { wins.push(mv); stars[L.stars]++; if (!(L.stars >= 1 && L.stars <= 3)) fail(`${n}: звёзды`);
      if (!TUNE) { const mvs = T.get().st.mv, sv = SRV.levelStars(LV_VER, n, L.seed, mvs); proofs++; const W = WINS[n] || (WINS[n] = {}); W[L.stars] = [L.seed, mvs]; if (sv !== L.stars) fail(`${n}: сервер насчитал ${sv} звёзд, игра — ${L.stars}`); // повтор на сервере (worker/levels.js)
        const bad = [[LV_VER, n, L.seed ^ 5, mvs], [LV_VER, n, L.seed, mvs.slice(0, -2)], [LV_VER, n, L.seed, mvs + mvs.slice(0, 2)], [LV_VER, n % 40 + 1, L.seed, mvs], [LV_VER + 1, n, L.seed, mvs], [LV_VER, n, L.seed, mvs.slice(2)]]; for (const z of bad) if (SRV.levelStars(...z)) { forged++; } } } else if (L.left > 0) { stuck++; if (!T.noMoves()) fail(`${n}: ложный тупик`); } else out++;
  }
  wins.sort((a, b) => a - b); const q = (p) => wins[Math.min(wins.length - 1, Math.floor(p * GAMES))];
  if (process.env.TUNE === "raw") console.log(JSON.stringify({ n, bot: BOT || "player", games: GAMES, wins }));
  else if (TUNE) { const lim = q(Math.min(target(n), wins.length / GAMES - 0.02)); console.log(JSON.stringify({ n, moves: lim, s2: Math.max(2, lim - q(target(n) * 0.68)), s3: Math.max(3, lim - q(target(n) * 0.33)), застрял: +(stuck / GAMES).toFixed(2), быстрее_всех: wins[0], медиана: q(0.5), "10%": q(0.1), лимит: T.LEVELS[n - 1][3] })); }
  else { console.log(`уровень ${n}: пройден ${Math.round(100 * wins.length / GAMES)}% | ★ ${stars[1]} ★★ ${stars[2]} ★★★ ${stars[3]} | тупик ${stuck}, ходы вышли ${out}`); if (!wins.length) fail(`${n}: ни разу не пройден`); if (!stars[3]) fail(`${n}: три звезды недостижимы`); }
}
T.lvExit(); flush();
if (snap() !== before) fail("бесконечная партия вернулась не такой, как была");
if (sent.length !== sentBefore) fail("уровень отправил статистику на сервер");
if (forged > proofs / 20) fail("подделок прошло слишком много"); if (process.env.DUMP) fs.writeFileSync(process.env.DUMP, JSON.stringify({ v: LV_VER, wins: WINS })); // образцы побед для worker_security и coins_fuzz: DUMP=tests/level_wins.json
if (tight) fail(`первая раздача с фигурой, которой нет места: ${tight} из ${deals}`);
console.log(`обвал: камней осталось ${landed}, отбито блоками ${blocked}, рассыпалось ${dust}`);
console.log(`повтор на сервере: ${proofs} побед, случайно подошедших подделок ${forged}`);
console.log(fails.length ? "ЕСТЬ ОШИБКИ:\n" + fails.join("\n") : "УРОВНИ ПРОВЕРЕНЫ"); process.exit(fails.length ? 1 : 0);
