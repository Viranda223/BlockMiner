/* Повтор партии на сервере (анти-чит, 13.12.2026).
   Игра получает от сервера «зерно» (seed), фигуры выпадают из генератора случайных чисел по этому зерну,
   а на сервер вместо счёта отправляется список ходов. Сервер сам переигрывает партию и считает очки —
   выдуманный счёт, подправленное сохранение или «удобные фигуры» сразу не сходятся.
   Логика — ТОЧНАЯ копия index.html (rnd / fairTray / helperTray / place), но поле хранится битами
   (два 32-битных числа) — так повтор длинной партии укладывается в лимит процессора бесплатного Cloudflare.
   Совпадение с игрой проверяет tests/replay_equiv.js (тысячи партий: игра и сервер должны дать один и тот же счёт). */
const N = 8, NC = 6; // поле 8×8, 6 цветов (цвет не влияет на очки, но тратит случайное число — как в игре)
const SHAPES = [
  [[1]],[[1,1]],[[1],[1]],[[1,1,1]],[[1],[1],[1]],[[1,1,1,1]],[[1],[1],[1],[1]],
  [[1,1,1,1,1]],[[1],[1],[1],[1],[1]],[[1,1],[1,1]],[[1,1,1],[1,1,1],[1,1,1]],
  [[1,0],[1,0],[1,1]],[[0,1],[0,1],[1,1]],[[1,1],[1,0],[1,0]],[[1,1],[0,1],[0,1]],
  [[1,1,1],[1,0,0]],[[1,1,1],[0,0,1]],[[1,0,0],[1,1,1]],[[0,0,1],[1,1,1]],
  [[1,1],[1,0]],[[1,1],[0,1]],[[1,0],[1,1]],[[0,1],[1,1]],
  [[1,1,1],[0,1,0]],[[0,1,0],[1,1,1]],[[1,1,0],[0,1,1]],[[0,1,1],[1,1,0]],
  [[1,0,0],[1,0,0],[1,1,1]],[[0,0,1],[0,0,1],[1,1,1]],
];
// для каждой фигуры: число клеток и все положения на поле (в том же порядке, что перебирает игра: строки, потом столбцы)
const SH = SHAPES.map((s) => {
  const h = s.length, w = s[0].length, pos = [];
  let cells = 0; s.forEach((row) => row.forEach((v) => { if (v) cells++; }));
  for (let r = 0; r <= N - h; r++) for (let c = 0; c <= N - w; c++) {
    let lo = 0, hi = 0;
    s.forEach((row, y) => row.forEach((v, x) => { if (v) { const k = (r + y) * N + c + x; if (k < 32) lo |= 1 << k; else hi |= 1 << (k - 32); } }));
    pos.push([lo >>> 0, hi >>> 0, r, c]);
  }
  const pl = new Uint32Array(pos.length * 2); pos.forEach((p, j) => { pl[2 * j] = p[0]; pl[2 * j + 1] = p[1]; });
  return { h, w, cells, pos, pl, n: pos.length, byRC: new Map(pos.map((p) => [p[2] * N + p[3], p])) };
});
export const mkRng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const COL = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => (0x01010101 << c) >>> 0);
// какие клетки сгорают (полные строки и столбцы) и сколько линий
// без выделения памяти: число линий — результат, маски сгорающих клеток — в FL/FH (так в 3–4 раза быстрее)
let FL = 0, FH = 0;
const ROWM = [255, 65280, 16711680, 4278190080];
function full(lo, hi) {
  let clo = 0, chi = 0, cnt = 0;
  for (let r = 0; r < 4; r++) { const m = ROWM[r]; if (((lo & m) >>> 0) === m) { clo |= m; cnt++; } if (((hi & m) >>> 0) === m) { chi |= m; cnt++; } }
  const both = lo & hi, cb = both & (both >>> 8) & (both >>> 16) & (both >>> 24) & 255; // биты полных столбцов
  if (cb) for (let c = 0; c < 8; c++) if (cb & (1 << c)) { clo |= COL[c]; chi |= COL[c]; cnt++; }
  FL = clo >>> 0; FH = chi >>> 0; return cnt;
}
const pop = (x) => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24; };
function solvable(lo, hi, list) {
  if (!list.length) return true;
  for (let i = 0; i < list.length; i++) {
    const rest = list.filter((_, j) => j !== i);
    const pl = SH[list[i]].pl;
    for (let j = 0; j < pl.length; j += 2) { const ml = pl[j], mh = pl[j + 1]; if (!(lo & ml) && !(hi & mh)) {
      const a = (lo | ml) >>> 0, b = (hi | mh) >>> 0; full(a, b);
      if (solvable((a & ~FL) >>> 0, (b & ~FH) >>> 0, rest)) return true;
    } }
  }
  return false;
}
const rnd = (R) => { const s = Math.floor(R() * SHAPES.length); Math.floor(R() * NC); return s; };
function fairTray(lo, hi, R) {
  for (let t = 0; t < 40; t++) { const set = [rnd(R), rnd(R), rnd(R)]; if (solvable(lo, hi, set)) return set; }
  let a = lo, b = hi; const out = [];
  for (let k = 0; k < 3; k++) {
    let p, spot = null;
    for (let t = 0; t < 60 && !spot; t++) { p = rnd(R); for (const q of SH[p].pos) if (!(a & q[0]) && !(b & q[1])) { spot = q; break; } }
    if (!spot) { p = 0; for (const q of SH[0].pos) if (!(a & q[0]) && !(b & q[1])) { spot = q; break; } }
    if (spot) { const x = (a | spot[0]) >>> 0, y = (b | spot[1]) >>> 0; full(x, y); a = (x & ~FL) >>> 0; b = (y & ~FH) >>> 0; }
    out.push(p);
  }
  return out;
}
function helperTray(lo, hi, R) {
  const fill = (pop(lo) + pop(hi)) / (N * N);
  const w = SH.map((s) => {
    let any = false, line = false;
    const pl = s.pl;
    for (let j = 0; j < pl.length; j += 2) { const ml = pl[j], mh = pl[j + 1]; if (!(lo & ml) && !(hi & mh)) { any = true; if (full((lo | ml) >>> 0, (hi | mh) >>> 0) > 0) { line = true; break; } } }
    let x = 1; if (line) x *= 2.5; if (fill > 0.5 && s.cells <= 3) x *= 2; if (!any) x *= 0.3; return x;
  });
  const tot = w.reduce((a, b) => a + b, 0);
  const pick = () => { let u = R() * tot; for (let i = 0; i < w.length; i++) { u -= w[i]; if (u <= 0) { Math.floor(R() * NC); return i; } } return rnd(R); };
  for (let t = 0; t < 40; t++) { const set = [pick(), pick(), pick()]; if (solvable(lo, hi, set)) return set; }
  return fairTray(lo, hi, R);
}
// Партия по шагам (для повтора и для тестов): play(слот, строка·8+столбец) → false, если такой ход невозможен
/* Кирка (20.12.2026): даётся за 500 и 5000 очков (PICK_AT — как в index.html), разбивает одну занятую клетку.
   Ход кирки в mv: 192 + номер клетки. Партия считается законченной, только если ходов нет и кирка не может помочь. */
