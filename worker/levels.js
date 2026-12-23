/* Проверка уровней экспедиции на сервере (награды за звёзды, 23.12.2026).
   Игра присылает зерно фигур и список ходов победы, сервер сам проходит уровень и считает звёзды.
   Логика — ТОЧНАЯ копия index.html (simClear / solvable / helperTray / fairTray / lvMove), поле — битами.
   LEVELS — по версиям набора (LV_VER в index.html): поменял карты или ходы → добавь сюда новую версию, старую оставь.
   Совпадение с игрой проверяет tests/levels_replay.js. */
import { SH, full, pop, rnd, FL, FH, mkRng } from "./replay.js";
export const LEVELS = { 3: [
['o',0,'........ ........ ........ ........ ........ ........ ..#g##.# #.##g#..',16,9,11],
['l',4,'........ ........ ........ ........ ........ ........ ........ ........',16,4,5],
['o',0,'........ ........ ........ ........ ........ #.g###.. ..###g## ##g#.##.',13,6,9],
['l',6,'##....## #......# ........ ........ ........ ........ #......# ##....##',17,3,4],
['r',0,'........ ........ ........ ........ ........ ##r..r## ........ ##r..r##',20,4,9],
['l',7,'........ ..#rr#.. ........ ........ ........ ........ ..#rr#.. ........',22,5,6],
['or',0,'........ ........ ........ ........ #......# ##g..r## ##r..g## ##d..###',17,3,7],
['r',0,'........ #r....r# ........ ...##... ...##... ........ #r....r# ........',28,2,9],
['r',0,'........ #r#..#r# ........ ...rrr.. ...rbr.. ...rrr.. ........ ........',22,5,11],
['o',0,'#g.##.g# ........ .#g..g#. ..#bb#.. .##..##. .#d..d#. ........ #d.##.d#',26,6,12],
['l',10,'##....## #br..rb# .r....r. ........ ........ .r....r. #br..rb# ##....##',25,2,4],
['or',0,'#..##..# #g....g# ...rr... ##.bb.## #..dd..# ...rr... #g....g# #..##..#',22,3,9],
['r',0,'.rr..... #rb...r# ........ ...##... ...##... ........ #r...br# .....rr.',28,6,13],
['o',0,'........ .d#..#d. ##r..r## .#gbbg#. .#g..g#. ##r..r## .d#..#d. ........',28,5,13],
['l',12,'##....## #r....r# ........ ..rbbr.. ..rbbr.. ........ #r....r# ##....##',28,3,5],
['or',0,'........ #g#..#g# ##r..r## ...dd... ..dbbd.. ##r..r## #g#..#g# ........',20,2,7],
['o',0,'g#r..r#g ........ .#.gg.#. #..bb..# #..dd..# .#.gg.#. ........ g#r..r#g',26,6,12],
['r',0,'rr#..#r# #b....r# ........ ...##... ...##... ........ #r....b# #r#..#rr',22,4,9],
['or',0,'#d#..#d# #g....g# ##r..r## ..gbbg.. ..g##g.. ##r..r## #g....g# #d#..#d#',26,5,10],
['or',0,'g##..##g #dr..rd# ##g..g## #..bb..# #..dd..# ##g..g## #dr..rd# g##..##g',24,1,8],
['l',6,'........ ........ ........ ........ ........ #......# ##....## ##....##',19,4,5,{f:[4,6,2]}],
['o',0,'##.d.#.. ........ .....#d# ........ ...d#... #d#..... ........ ..#.d.##',26,4,12,{f:[4,6,3]}],
['r',8,'........ ........ ........ ........ r......r #......# ##r..r## ##....##',23,4,7,{f:[3,5,3]}],
['or',0,'#d....## ........ ..rb.d.. ......#. .#...... ..d.br.. ........ ##....d#',31,5,14,{f:[4,6,3]}],
['l',9,'##....## #b....b# r......r ........ ........ r......r #b....b# ##....##',25,2,5,{f:[3,5,2]}],
['or',0,'#d#..#d# #r....r# ........ ..dbbd.. ..rbbr.. ........ #r....r# #d#..#d#',17,2,7,{f:[3,4,4]}],
['o',0,'........ .#d..#f. ........ ........ ........ #f....#d ##....## #d#..###',17,5,7,{k:.8}],
['f',0,'##f..... ......#f ........ f##..... .....##f ........ f#...... .....f##',28,7,12,{k:.84}],
['o',0,'##d..#.. ........ .d##.... ...f..#. .#..f... ....##d. ........ ..#..d##',28,6,11,{k:.88}],
['or',0,'........ #d....d# ##f..### ..rbbr.. ..rbbr.. ###..f## #d....d# ........',13,1,4,{k:.9}],
['of',0,'f##....d ........ ...##.d. #....f.. ..f....# .d.##... ........ d....##f',32,7,12,{k:.92}],
['l',12,'##....## #f....r# ........ ..rbbr.. ..rbbr.. ........ #r....f# ##....##',31,2,5,{k:.92}],
['or',0,'##d...#. ......df ###..r.. d.....## ##.....d ..r..### fd...... .#...d##',38,5,10,{k:.93}],
['f',0,'##...f.. ........ f#.....# ........ ........ #.....#f ........ ..f...##',25,5,10,{k:.88,f:[4,6,2]}],
['o',0,'##.d..#. ........ .....f## d##..... .....##d ##f..... ........ .#..d.##',37,6,16,{k:.9,f:[4,6,3]}],
['r',12,'rr....rr r#f..#br ........ ........ ........ ........ rb#..f#r rr....rr',18,2,3,{k:.9,f:[3,5,3]}],
['of',0,'##d..#f. ........ ..r.bd.. ......## ##...... ..db.r.. ........ .f#..d##',34,5,15,{k:.92,f:[3,5,3]}],
['l',11,'##f..### #br..rb# ........ #......# #......# ........ #br..rb# ###..f##',30,2,5,{k:.92,f:[3,5,3]}],
['or',0,'##.d..#f ........ ...br... d#....## ##....#d ...rb... ........ f#..d.##',33,6,17,{k:.93,f:[3,5,3]}],
['h',16,'##....## #b....#r ........ ........ ........ ........ r#....b# ##....##',26,1,4,{f:[3,4,3]}]
] };
const NINE = Array.from({ length: 64 }, (_, k) => { let lo = 0, hi = 0; const r = k >> 3, c = k & 7;
  for (let y = Math.max(0, r - 1); y <= Math.min(7, r + 1); y++) for (let x = Math.max(0, c - 1); x <= Math.min(7, c + 1); x++) { const j = y * 8 + x; if (j < 32) lo |= 1 << j; else hi |= 1 << (j - 32); }
  return [lo >>> 0, hi >>> 0]; });
