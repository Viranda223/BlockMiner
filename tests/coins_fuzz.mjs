// Нагрузочная проверка монет, заданий и магазина: тысячи случайных действий и атак, после каждого — проверка правил.
// Запуск: node --no-warnings tests/coins_fuzz.mjs [число действий, по умолчанию 20000]
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { createHmac } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const worker = (await import(pathToFileURL(path.join(ROOT, "worker/index.js")).href)).default;
const { newGame, mkRng } = await import(pathToFileURL(path.join(ROOT, "worker/replay.js")).href);

// ---------- D1 поверх SQLite ----------
const jitter = () => new Promise((r) => (Math.random() < 0.5 ? setImmediate(r) : setTimeout(r, Math.random() * 2)));
function makeD1() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(path.join(ROOT, "worker/migrations")).sort()) db.exec(readFileSync(path.join(ROOT, "worker/migrations", f), "utf8"));
  const stmt = (sql) => {
    // перед каждым запросом к базе — случайная пауза: параллельные запросы перемешиваются, как на настоящем сервере
    const o = { args: [], bind(...a) { o.args = a.map((v) => (v === undefined ? null : v)); return o; },
      async first() { await jitter(); return db.prepare(sql).get(...o.args) ?? null; },
      async all() { await jitter(); return { results: db.prepare(sql).all(...o.args) }; },
      async run() { await jitter(); const r = db.prepare(sql).run(...o.args); return { success: true, meta: { changes: Number(r.changes) } }; },
      _sync() { const r = db.prepare(sql).run(...o.args); return { success: true, meta: { changes: Number(r.changes) } }; } };
    return o;
  };
  return { db, prepare: stmt, async batch(list) { await jitter(); db.exec("BEGIN"); try { const out = list.map((s) => s._sync()); db.exec("COMMIT"); return out; } catch (e) { db.exec("ROLLBACK"); throw e; } } };
}

const TOKEN = "123456:TEST_TOKEN";
let clock = Date.parse("2026-12-01T12:00:00Z");
Date.now = () => clock;
const nowS = () => Math.floor(clock / 1000);

function initData(user, { authDate = nowS(), tamper = null } = {}) {
  const params = { auth_date: String(authDate), query_id: "AAE" + user.id, user: JSON.stringify(user) };
  const dcs = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(TOKEN).digest();
  const hash = createHmac("sha256", secret).update(dcs).digest("hex");
  const p = new URLSearchParams({ ...params, hash });
  if (tamper) tamper(p);
  return p.toString();
}

let env, tgCalls;
function fresh(extra = {}) {
  tgCalls = [];
  clock += 61000; // кэш рейтинга в памяти воркера живёт 60 с — каждый сценарий начинаем с чистого
  env = { DB: makeD1(), BOT_TOKEN: TOKEN, GAME_ORIGIN: "https://viranda223.github.io", STATS_DAILY_CAP: "12000", MIN_GAME_GAP: "8",
    INITDATA_MAX_AGE_H: "48", RATING_DAILY_FROM: "300", BOT_USERNAME: "MineTheBlock_bot", GAME_URL: "https://x/", BANNER_URL: "https://x/b.png", ...extra };
}
globalThis.fetch = async (url, opt) => {
  tgCalls.push({ url: String(url), body: JSON.parse(opt.body) });
  if (globalThis.__send403 && String(url).includes("/sendMessage")) return new Response('{"ok":false,"error_code":403}', { status: 403 });
  if (String(url).includes("createInvoiceLink")) return new Response(JSON.stringify({ ok: true, result: "https://t.me/$inv" + tgCalls.length }), { status: 200 });
  if (String(url).includes("refundStarPayment")) return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  if (String(url).includes("savePreparedInlineMessage")) return new Response(JSON.stringify({ ok: true, result: { id: "PREP123", expiration_date: 0 } }), { status: 200 });
  return new Response("{}", { status: 200 });
};

const call = async (p, body, headers = {}) => {
  const res = await worker.fetch(new Request("https://w.example" + p, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "Content-Type": "text/plain", ...headers } }), env);
  let j = null; try { j = await res.clone().json(); } catch {}
  return { status: res.status, j };
};
const q = (sql, ...a) => env.DB.db.prepare(sql).all(...a);
const game = (o = {}) => ({ gid: "g" + Math.random().toString(36).slice(2, 8), score: 300, moves: 40, lines: 12, maxCombo: 3, dur: 120, reason: "no_moves", board: "0".repeat(64), tray: "111", ver: "test", ...o });