export const PICK_AT = [500, 5000];
export function newGame(seed, opt = {}) {
  const R = mkRng(seed), PK = !!opt.pick;
  const g = { lo: 0, hi: 0, tray: [rnd(R), rnd(R), rnd(R)], score: 0, combo: 0, lines: 0, maxCombo: 0, moves: 0, pk: 0, pe: 0 };
  g.play = (i, rc) => {
    if (!(i >= 0 && i <= 2) || g.tray[i] == null) return false;
    const s = SH[g.tray[i]], q = s.byRC.get(rc);
    if (!q || (g.lo & q[0]) || (g.hi & q[1])) return false;
    g.moves++; g.lo = (g.lo | q[0]) >>> 0; g.hi = (g.hi | q[1]) >>> 0; g.tray[i] = null;
    const cnt = full(g.lo, g.hi); let gain = s.cells;
    if (cnt) { g.combo++; g.lines += cnt; if (g.combo > g.maxCombo) g.maxCombo = g.combo; gain += cnt * cnt * 10 * g.combo; g.lo = (g.lo & ~FL) >>> 0; g.hi = (g.hi & ~FH) >>> 0; } else g.combo = 0;
    g.score += gain;
    if (PK) while (g.pe < PICK_AT.length && g.score >= PICK_AT[g.pe]) { g.pe++; g.pk++; }
    if (g.tray.every((x) => x == null)) g.tray = helperTray(g.lo, g.hi, R);
    return true;
  };
  g.peek = (i, rc) => { const p = g.tray[i], q = p == null ? null : SH[p].byRC.get(rc); return !q || (g.lo & q[0]) || (g.hi & q[1]) ? -1 : full((g.lo | q[0]) >>> 0, (g.hi | q[1]) >>> 0); };
  g.legal = () => { const out = []; g.tray.forEach((p, i) => { if (p != null) for (const q of SH[p].pos) if (!(g.lo & q[0]) && !(g.hi & q[1])) out.push([i, q[2] * N + q[3]]); }); return out; };
  g.pick = (k) => {
    if (!PK || g.pk < 1 || !(k >= 0 && k < 64)) return false;
    if (k < 32) { if (!((g.lo >>> k) & 1)) return false; g.lo = (g.lo & ~(1 << k)) >>> 0; } else { if (!((g.hi >>> (k - 32)) & 1)) return false; g.hi = (g.hi & ~(1 << (k - 32))) >>> 0; }
    g.pk--; return true;
  };
  // может ли кирка спасти, когда ходов нет: разбить 1 клетку (или 2, если кирок 2+) так, чтобы встала хоть одна фигура
  g.canSave = () => {
    if (!PK || g.pk < 1) return false;
    const f = []; for (let k = 0; k < 64; k++) if (k < 32 ? (g.lo >>> k) & 1 : (g.hi >>> (k - 32)) & 1) f.push(k);
    const bit = (k) => (k < 32 ? [(1 << k) >>> 0, 0] : [0, (1 << (k - 32)) >>> 0]);
    const lo0 = g.lo, hi0 = g.hi; let ok = false;
    const test = (ml, mh) => { g.lo = (lo0 & ~ml) >>> 0; g.hi = (hi0 & ~mh) >>> 0; const r = g.legal().length > 0; g.lo = lo0; g.hi = hi0; return r; };
    for (const a of f) { const [l, h] = bit(a); if (test(l, h)) return true; }
    if (g.pk > 1) for (let x = 0; x < f.length && !ok; x++) for (let y = x + 1; y < f.length; y++) { const [l1, h1] = bit(f[x]), [l2, h2] = bit(f[y]); if (test(l1 | l2, h1 | h2)) return true; }
    return false;
  };
  g.board = () => { let b = ""; for (let k = 0; k < 64; k++) b += (k < 32 ? (g.lo >>> k) & 1 : (g.hi >>> (k - 32)) & 1); return b; };
  return g;
}
// mv — строка ходов: по 2 символа (base36) на ход, значение = слот·64 + строка·8 + столбец (или 192 + клетка — удар кирки)
export function replay(seed, mv, opt = {}) {
  if (typeof mv !== "string" || mv.length % 2 || !/^[0-9a-z]*$/.test(mv)) return { ok: false, why: "format" };
  const g = newGame(seed, opt);
  for (let k = 0; k < mv.length; k += 2) {
    const v = parseInt(mv.slice(k, k + 2), 36);
    if (v >= 192) { if (!g.pick(v - 192)) return { ok: false, why: "pick", at: g.moves }; continue; }
    if (!g.play((v / 64) | 0, v % 64)) return { ok: false, why: "move", at: g.moves };
  }
  const over = !g.legal().length && !g.canSave();
  return { ok: true, score: g.score, lines: g.lines, maxCombo: g.maxCombo, moves: g.moves, over, board: g.board() };
}