/* поле: [блоки lo, hi, целые камни lo, hi, бочки lo, hi]. Поставить фигуру и убрать линии; cnt — сколько линий.
   Линия: камень трескается (клетка остаётся), бочка сносит 3×3 и поджигает соседние бочки. */
function put(b, ml, mh) {
  let lo = (b[0] | ml) >>> 0, hi = (b[1] | mh) >>> 0; const n = full(lo, hi);
  if (!n) return [lo, hi, b[2], b[3], b[4], b[5], 0];
  const dl = FL, dh = FH; let [, , sl, sh, bl, bh] = b;
  lo &= ~(dl & ~sl); hi &= ~(dh & ~sh); let ql = bl & dl, qh = bh & dh;
  sl &= ~dl; sh &= ~dh; bl &= ~ql; bh &= ~qh;
  while (ql | qh) { let k; if (ql) { k = 31 - Math.clz32(ql); ql &= ~(1 << k); } else { k = 63 - Math.clz32(qh); qh &= ~(1 << (k - 32)); }
    const [nl, nh] = NINE[k]; ql |= bl & nl; qh |= bh & nh; lo &= ~nl; hi &= ~nh; sl &= ~nl; sh &= ~nh; bl &= ~nl; bh &= ~nh; }
  return [lo >>> 0, hi >>> 0, sl >>> 0, sh >>> 0, bl >>> 0, bh >>> 0, n];
}
function solvable(b, list) {
  if (!list.length) return true;
  for (let i = 0; i < list.length; i++) { const pl = SH[list[i]].pl, rest = list.filter((_, j) => j !== i);
    for (let j = 0; j < pl.length; j += 2) if (!(b[0] & pl[j]) && !(b[1] & pl[j + 1])) { if (!rest.length || solvable(put(b, pl[j], pl[j + 1]), rest)) return true; } }
  return false;
}
function fairTray(b, R) {
  for (let t = 0; t < 40; t++) { const set = [rnd(R), rnd(R), rnd(R)]; if (solvable(b, set)) return set; }
  let h = b; const out = [], find = (p) => SH[p].pos.find((q) => !(h[0] & q[0]) && !(h[1] & q[1]));
  for (let k = 0; k < 3; k++) { let p, spot = null; for (let t = 0; t < 60 && !spot; t++) { p = rnd(R); spot = find(p); } if (!spot) { p = 0; spot = find(0); } if (spot) h = put(h, spot[0], spot[1]); out.push(p); }
  return out;
}
// каждой фигуре должно быть место сразу (в первой раздаче — не меньше 5 мест), как в index.html (LV_ROOM)
function helperTray(b, R, first) {
  const [lo, hi] = b, fill = (pop(lo) + pop(hi)) / 64;
  const w = SH.map((s) => { let any = false, line = false; const pl = s.pl;
    for (let j = 0; j < pl.length && !line; j += 2) if (!(lo & pl[j]) && !(hi & pl[j + 1])) { any = true; line = full((lo | pl[j]) >>> 0, (hi | pl[j + 1]) >>> 0) > 0; }
    let x = 1; if (line) x *= 2.5; if (fill > 0.5 && s.cells <= 3) x *= 2; if (!any) x *= 0.3; return x; });
  const tot = w.reduce((a, c) => a + c, 0), pick = () => { let u = R() * tot; for (let i = 0; i < w.length; i++) { u -= w[i]; if (u <= 0) { R(); return i; } } return rnd(R); };
  const need = first ? 5 : 1, room = SH.map((s) => { let k = 0; for (let j = 0; j < s.pl.length; j += 2) if (!(lo & s.pl[j]) && !(hi & s.pl[j + 1])) k++; return k; }); let spare = null, sr = -1;
  for (let t = 0; t < 40; t++) { const set = [pick(), pick(), pick()], m = Math.min(...set.map((p) => room[p])), q = m >= need ? 2 : m ? 1 : 0; if (q <= sr || !solvable(b, set)) continue; if (q === 2) return set; spare = set; sr = q; }
  return spare || fairTray(b, R);
}
/* пройти уровень n версии v по ходам mv (как в replay.js: слот·64 + строка·8 + столбец, 2 символа base36).
   Возвращает звёзды 1–3, если уровень честно пройден ровно последним ходом, иначе 0. */
