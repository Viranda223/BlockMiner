// Совпадение игры и сервера (анти-чит, 13.12.2026): настоящий код index.html играет партии по зерну сервера,
// а worker/replay.js переигрывает их по списку ходов — счёт, линии, комбо, ходы, поле и «конец» должны совпасть.
// Плюс сохранение/восстановление посреди партии и подделки (чужой ход, изменённый счёт). Запуск: node tests/replay_equiv.js [партий]
const fs = require("fs");
const path = require("path");
const GAMES = parseInt(process.argv[2] || "3000", 10);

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

global.Telegram = { WebApp: { initData: "q=1" } }; window.Telegram = global.Telegram; // игра считает, что она в Telegram, и отправляет итог
// ---------- загрузка кода игры ----------
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const src = html.match(/<script>\n\{([\s\S]*)\}\n<\/script>/)[1];
const T = {};
let gameOverCalls = 0, falseOver = 0;
eval(src + `
T.get = () => ({ grid, tray, score, combo, st });
T.get = () => ({ grid, tray, score, combo, st, revived });
T.place = place; T.fits = fits; T.noMoves = noMoves; T.start = start; T.lines = lines;
T.saveGame = saveGame; T.restore = (d) => { grid=d.grid;tray=d.tray;combo=d.combo||0;revived=false;startBest=d.startBest||best;st=Object.assign({active:0,moves:0,lines:0,maxCombo:0},d.st,{over:false,quit:false});
 if(st.rs!=null&&st.seed)grng=mkRng(st.rs);else{st.seed=null;grng=Math.random} setScore(d.score||0); };
T.report = report;
T.pickAt = PICK_AT; T.setPick = (v) => { PICK_ON = v; }; T.pickCan = pickCan; T.pickHit = (i) => { pickSet(true); pickHit(i); };
`);
function options() { const { tray } = T.get(); const o = []; tray.forEach((p, i) => { if (!p) return; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (T.fits(p.shape, r, c)) o.push([i, r, c]); }); return o; }
function linesAfter(i, r, c) { const { grid, tray } = T.get(); const g = grid.slice(); tray[i].shape.forEach((row, y) => row.forEach((v, x) => { if (v) g[(r + y) * 8 + c + x] = 1; })); const L = T.lines(g); return L.rows.length + L.cols.length; }
function smart(o) { // бот посильнее: сжигает линии и не оставляет «дыр» — даёт длинные партии
  const { grid, tray } = T.get(); let best = o[0], bv = -1e9;
  for (const [i, r, c] of o) {
    const h = grid.map((v) => (v ? 1 : 0)); tray[i].shape.forEach((row, y) => row.forEach((v, x) => { if (v) h[(r + y) * 8 + c + x] = 1; }));
    const L = T.lines(h), k = L.rows.length + L.cols.length; L.rows.forEach((rr) => { for (let q = 0; q < 8; q++) h[rr * 8 + q] = 0; }); L.cols.forEach((cc) => { for (let q = 0; q < 8; q++) h[q * 8 + cc] = 0; });
    let v = k * 30 - h.reduce((a, b) => a + b, 0) * 1.5;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (!h[y * 8 + x]) { let nb = 0; if (y === 0 || h[(y - 1) * 8 + x]) nb++; if (y === 7 || h[(y + 1) * 8 + x]) nb++; if (x === 0 || h[y * 8 + x - 1]) nb++; if (x === 7 || h[y * 8 + x + 1]) nb++; if (nb >= 3) v -= 4; }
    v += Math.random(); if (v > bv) { bv = v; best = [i, r, c]; }
  }
  return best;
}
const bots = [smart, (o) => o[Math.floor(Math.random() * o.length)], (o) => { let best = o[0], bv = -1; for (const m of o) { const v = linesAfter(...m) * 100 + Math.random(); if (v > bv) { bv = v; best = m; } } return best; }];
(async () => {
  const { replay, PICK_AT: SRV } = await import("../worker/replay.js");
  if (JSON.stringify(SRV) !== JSON.stringify(T.pickAt)) { console.log("ЕСТЬ РАСХОЖДЕНИЯ: пороги кирки", SRV, T.pickAt); process.exit(1); }
  // PICK_LOW=1 — низкие пороги и там и там, чтобы боты часто получали все три кирки
  if (process.env.PICK_LOW) [60, 120, 180].forEach((v, i) => { SRV[i] = v; T.pickAt[i] = v; });
  let three = 0;
  let pickGames = 0, picksUsed = 0, pickNoAllow = 0, pickNoAllowCaught = 0;
  let bad = 0, games = 0, totalMoves = 0, restored = 0, maxMoves = 0, tamperCaught = 0, tamperTried = 0;
  for (let g = 0; g < GAMES; g++) {
    const n = (Math.random() * 4294967296) >>> 0;
    store.bm_seed = n + "." + (Math.floor(Date.now() / 1000) + 86400) + ".00112233445566778899aabb";
    const PK = g % 2 === 0; T.setPick(PK); // каждая вторая партия — с киркой
    sent = []; T.start(); flush(); let used = 0;
    if (T.get().st.seed !== store.bm_seed && !T.get().st.seed) { bad++; console.log("зерно не взято"); continue; }
    const bot = bots[g % 3];
    for (let step = 0; step < 3000; step++) {
      let o = options();
      // кирка: когда ходов нет и она может помочь — разбить клетку, после которой есть ход; иногда — просто так (любую занятую)
      const st0 = T.get().st;
      if (PK && st0.pk > 0 && (!o.length ? T.pickCan() : Math.random() < 0.02)) {
        const gr = T.get().grid, f = []; for (let k = 0; k < 64; k++) if (gr[k]) f.push(k);
        let pickI = -1;
        if (!o.length) { for (const k of f) { const keep = gr[k]; gr[k] = null; const ok = options().length > 0; gr[k] = keep; if (ok) { pickI = k; break; } } if (pickI < 0) pickI = f[0]; }
        else pickI = f[Math.floor(Math.random() * f.length)];
        if (pickI >= 0) { T.pickHit(pickI); used++; flush(); o = options(); }
      }
      if (!o.length) { if (PK && T.pickCan()) continue; break; }
      T.place(...bot(o)); flush();
      if (step === 7 && g % 5 === 0 && store.bm_save) { T.restore(JSON.parse(store.bm_save)); restored++; } // «закрыл и открыл игру»
    }
    T.report("no_moves"); flush();
    const s = sent.filter((x) => x.gid === T.get().st.gid && x.reason === "no_moves")[0] || {};
    if (PK) { pickGames++; picksUsed += used; if (T.get().st.pe === 3) three++; if (s.pick !== 3) { bad++; console.log("нет пометки pick"); } }
    const r = replay(n, s.mv, { pick: PK });
    if (PK) { pickNoAllow++; const early = replay(n, (192 + 27).toString(36) + s.mv, { pick: true }); if (!early.ok) pickNoAllowCaught++; } // кирка до 500 очков — подделка
    if (used) { pickNoAllow++; const rn = replay(n, s.mv); if (!rn.ok) pickNoAllowCaught++; }
    games++; totalMoves += s.moves; maxMoves = Math.max(maxMoves, s.moves);
    const ok = r.ok && r.score === s.score && r.lines === s.lines && r.maxCombo === s.maxCombo && r.moves === s.moves && r.over && r.board === s.board;
    if (!ok) { bad++; if (bad < 4) console.log("РАСХОЖДЕНИЕ", { game: s.score, lines: s.lines, combo: s.maxCombo, moves: s.moves }, r); }
    // подделки должны ловиться: +1 очко; поменять один ход
    if (s.moves > 3) {
      tamperTried++;
      const mv2 = s.mv.slice(0, 2) + ((parseInt(s.mv.slice(2, 4), 36) + 1) % 192).toString(36).padStart(2, "0") + s.mv.slice(4);
      const r2 = replay(n, mv2), r3 = replay(n ^ 1, s.mv);
      if ((!r2.ok || r2.score !== s.score || r2.board !== s.board) && (!r3.ok || r3.score !== s.score)) tamperCaught++;
    }
  }
  console.log(`партий ${games}, ходов в среднем ${Math.round(totalMoves / games)}, самая длинная ${maxMoves}, с восстановлением ${restored}`);
  console.log(`подделок поймано ${tamperCaught} из ${tamperTried}`);
  console.log(`партий с киркой ${pickGames}, все три кирки получены в ${three}, ударов киркой ${picksUsed}; кирка без разрешения или раньше 500 очков отклонена ${pickNoAllowCaught} из ${pickNoAllow}`);
  // изменённый ход иногда даёт ту же самую партию (переставили одинокий кубик) — это не выгода, поэтому ≥ 99%
  const okAll = bad === 0 && pickNoAllowCaught === pickNoAllow && picksUsed > 0 && tamperCaught >= tamperTried * 0.99 && games === GAMES;
  console.log(okAll ? "ИГРА И СЕРВЕР СОВПАДАЮТ" : "ЕСТЬ РАСХОЖДЕНИЯ: " + bad);
  process.exit(okAll ? 0 : 1);
})();