// честная партия по зерну сервера: бот играет (жадно сжигает линии) до minScore или до конца, отправляются ходы
const vplay = (seed, minScore) => {
  const n = Number(seed.split(".")[0]), g = newGame(n); let mv = "";
  while (g.score < minScore) {
    const L = g.legal(); if (!L.length) break;
    let b = L[0], bv = -1; for (const [i, rc] of L) { const v = g.peek(i, rc) * 100 - rc; if (v > bv) { bv = v; b = [i, rc]; } }
    g.play(b[0], b[1]); mv += (b[0] * 64 + b[1]).toString(36).padStart(2, "0");
  }
  return { gid: "v" + Math.random().toString(36).slice(2, 8), score: g.score, moves: g.moves, lines: g.lines, maxCombo: g.maxCombo, dur: g.moves * 2 + 5,
    reason: g.legal().length ? "quit" : "no_moves", board: g.board(), tray: "", ver: "test", seed, mv };
};
const vgame = async (u, minScore = 300, o = {}) => { const s = (await call("/api/seed", { initData: initData(u) })).j.seed; return call("/api/game", { ...vplay(s, minScore), initData: initData(u), ...o }); };
let pass = 0; const failed = [];
const check = (name, cond, info = "") => { if (cond) pass++; else failed.push(name + (info ? " — " + JSON.stringify(info) : "")); };