export function levelStars(v, n, seed, mv) {
  const D = Object.prototype.hasOwnProperty.call(LEVELS, v) && LEVELS[v][n - 1];
  if (!D || !Number.isInteger(seed) || seed < 0 || seed > 4294967295 || typeof mv !== "string" || !mv || mv.length % 2 || mv.length > D[3] * 2 || !/^[0-9a-z]+$/.test(mv)) return 0;
  const [type, goalLines, map, limit, s2, s3] = D, m = map.replace(/\s/g, "");
  const E = D[6] || {}, goal = type.slice(-1);
  const mask = (re) => { let lo = 0, hi = 0; for (let k = 0; k < 64; k++) if (re.test(m[k])) { if (k < 32) lo |= 1 << k; else hi |= 1 << (k - 32); } return [lo >>> 0, hi >>> 0]; };
  const ore = mask(/[gd]/), lamp = mask(/f/), st = mask(/r/), rocks = goal === "r" && goalLines ? goalLines : pop(st[0]) + pop(st[1]); let b = [...mask(/[^.]/), ...st, ...mask(/b/), 0], lines = 0, tray; const R = mkRng(seed);
  // пройдено: собрана вся руда, зажжены фонари и/или разбито сколько нужно камней (отбитые блоком при обвале тоже считаются). Клетка цели освободилась — дальше её может занять обычный блок, поэтому помним остаток
  let ol = ore[0], oh = ore[1], fl = lamp[0], fh = lamp[1], rl = st[0], rh = st[1], broke = 0, hits = 0, moves = 0;
  const won = () => (type === "l" ? lines >= goalLines : type === "h" ? hits >= goalLines : !(type.includes("o") && (ol | oh)) && !(type.includes("f") && (fl | fh)) && !(type.includes("r") && broke < rocks));
  // обвал (слой 2): за 2 хода — метки на случайных пустых клетках, потом камни; как lvMarks / lvFall в игре
  const F = E.f, R2 = mkRng((seed ^ 0x5bd1e995) >>> 0), fallIn = (k) => (k < F[0] ? F[0] - k : F[1] - ((k - F[0]) % F[1])); let mk = [];
  const has = (k) => (k < 32 ? b[0] >>> k : b[1] >>> (k - 32)) & 1;
  const marks = () => { if (!F || mk.length || fallIn(moves) !== 2) return; const e = []; for (let k = 0; k < 64; k++) if (!has(k)) e.push(k); for (let i = 0; i < F[2] && e.length; i++) mk.push(e.splice(Math.floor(R2() * e.length), 1)[0]); };
  const fall = () => { for (const k of mk) { const w = k < 32 ? 0 : 1, bit = (1 << (k & 31)) >>> 0;
    if (has(k)) { b[w] = (b[w] & ~bit) >>> 0; b[w + 2] = (b[w + 2] & ~bit) >>> 0; b[w + 4] = (b[w + 4] & ~bit) >>> 0; if (w) { oh &= ~bit; fh &= ~bit; rh &= ~bit; } else { ol &= ~bit; fl &= ~bit; rl &= ~bit; } broke++; continue; }
    if (full(w ? b[0] : (b[0] | bit) >>> 0, w ? (b[1] | bit) >>> 0 : b[1]) > 0) continue; // закрыл бы линию — рассыпался
    b[w] = (b[w] | bit) >>> 0; b[w + 2] = (b[w + 2] | bit) >>> 0; if (w) rh = (rh | bit) >>> 0; else rl = (rl | bit) >>> 0; } mk = []; };
  marks();
  tray = helperTray(b, R, true);
  for (let i = 0; i < mv.length; i += 2) {
    if (won()) return 0;
    const x = parseInt(mv.slice(i, i + 2), 36), slot = x >> 6; if (slot > 2 || tray[slot] == null) return 0;
    const q = SH[tray[slot]].byRC.get(x & 63); if (!q || (b[0] & q[0]) || (b[1] & q[1])) return 0;
    const nb = pop(b[4]) + pop(b[5]); b = put(b, q[0], q[1]); lines += b[6]; hits += b[6] + 3 * (nb - pop(b[4]) - pop(b[5])); tray[slot] = null; moves++;
    broke += pop((rl & ~b[0]) >>> 0) + pop((rh & ~b[1]) >>> 0); ol &= b[0]; oh &= b[1]; fl &= b[0]; fh &= b[1]; rl &= b[0]; rh &= b[1];
    if (F && !won() && moves < limit) { if (mk.length && fallIn(moves - 1) === 1) fall(); marks(); }
    if (tray.every((p) => p == null) && !won()) tray = helperTray(b, R);
  }
  const left = limit - mv.length / 2;
  return won() ? (left >= s3 ? 3 : left >= s2 ? 2 : 1) : 0;
}