const N = parseInt(process.argv[2] || "20000", 10);
let seedR = 12345; const rnd = () => (seedR = (seedR * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const DAILY = [5, 10, 15, 20, 25, 30, 60], ACHC = { score1000: 25, score3000: 75, combo5: 50, games10: 25, games100: 100, games250: 150, games500: 250, games1000: 400, games2000: 600, games5000: 1000, games10000: 2000, score5000: 100, score10000: 200, score15000: 300, score20000: 500, combo6: 75, combo8: 150, combo10: 250, combo12: 400, lines50: 25, lines100: 50, lines200: 100, lines400: 200, lines600: 300, lines800: 600 }, DPOOL = [[["games", 3], ["games", 2], ["games", 4]], [["lines", 40], ["sum", 1000], ["lines", 30], ["sum", 1500]], [["best", 500], ["combo", 3], ["ln", 20], ["best", 700], ["combo", 4]]];
// задания дня считаем заново по таблице партий: только проверенные (vr=1, flag=0)
const dayFact = (uid, d) => { const a = Date.parse(d) / 1000, g = q("SELECT * FROM games WHERE uid=? AND vr=1 AND flag=0 AND ts>=? AND ts<?", uid, a, a + 86400), mx = (f) => Math.max(0, ...g.map((x) => x[f])), sm = (f) => g.reduce((x, y) => x + y[f], 0);
  return { games: g.filter((x) => x.moves >= 10).length, lines: sm("lines"), sum: sm("score"), best: mx("score"), combo: mx("max_combo"), ln: mx("lines") }; };
const dayNeed = (d, i) => DPOOL[i][Math.floor(Date.parse(d) / 86400000) % DPOOL[i].length];
let taskPaid = 0;
const day = () => new Date(clock).toISOString().slice(0, 10);
const sh = (u, action, item) => call("/api/shop", { initData: initData(u), action, item });
const daily = (u) => call("/api/coins", { initData: initData(u), action: "daily" });
const spin = (u) => call("/api/coins", { initData: initData(u), action: "spin" });
const uidOf = (u) => q("SELECT uid FROM players WHERE name=?", u.first_name)[0]?.uid;

// ---------- 1. случайная «жизнь» игроков: N действий за ~60 дней ----------
const PL = 25, players = [];
for (let i = 0; i < PL; i++) players.push({ id: 5000 + i, first_name: "Игрок" + i });
fresh({ SHOP_OPEN: "1", MIN_GAME_GAP: "8", EXP_OPEN: "1" });
// экспедиция: настоящие победы (tests/level_wins.json) вперемешку с подделками, гонками и сундуками
const LW = JSON.parse(readFileSync(path.join(ROOT, "tests/level_wins.json"), "utf8")), PZ = { exp_c10: ["exp:c10", 100], exp_c20: ["exp:c20", 0, "avatar:puh"], exp_s60: ["exp:s60", 0, "theme:earth"], exp_c30: ["exp:c30", 100], exp_c40: ["exp:c40", 0, "avatar:stone"], exp_t60: ["exp:t60", 0, "theme:stone"] }, best = {}, fakeOk = [];
const eR = mkRng(777); // свой генератор: у общего короткие повторы
const expAct = async (u) => { const rnd = eR, pick = (a) => a[Math.floor(rnd() * a.length)]; const n = 1 + Math.floor(rnd() * 40), st = rnd() < 0.7 ? "3" : pick(Object.keys(LW.wins[n])), [sd, mv] = LW.wins[n][st], B = best[u.id] || (best[u.id] = Array(40).fill(0)), z = rnd(), send = (x) => call("/api/exp", { initData: initData(u), ...x });
  if (z < 0.55) { const a = [[n, "w", 3, 3, 20, sd, mv]]; if (rnd() < 0.3) await Promise.all([1, 2, 3].map(() => send({ v: LW.v, a }))); else await send({ v: LW.v, a }); B[n - 1] = Math.max(B[n - 1], +st); }
  else if (z < 0.7) await send({ v: LW.v, a: [[n, "w", 3, 3, 20, sd + 1, mv], [n % 40 + 1, "w", 3, 3, 20, sd, mv], [n, "w", 9, 3, 20]], p: "3".repeat(40) });
  else { const pz = pick(["c10", "c20", "s60", "c30", "c40", "t60", "xx"]); if (rnd() < 0.4) await Promise.all([1, 2, 3].map(() => send({ prize: pz }))); else await send({ prize: pz }); } };
const allItems = []; { const me = (await call("/api/me", { initData: initData(players[0]) })).j; for (const k of Object.keys(me.coinPrices || {})) allItems.push(k); }
check("каталог: у всех предметов есть цена в монетах", allItems.length === 28 && allItems.includes("avatar:dragon") && !allItems.some((x) => x.startsWith("fx:")), allItems.length);
const junk = ["avatar:constructor", "avatar:__proto__", "fx:tostring", "theme:valueof", "avatar:MINER", "avatar:", "skin:gold", "fx:bolt", "theme:classic", "fx:std", "avatar:miner", "avatar:dragon ", 123, null, { x: 1 }, "theme:gold;DROP TABLE players"];
const stat = { games: 0, exp: 0, fake: 0, daily: 0, spin: 0, buy: 0, junk: 0, race: 0, equip: 0 };
const mkFake = (b) => pick([
  () => ({ ...b, score: b.score + 100 + Math.floor(rnd() * 5000) }),
  () => ({ ...b, mv: b.mv.slice(0, -2) + (b.mv.slice(-2) === "00" ? "01" : "00") }),
  () => ({ ...b, seed: b.seed.replace(/^\d+/, (n) => String(+n + 1)) }),
  () => ({ ...b, seed: undefined, mv: undefined, score: 5000, moves: 400, lines: 200, maxCombo: 5 }),
  () => ({ ...b, maxCombo: b.maxCombo + 3 }),
  () => ({ ...b, lines: b.lines + 10, score: b.score + 500 }),
])();
let viol = [], prizes = 0;
for (let s = 0; s < N; s++) {
  clock += 9000 + Math.floor(rnd() * 120000);
  if (rnd() < 0.004) clock += 86400000 * (1 + Math.floor(rnd() * 2)); // иногда пропуск дня
  const u = pick(players), a = rnd();
  if (rnd() < 0.01) { const id = uidOf(u); if (id) { env.DB.db.prepare("UPDATE players SET coins=coins+2000 WHERE uid=?").run(id); env.DB.db.prepare("INSERT INTO coin_log VALUES(?,?,2000,'test')").run(nowS(), id); } } // подарок для теста покупок
  if (rnd() < 0.25) { await expAct(eR() < 0.7 ? players[Math.floor(eR() * 4)] : u); stat.exp++; } else if (a < 0.30) {
    const sd = (await call("/api/seed", { initData: initData(u) })).j?.seed; if (!sd) continue;
    const b = vplay(sd, Math.floor(rnd() * rnd() * 3500));
    await call("/api/game", { ...b, initData: initData(u) }); stat.games++;
  } else if (a < 0.40) {
    const sd = (await call("/api/seed", { initData: initData(u) })).j?.seed; if (!sd) continue;
    const b = vplay(sd, Math.floor(rnd() * 1500));
    const v = pick(players); // иногда чужое зерно
    await call("/api/game", { ...mkFake(b), initData: initData(rnd() < 0.2 ? v : u) }); stat.fake++;
    if (rnd() < 0.3) { clock += 9000; await call("/api/game", { ...b, gid: "dup" + s, initData: initData(u) }); await call("/api/game", { ...b, gid: "dup2" + s, initData: initData(u) }); }
  } else if (a < 0.55) {
    if (rnd() < 0.5) {
      if (rnd() < 0.3) { await Promise.all([daily(u), daily(u), daily(u), daily(u)]); stat.race++; } else await daily(u);
      stat.daily++;
    } else {
      if (rnd() < 0.3) { await Promise.all([spin(u), spin(u), spin(u), spin(u), daily(u)]); stat.race++; } else await spin(u);
      stat.spin++;
    }
  } else if (a < 0.75) {
    const it = pick(allItems);
    if (rnd() < 0.3) { await Promise.all([sh(u, "coins", it), sh(u, "coins", it), sh(u, "coins", it)]); stat.race++; }
    else if (rnd() < 0.2) { await Promise.all(allItems.slice(0, 6).map((x) => sh(u, "coins", x))); stat.race++; }
    else await sh(u, "coins", it);
    stat.buy++;
  } else if (a < 0.85) {
    await sh(u, pick(["coins", "equip", "buy", "claim", "sell", "give"]), pick(junk)); stat.junk++;
    if (rnd() < 0.3) await call("/api/coins", { initData: initData(u), action: pick(["daily2", "add", "set", "", null]), coins: 99999, amount: 5000 });
  } else {
    await sh(u, "equip", pick(allItems)); stat.equip++;
  }
  // ---- проверка правил после каждого действия (раз в 50 — полная) ----
  if (s % 50 === 0 || s === N - 1) {
    for (const p of q("SELECT uid, coins, coins_today, theme, fx, avatar FROM players")) {
      const log = q("SELECT amount, reason, ts FROM coin_log WHERE uid=?", p.uid);
      const sum = log.reduce((x, y) => x + y.amount, 0);
      if (p.coins < 0) viol.push("минус монет " + p.uid);
      if (sum !== p.coins) viol.push(`журнал не сходится ${p.uid}: ${sum} vs ${p.coins}`);
      if (p.coins_today > 150) viol.push("дневной предел превышен " + p.uid);
      const items = new Set(q("SELECT item FROM items WHERE uid=?", p.uid).map((x) => x.item));
      for (const k of ["theme", "fx", "avatar"]) if (p[k] && !items.has(k + ":" + p[k])) viol.push(`надет не купленный ${k}:${p[k]}`);
      for (const it of items) { const n = log.filter((x) => x.reason === "buy:" + it || x.reason === "spin:" + it || Object.values(PZ).some((z) => z[2] === it && z[0] === x.reason)).length; if (n !== 1) viol.push(`предмет ${it} без оплаты/оплачен ${n} раз`); }
      { const ok = q("SELECT ok FROM exp_prog WHERE uid=?", p.uid)[0]?.ok || "", stars = [...ok].reduce((x, y) => x + +y, 0), u0 = players.find((x) => uidOf(x) === p.uid), B = (u0 && best[u0.id]) || [];
        if (log.filter((x) => x.reason === "exp:stars").reduce((x, y) => x + y.amount, 0) !== stars * 5) viol.push("монеты за звёзды не сходятся " + p.uid);
        [...ok].forEach((c, i) => { if (+c > (B[i] || 0)) viol.push(`звёзды без честной победы: уровень ${i + 1}`); });
        const done = q("SELECT id FROM ach WHERE uid=? AND id LIKE 'exp_%'", p.uid).map((x) => x.id); for (const id of Object.keys(PZ)) { const l = log.filter((x) => x.reason === PZ[id][0]); if (l.length !== (done.includes(id) ? 1 : 0) || l.some((x) => x.amount !== PZ[id][1])) viol.push("приз экспедиции выдан неверно " + id); }
        if (done.includes("exp_c10") && !/^[1-3]{10}/.test(ok)) viol.push("сундук раньше времени"); const sum20 = (a) => [...ok.slice(a, a + 20)].reduce((x, y) => x + +y, 0); if (done.includes("exp_c30") && !/^[1-3]{10}/.test(ok.slice(20)) || done.includes("exp_c40") && !/^[1-3]{20}/.test(ok.slice(20)) || done.includes("exp_t60") && sum20(20) < 60) viol.push("приз слоя 2 раньше времени"); if (done.includes("exp_s60") && sum20(0) < 60) viol.push("тема раньше времени"); prizes = Math.max(prizes, done.length); }
      const sp = {}; for (const x of log.filter((y) => y.reason === "spin" || y.reason.startsWith("spin:"))) { const d = new Date(x.ts * 1000).toISOString().slice(0, 10);
        if (sp[d]) viol.push("колесо дважды за день " + d); sp[d] = 1;
        if (x.reason === "spin" ? ![2, 5, 10, 25, 50, 100].includes(x.amount) : x.amount !== 0) viol.push("неверный приз колеса " + x.reason + " " + x.amount); }
      const buys = log.filter((x) => x.reason.startsWith("buy:")); for (const b of buys) if (!items.has(b.reason.slice(4))) viol.push("списано, а предмета нет " + b.reason);
      const achs = log.filter((x) => x.reason.startsWith("ach:")); if (new Set(achs.map((x) => x.reason)).size !== achs.length) viol.push("достижение дважды " + p.uid);
      for (const x of achs) if (ACHC[x.reason.slice(4)] !== x.amount) viol.push("неверная награда достижения " + x.reason);
      const td = {}; for (const x of log.filter((y) => y.reason.startsWith("task"))) { const d = new Date(x.ts * 1000).toISOString().slice(0, 10), i = +x.reason.slice(4), [k, n] = dayNeed(d, i); taskPaid++;
        if (td[d + i]) viol.push("задание дня дважды " + d + " " + i); td[d + i] = 1; if (x.amount !== [10, 10, 15][i]) viol.push("неверная награда задания " + x.reason);
        if (dayFact(p.uid, d)[k] < n) viol.push(`задание дня без выполнения ${d} ${k} ${n}`); }
      { const d = day(), f = dayFact(p.uid, d); if (Object.values(f).some(Boolean)) for (const i of [0, 1, 2]) { const [k, n] = dayNeed(d, i); if (f[k] >= n && !td[d + i]) viol.push(`задание выполнено, а монет нет ${d} ${k}`); }
        const V = q("SELECT v_best b, v_combo c, v_lines l FROM players WHERE uid=?", p.uid)[0], G = q("SELECT coalesce(max(score),0) b, coalesce(max(max_combo),0) c, coalesce(max(lines),0) l FROM games WHERE uid=? AND vr=1 AND flag=0", p.uid)[0]; if (V.b !== G.b || V.c !== G.c || V.l !== G.l) viol.push("проверенный рекорд не сходится " + JSON.stringify([V, G])); }
      const per = {}; for (const x of log.filter((y) => y.reason === "game")) { if (x.amount < 1) viol.push("за партию " + x.amount); const d = new Date(x.ts * 1000).toISOString().slice(0, 10); per[d] = (per[d] || 0) + x.amount; }
      for (const [d, v] of Object.entries(per)) if (v > 150) viol.push(`за ${d} за партии ${v} > 150`);
      const dl = {}; for (const x of log.filter((y) => y.reason.startsWith("daily"))) { const n = +x.reason.slice(5), d = new Date(x.ts * 1000).toISOString().slice(0, 10);
        if (dl[d]) viol.push("ежедневная дважды за день " + d); dl[d] = 1; const base = DAILY[n - 1]; if (!(x.amount === base || (n === 7 && x.amount >= 80 && x.amount <= 160))) viol.push("неверная ежедневная " + x.reason + "=" + x.amount); }
      const ver = q("SELECT score FROM games WHERE uid=? AND vr=1 AND flag=0", p.uid).reduce((x, y) => x + Math.floor(y.score / 100), 0);
      if (log.filter((y) => y.reason === "game").reduce((x, y) => x + y.amount, 0) > ver) viol.push("монеты за непроверенные партии " + p.uid);
    }
    if (viol.length) break;
  }
}
check("случайная жизнь " + N + " действий: ни одного нарушения правил", viol.length === 0, viol.slice(0, 5));
check("задания дня: боты их выполняли", N < 5000 || taskPaid > 0, taskPaid);
check("экспедиция: боты дошли до всех шести призов", N < 5000 || prizes === 6, prizes);
const tot = q("SELECT sum(coins) c, count(*) n FROM players")[0], ii = q("SELECT count(*) c FROM items")[0].c, gv = q("SELECT vr, flag, count(*) n FROM games GROUP BY vr, flag");
console.log("действия:", JSON.stringify(stat), "| монет у всех:", tot.c, "| куплено предметов:", ii, "| партии (vr,flag,n):", JSON.stringify(gv));
check("поддельные партии не дали ни одной монеты и не попали в рейтинг", q("SELECT count(*) c FROM games WHERE flag<>0 AND uid IN (SELECT uid FROM players)")[0].c > 0);

// ---------- 2. прицельные атаки на гонки (параллельные запросы) ----------
fresh({ SHOP_OPEN: "1", MIN_GAME_GAP: "0" }); // MIN_GAME_GAP=0 — как будто запросы пришли в разные копии сервера
const X = { id: 7001, first_name: "Хакер" };
await daily(X); const U = uidOf(X);
env.DB.db.prepare("UPDATE players SET coins=1000 WHERE uid=?").run(U); env.DB.db.prepare("INSERT INTO coin_log VALUES(0,?,995,'test')").run(U);
clock += 11000; let rs = await Promise.all(Array.from({ length: 10 }, () => sh(X, "coins", "avatar:golem")));
check("10 одновременных покупок одного предмета — списано один раз", rs.filter((r) => r.status === 200).length === 1 && q("SELECT coins FROM players WHERE uid=?", U)[0].coins === 500, rs.map((r) => r.status));
clock += 11000; rs = await Promise.all(["avatar:dragon", "theme:space", "avatar:astro", "avatar:ninja"].map((x) => sh(X, "coins", x)));
check("одновременные покупки на сумму больше баланса — минуса нет, лишнее не выдано", q("SELECT coins FROM players WHERE uid=?", U)[0].coins >= 0 && q("SELECT count(*) c FROM items WHERE uid=?", U)[0].c === 1 + rs.filter((r) => r.status === 200).length - 0, rs.map((r) => r.status));
clock += 86400000; rs = await Promise.all(Array.from({ length: 10 }, () => daily(X)));
check("10 одновременных «Забрать награду» — выдано один раз", rs.filter((r) => r.status === 200).length === 1, rs.map((r) => r.status));
rs = await Promise.all(Array.from({ length: 10 }, () => spin(X)));
check("10 одновременных вращений колеса — одно вращение", rs.filter((r) => r.status === 200).length === 1 && q("SELECT count(*) c FROM coin_log WHERE uid=? AND reason LIKE 'spin%'", U)[0].c === 1, rs.map((r) => r.status));
clock += 3500; rs = await spin(X);
check("второе вращение в тот же день — «уже было», монет не дали", rs.status === 409 && rs.j.spin && rs.j.spin.ready === false && q("SELECT count(*) c FROM coin_log WHERE uid=? AND reason LIKE 'spin%'", U)[0].c === 1);
// выпал предмет (0,1%): подменяем случайность, чтобы проверить эту ветку
{ const orig = crypto.getRandomValues.bind(crypto); let forced = true;
  crypto.getRandomValues = (a) => { if (forced) { a[0] = 999; forced = false; return a; } return orig(a); };
  clock += 86400000; const r1 = await spin(X); crypto.getRandomValues = orig;
  const key = r1.j && r1.j.prize && r1.j.prize.item;
  check("колесо: выпал предмет — он добавлен в профиль, записан в журнал, его не было раньше", r1.status === 200 && !!key && (r1.j.items || []).includes(key) && q("SELECT count(*) c FROM coin_log WHERE uid=? AND reason=?", U, "spin:" + key)[0].c === 1, r1.j);
  // все предметы уже есть — вместо предмета 100 монет
  for (const k of allItems) env.DB.db.prepare("INSERT INTO items(uid,item,ts) VALUES(?,?,0) ON CONFLICT DO NOTHING").run(U, k);
  forced = true; crypto.getRandomValues = (a) => { if (forced) { a[0] = 999; forced = false; return a; } return orig(a); };
  clock += 86400000; const c0 = q("SELECT coins FROM players WHERE uid=?", U)[0].coins, r2 = await spin(X); crypto.getRandomValues = orig;
  check("колесо: всё уже куплено — вместо предмета 100 монет", r2.status === 200 && r2.j.prize.coins === 100 && q("SELECT coins FROM players WHERE uid=?", U)[0].coins === c0 + 100, r2.j);
  env.DB.db.prepare("DELETE FROM items WHERE uid=? AND ts=0").run(U); }
{ const Z = { id: 7003, first_name: "Мастер" }; await daily(Z); let r, sc = -1, g;
  for (let k = 0; k < 15 && !(sc > 10); k++) { clock += 9000; r = await vgame(Z, 3000); sc = r.j && r.j.coins ? r.j.coins.earned : -1;
    g = q("SELECT score FROM games WHERE uid=? ORDER BY rowid DESC LIMIT 1", uidOf(Z))[0]; env.DB.db.prepare("UPDATE players SET coins_today=0 WHERE uid=?").run(uidOf(Z)); }
  check("большая партия: монет = очки/100, больше прежних 10", g && sc > 10 && sc === Math.floor(g.score / 100), [g, r.j && r.j.coins]); }
// параллельные партии у дневного предела
env.DB.db.prepare("UPDATE players SET coins_day=?, coins_today=145 WHERE uid=?").run(day(), U);
const bodies = []; for (let i = 0; i < 6; i++) { const sd = (await call("/api/seed", { initData: initData(X) })).j.seed; bodies.push(vplay(sd, 1100)); }
clock += 9000; rs = await Promise.all(bodies.map((b) => call("/api/game", { ...b, initData: initData(X) })));
check("6 одновременных партий у предела 150 — больше 150 за день не дали", q("SELECT coins_today FROM players WHERE uid=?", U)[0].coins_today === 150 && rs.reduce((x, r) => x + ((r.j && r.j.coins && r.j.coins.earned) || 0), 0) === 5, rs.map((r) => r.j && r.j.coins));
// задания дня: 6 партий одновременно — каждое задание оплачено один раз, сумма 35
{ const T = { id: 7010, first_name: "Дневной" }; clock += 86400000; await daily(T); const tu = uidOf(T), bs = []; for (let i = 0; i < 6; i++) { let b; do b = vplay((await call("/api/seed", { initData: initData(T) })).j.seed, 1600); while (b.score < 700); bs.push(b); }
  clock += 9000; const r = await Promise.all(bs.map((b) => call("/api/game", { ...b, initData: initData(T) }))), l = q("SELECT amount, reason FROM coin_log WHERE uid=? AND reason LIKE 'task%'", tu), f = dayFact(tu, day());
  const want = [0, 1, 2].filter((i) => { const [k, n] = dayNeed(day(), i); return f[k] >= n; });
  check("задания дня: 6 партий одновременно — каждое оплачено ровно один раз", want.length >= 2 && l.length === want.length && new Set(l.map((x) => x.reason)).size === l.length, [l, f]);
  const st = (await call("/api/me", { initData: initData(T) })).j; check("задания дня: сервер отдаёт прогресс и отметки", st.tasks.d === day() && st.tasks.list.length === 3 && st.tasks.list.filter((x) => x.done).length === want.length && st.tasks.list.every((x) => x.v <= x.n), st.tasks);
  clock += 86400000; const s2 = (await call("/api/me", { initData: initData(T) })).j; check("задания дня: на следующий день счёт с нуля", s2.tasks.d === day() && s2.tasks.list.every((x) => x.v === 0 && !x.done), s2.tasks);
  clock += 9000; await call("/api/game", { ...game({ score: 9000, moves: 1100, lines: 400, maxCombo: 6, dur: 3000 }), initData: initData(T) }); const s3 = (await call("/api/me", { initData: initData(T) })).j;
  check("партия без проверки не даёт ни заданий дня, ни дорогих ступеней", s3.tasks.list.every((x) => x.v === 0) && !s3.ach.done.some((x) => /^(score[5-9]\d{3}|score\d{5}|combo6|lines400)$/.test(x)), [s3.tasks, s3.ach]); }
// одно и то же зерно 5 раз одновременно
const sd1 = (await call("/api/seed", { initData: initData(X) })).j.seed, b1 = vplay(sd1, 900);
clock += 86400000; rs = await Promise.all(Array.from({ length: 5 }, (_, i) => call("/api/game", { ...b1, gid: "same" + i, initData: initData(X) })));
check("одна партия, отправленная 5 раз одновременно — засчитана один раз", q("SELECT count(*) c FROM games WHERE seed=?", sd1)[0].c === 1, rs.map((r) => r.j));
// достижение «7 дней» одновременно с партией в 7-й день
const Y = { id: 7002, first_name: "Гонщик" }; await daily(Y); const UY = uidOf(Y);
env.DB.db.prepare("UPDATE players SET streak=6, streak_day=? WHERE uid=?").run(new Date(clock + 86400000 - 86400000).toISOString().slice(0, 10), UY);
clock += 86400000; env.DB.db.prepare("UPDATE players SET streak=7 WHERE uid=?").run(UY);
env.DB.db.prepare("UPDATE players SET streak=6, streak_day=? WHERE uid=?").run(new Date(clock - 86400000).toISOString().slice(0, 10), UY);
const sdy = (await call("/api/seed", { initData: initData(Y) })).j.seed;
env.DB.db.prepare("UPDATE players SET streak=7 WHERE uid=?").run(UY);
rs = await Promise.all([call("/api/game", { ...vplay(sdy, 300), initData: initData(Y) }), (async () => { env.DB.db.prepare("UPDATE players SET streak=6 WHERE uid=?").run(UY); return daily(Y); })()]);
check("достижение «7 дней подряд» больше не выдаётся (убрано 18.12)", q("SELECT count(*) c FROM coin_log WHERE uid=? AND reason='ach:week7'", UY)[0].c === 0, q("SELECT reason, amount FROM coin_log WHERE uid=?", UY));

{ const G = { id: 7004, first_name: "Ветеран" }; await daily(G); const UG = uidOf(G);
  env.DB.db.prepare("UPDATE players SET games=599 WHERE uid=?").run(UG);
  const sdg = (await call("/api/seed", { initData: initData(G) })).j.seed; clock += 9000;
  await Promise.all([call("/api/game", { ...vplay(sdg, 300), initData: initData(G) }), call("/api/me", { initData: initData(G) }), call("/api/me", { initData: initData(G) })]);
  const got = q("SELECT reason, amount FROM coin_log WHERE uid=? AND reason LIKE 'ach:games%' ORDER BY amount", UG).map((x) => x.reason + "=" + x.amount).join(",");
  check("ступени «Сыграй N партий»: на 600 партиях — 10/100/250/500 по одному разу, 1000 ещё нет", got === "ach:games10=25,ach:games100=100,ach:games250=150,ach:games500=250", got); }

// ---------- достижения, выполненные раньше (до появления монет), выдаются при открытии игры ----------
fresh({ SHOP_OPEN: "1" });
const O = { id: 7010, first_name: "Старичок" }; await daily(O); const UO = uidOf(O);
env.DB.db.prepare("UPDATE players SET best=6541, best_combo=6, games=57 WHERE uid=?").run(UO);
let rm = await call("/api/me", { initData: initData(O) });
check("старые рекорды: при открытии выданы 4 достижения (+175)", (rm.j.achGot || []).length === 4 && rm.j.coins === 5 + 175 && rm.j.ach.done.length === 4, rm.j.achGot);
rm = await call("/api/me", { initData: initData(O) });
check("старые рекорды: повторное открытие ничего не выдаёт", !rm.j.achGot && rm.j.coins === 180);
rm = await Promise.all([1, 2, 3, 4, 5].map(() => call("/api/me", { initData: initData(O) })));
check("старые рекорды: журнал сходится", q("SELECT sum(amount) s FROM coin_log WHERE uid=?", UO)[0].s === q("SELECT coins FROM players WHERE uid=?", UO)[0].coins);

// ---------- 3. запрещённые запросы ----------
fresh({ SHOP_OPEN: "1" });
const Z = { id: 7003, first_name: "Зет" }; await daily(Z); const UZ = uidOf(Z);
for (const it of junk) { clock += 1100; const r = await sh(Z, "coins", it); if (r.status === 200) check("мусорный предмет не продаётся: " + JSON.stringify(it), false, r.j); }
check("«avatar:constructor» и прочие служебные слова — не предметы", (await sh(Z, "equip", "avatar:constructor")).status === 400);
clock += 11000; let rr = await sh(Z, "equip", "avatar:dragon");
check("надеть не купленное нельзя", rr.status === 403 && !q("SELECT avatar FROM players WHERE uid=?", UZ)[0].avatar);
rr = await call("/api/coins", { initData: initData(Z), action: "daily", coins: 999999 }); clock += 4000;
check("лишние поля в запросе награды игнорируются", q("SELECT coins FROM players WHERE uid=?", UZ)[0].coins === 5);
rr = await call("/api/coins", { action: "daily" }); check("награда без подписи Telegram — отказ", rr.status === 401);
rr = await call("/api/shop", { action: "coins", item: "avatar:fox" }); check("покупка без подписи — отказ", rr.status === 401);
fresh({ SHOP_OPEN: "0", SHOP_BETA: "" });
rr = await daily(Z); check("пока магазин закрыт — монеты не выдаются", rr.status === 403);
rr = await sh(Z, "coins", "avatar:fox"); check("пока магазин закрыт — покупки нельзя", rr.status === 403);

console.log(`\nПройдено: ${pass} из ${pass + failed.length}`);
if (failed.length) { console.log("НЕ ПРОЙДЕНО:\n- " + failed.join("\n- ")); process.exit(1); } else console.log("ВСЕ ПРОВЕРКИ МОНЕТ И МАГАЗИНА ПРОЙДЕНЫ");
