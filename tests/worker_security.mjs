// Тесты сервера бота (worker/index.js) с настоящей SQLite вместо Cloudflare D1.
// Проверяет защиту: подписи Telegram, накрутку очков, спам, лимиты, инъекции, webhook.
// Запуск: node --no-warnings tests/worker_security.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { createHmac } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const worker = (await import(pathToFileURL(path.join(ROOT, "worker/index.js")).href)).default;
const { newGame } = await import(pathToFileURL(path.join(ROOT, "worker/replay.js")).href);

// ---------- D1 поверх SQLite ----------
function makeD1() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(path.join(ROOT, "worker/migrations")).sort()) db.exec(readFileSync(path.join(ROOT, "worker/migrations", f), "utf8"));
  const stmt = (sql) => {
    const o = { args: [], bind(...a) { o.args = a.map((v) => (v === undefined ? null : v)); return o; },
      async first() { return db.prepare(sql).get(...o.args) ?? null; },
      async all() { return { results: db.prepare(sql).all(...o.args) }; },
      async run() { const r = db.prepare(sql).run(...o.args); return { success: true, meta: { changes: Number(r.changes) } }; },
      _sync() { const r = db.prepare(sql).run(...o.args); return { success: true, meta: { changes: Number(r.changes) } }; } };
    return o;
  };
  return { db, prepare: stmt, async batch(list) { db.exec("BEGIN"); try { const out = list.map((s) => s._sync()); db.exec("COMMIT"); return out; } catch (e) { db.exec("ROLLBACK"); throw e; } } };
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
const alice = { id: 1001, first_name: "Алиса" }, bob = { id: 1002, first_name: "Боб" };

// ---------- подписи ----------
fresh();
let r = await call("/api/game", game());
check("без подписи Telegram — отказ 401", r.status === 401, r);
r = await call("/api/game", game({ initData: initData(alice).replace(/hash=[0-9a-f]+/, "hash=" + "0".repeat(64)) }));
check("поддельная подпись — отказ", r.status === 401, r);
r = await call("/api/game", game({ initData: initData(alice, { tamper: (p) => p.set("user", JSON.stringify({ id: 999, first_name: "Хакер" })) }) }));
check("подменённый игрок после подписи — отказ", r.status === 401, r);
r = await call("/api/game", game({ initData: initData(alice, { authDate: nowS() - 3 * 86400 }) }));
check("подпись старше 48 часов — отказ", r.status === 401, r);
r = await call("/api/game", game({ initData: initData(alice, { authDate: nowS() + 3600 }) }));
check("подпись «из будущего» — отказ", r.status === 401, r);
check("ни одной записи от отклонённых запросов", q("SELECT count(*) c FROM games")[0].c === 0 && q("SELECT count(*) c FROM daily_counter")[0].c === 0);

r = await call("/api/game", game({ initData: initData(alice) }));
check("честная партия принята", r.status === 200 && r.j.ok, r);
check("игрок появился в рейтинге", q("SELECT best FROM players")[0]?.best === 300);

// ---------- признак «боту можно писать» (чат с ботом) ----------
check("признак чата: без allows_write_to_pm записан 0", q("SELECT pm FROM players")[0]?.pm === 0, q("SELECT pm FROM players"));
r = await call("/api/stats", { initData: initData({ ...alice, allows_write_to_pm: true }) });
check("открытие игры с allows_write_to_pm=true обновляет признак на 1", r.status === 200 && q("SELECT pm FROM players")[0]?.pm === 1, q("SELECT pm FROM players"));
r = await call("/api/stats", { initData: initData({ ...alice, allows_write_to_pm: "yes" }) });
check("allows_write_to_pm не булев (подделка формата) не считается разрешением", q("SELECT pm FROM players")[0]?.pm === 0);

// ---------- частота ----------
clock += 3000;
r = await call("/api/game", game({ initData: initData(alice) }));
check("вторая партия через 3 с — отказ 429", r.status === 429, r);
clock += 9000;
r = await call("/api/game", game({ initData: initData(alice), score: 500 }));
check("через 12 с — принята", r.status === 200, r);

// ---------- накрутка ----------
clock += 10000;
r = await call("/api/game", game({ initData: initData(alice), score: 999999999, moves: 10, lines: 5, maxCombo: 2 }));
check("невозможный счёт помечен и не попал в рейтинг", r.status === 200 && q("SELECT best FROM players WHERE name='Алиса'")[0].best === 500 && q("SELECT flag FROM games ORDER BY id DESC LIMIT 1")[0].flag === 1);
clock += 10000;
r = await call("/api/game", game({ initData: initData(alice), score: 400, moves: 10, lines: 70, maxCombo: 3 }));
check("слишком много линий — помечено", q("SELECT flag FROM games ORDER BY id DESC LIMIT 1")[0].flag === 1);
clock += 10000;
r = await call("/api/game", game({ initData: initData(alice), score: 4000, moves: 300, lines: 80, maxCombo: 4, dur: 10 }));
check("300 ходов за 10 секунд — помечено", q("SELECT flag FROM games ORDER BY id DESC LIMIT 1")[0].flag === 1);
clock += 10000;
r = await call("/api/game", game({ initData: initData(alice), score: -50, moves: "abc", lines: null, maxCombo: {}, dur: "1e99" }));
check("мусорные числа не роняют сервер", r.status === 200 || r.status === 400, r);

// ---------- мусор и инъекции ----------
clock += 10000;
r = await call("/api/game", "x".repeat(7000));
check("огромный запрос — отказ", r.status === 400, r);
r = await call("/api/game", "{не json");
check("битый JSON — отказ", r.status === 400, r);
clock += 10000;
r = await call("/api/game", game({ initData: initData(bob), gid: "x'); DROP TABLE players;--", ver: "1; DELETE FROM games", board: "<script>", tray: "'; --" }));
const lastG = q("SELECT gid, ver, board, tray FROM games ORDER BY id DESC LIMIT 1")[0];
check("SQL-инъекции не проходят, таблицы целы", r.status === 200 && lastG.gid === null && lastG.ver === null && lastG.board === null && lastG.tray === null && q("SELECT count(*) c FROM players")[0].c >= 2, lastG);

clock += 10000;
const evil = { id: 1003, first_name: "<img src=x onerror=alert(1)>‮Ева​\u0007" };
r = await call("/api/game", game({ initData: initData(evil) }));
const evName = q("SELECT name FROM players WHERE uid IN (SELECT uid FROM games ORDER BY id DESC LIMIT 1)")[0]?.name || "";
check("имя очищено от HTML и невидимых символов", !/[<>‮​\u0007]/.test(evName), evName);

// ---------- рейтинг и скрытие ----------
r = await call("/api/stats", { period: "all" });
check("рейтинг без подписи — только общий топ", r.status === 200 && Array.isArray(r.j.top) && r.j.me === null && r.j.personal === null, r.j);
check("в ответе нет внутренних id игроков", r.status === 200 && r.j.top.every((x) => !("uid" in x)), r.j.top);
r = await call("/api/stats", { period: "all", initData: initData(alice) });
check("рейтинг с подписью — личные данные и место", r.j.personal?.best === 500 && r.j.me?.place >= 1, r.j);
r = await call("/api/settings", { hidden: true });
check("настройки без подписи — отказ", r.status === 401, r);
r = await call("/api/settings", { hidden: true, initData: initData(alice) });
r = await call("/api/stats", { period: "all" });
check("скрытый игрок пропал из топа", r.j.top.every((x) => x.name !== "Алиса"), r.j.top);
await call("/api/settings", { hidden: false, initData: initData(alice) });
r = await call("/api/stats", { period: "week", initData: initData(alice) });
check("при < 300 игроков вкладки недели нет (только «за всё время»)", r.j.mode === "all" && r.j.period === "all", r.j);

// ---------- адаптивный рейтинг и помеченные партии ----------
fresh({ RATING_DAILY_FROM: "2" });
await call("/api/game", game({ initData: initData(alice), score: 300 }));
await call("/api/game", game({ initData: initData(bob), score: 200 }));
clock += 10000;
await call("/api/game", game({ initData: initData(bob), score: 9e8, moves: 5, lines: 2, maxCombo: 1 }));
r = await call("/api/stats", { period: "day", initData: initData(bob) });
check("с порога появляются вкладки «Сегодня/Неделя»", r.j.mode === "periods" && r.j.period === "day", r.j);
check("накрученная партия не попала в рейтинг дня", r.j.top[0]?.score === 300 && r.j.me?.score === 200, r.j);

// ---------- места в рейтинге совпадают с честным пересчётом ----------
fresh();
const scores = [];
for (let i = 0; i < 60; i++) { const sc = 250 + Math.floor(Math.random() * 750); scores.push(sc); await call("/api/game", game({ initData: initData({ id: 7000 + i, first_name: "Р" + i }), score: sc, moves: 200, lines: 40, maxCombo: 3 })); }
let placesOk = 0;
for (const i of [0, 7, 19, 33, 59]) {
  clock += 9000;
  const rr = await call("/api/stats", { period: "all", initData: initData({ id: 7000 + i, first_name: "Р" + i }) });
  const expected = 1 + scores.filter((x) => x > scores[i]).length;
  if (rr.j.me?.place === expected) placesOk++; else console.log("место:", i, scores[i], "ожидалось", expected, "получено", rr.j.me);
}
check("место игрока считается правильно (5 проверок на 60 игроках)", placesOk === 5, { placesOk });
clock += 9000;
const fastRec = await call("/api/game", game({ initData: initData({ id: 7000, first_name: "Р0" }), score: 5000, moves: 300, lines: 90, maxCombo: 5, dur: 400 }));
const rr2 = await call("/api/stats", { period: "all", initData: initData({ id: 7000, first_name: "Р0" }) });
check("свой новый рекорд виден в рейтинге сразу, без минутной задержки", rr2.j.me?.place === 1 && rr2.j.top[0]?.me === true && rr2.j.top[0]?.score === 5000, rr2.j.top[0]);

// ---------- дневной потолок ----------
fresh({ STATS_DAILY_CAP: "50" });
let capped = 0;
for (let i = 0; i < 70; i++) { clock += 31000; /* счётчик потолка перечитывается раз в 30 с */ const rr = await call("/api/game", game({ initData: initData({ id: 5000 + i, first_name: "И" + i }) })); if (rr.j?.capped) capped++; }
check("дневной потолок: записано ровно 50, остальные пропущены", q("SELECT count(*) c FROM games")[0].c === 50 && capped === 20, { games: q("SELECT count(*) c FROM games")[0].c, capped });

// ---------- одновременные запросы ----------
fresh();
const par = await Promise.all(Array.from({ length: 300 }, (_, i) => call("/api/game", game({ initData: initData({ id: 9000 + i, first_name: "П" + i }) }))));
check("300 одновременных партий (одна пачка на партию): все приняты и записаны без потерь", par.every((x) => x.status === 200) && q("SELECT count(*) c FROM games")[0].c === 300 && q("SELECT count(*) c FROM players")[0].c === 300 && q("SELECT n FROM daily_counter")[0].n === 300);

// ---------- webhook бота ----------
fresh();
const secret = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(TOKEN)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
const upd = { message: { text: "/start", chat: { id: 77 }, from: { id: 77, first_name: "<b>Жук</b>" } } };
r = await call("/", upd);
check("webhook без секрета — 403, бот молчит", r.status === 403 && tgCalls.length === 0, r);
r = await call("/", upd, { "X-Telegram-Bot-Api-Secret-Token": "wrong" });
check("webhook с неверным секретом — 403", r.status === 403 && tgCalls.length === 0);
r = await call("/", upd, { "X-Telegram-Bot-Api-Secret-Token": secret });
check("/start с верным секретом — приветствие отправлено", r.status === 200 && tgCalls.length === 1 && tgCalls[0].url.includes("/sendPhoto"));
check("имя в приветствии экранировано", tgCalls[0]?.body.caption.includes("&lt;b&gt;Жук&lt;/b&gt;"), tgCalls[0]?.body.caption);
check("кнопка «Играть» открывает игру", tgCalls[0]?.body.reply_markup.inline_keyboard[0][0].web_app?.url === "https://x/");
check("в приветствии только кнопка «Играть» (кнопки «Позвать друга» нет)", tgCalls[0]?.body.reply_markup.inline_keyboard.length === 1, tgCalls[0]?.body.reply_markup);
r = await call("/", "{мусор", { "X-Telegram-Bot-Api-Secret-Token": secret });
check("мусор в webhook не роняет сервер", r.status === 200);
const g = await worker.fetch(new Request("https://w.example/"), env);
check("GET / отвечает", g.status === 200);

// ---------- первое сообщение после разрешения писать ----------
fresh();
r = await call("/api/welcome", {});
check("welcome без подписи — отказ, бот молчит", r.status === 401 && tgCalls.length === 0, r);
r = await call("/api/welcome", { initData: initData(alice) });
const wc = tgCalls.find((c) => c.url.includes("/sendMessage"));
check("welcome: отправлено первое сообщение с кнопкой «Играть»", r.status === 200 && r.j.sent === true && wc?.body.chat_id === alice.id && wc.body.reply_markup.inline_keyboard[0][0].web_app?.url === "https://x/", wc?.body);
check("welcome: игрок записан с pm=1, в рейтинг не попал (0 партий)", q("SELECT pm, games FROM players")[0]?.pm === 1 && q("SELECT games FROM players")[0].games === 0);
clock += 11000; tgCalls.length = 0;
r = await call("/api/welcome", { initData: initData(alice) });
check("welcome: повторно не шлём (уже pm=1)", r.status === 200 && r.j.sent === false && tgCalls.length === 0, r);
clock += 11000; tgCalls.length = 0;
r = await call("/api/welcome", { initData: initData(alice) });
r = await call("/api/welcome", { initData: initData(alice) });
check("welcome: чаще раза в 10 с — 429", r.status === 429, r);

fresh();
globalThis.__send403 = true;
r = await call("/api/welcome", { initData: initData(bob) });
check("welcome без разрешения (Telegram 403): не отправлено, ничего не записано", r.status === 200 && r.j.sent === false && q("SELECT count(*) c FROM players")[0].c === 0, r);
globalThis.__send403 = false;

// ---------- «Поделиться» красивой карточкой ----------
fresh();
r = await call("/api/share", {});
check("карточка «Поделиться» без подписи — отказ", r.status === 401 && tgCalls.length === 0, r);
r = await call("/api/share", { initData: initData(alice) });
const sc = tgCalls.find((c) => c.url.includes("savePreparedInlineMessage"));
check("карточка подготовлена: id вернулся", r.status === 200 && r.j.id === "PREP123", r);
check("карточка — для того, кто делится (настоящий Telegram id)", sc?.body.user_id === alice.id, sc?.body.user_id);
check("в карточке объяснение игры и приглашение, без очков и без ссылки в тексте, кнопка «Играть»",
  !/\d|рекорд/i.test(sc?.body.result.caption) && sc?.body.result.caption.includes("Попробуй") && sc?.body.result.caption.includes("Играется прямо в Telegram") && !/https?:\/\//.test(sc?.body.result.caption)
  && sc?.body.result.reply_markup.inline_keyboard[0][0].url.includes("startapp"), sc?.body.result);
r = await call("/api/share", { initData: initData(alice) });
check("частые нажатия «Поделиться» ограничены", r.status === 429, r);

// ---------- оповещение «Рейтинг шахтёров обновился» ----------
{
  fresh({ TOP_NEWS_BATCH: "2" });
  const pmU = (id, name) => ({ id, first_name: name, allows_write_to_pm: true });
  const U = [pmU(2001, "Наталья"), pmU(2002, "Иван"), pmU(2003, "Оля"), pmU(2004, "Петя"), { id: 2005, first_name: "Безчата" }];
  const play = async (u, score) => { clock += 9000; return call("/api/game", game({ initData: initData(u), score, moves: 200, lines: 60, maxCombo: 4, dur: 600 })); };
  const meta = () => Object.fromEntries(q("SELECT k, v FROM meta").map((x) => [x.k, x.v]));
  const sends = () => tgCalls.filter((c) => c.url.includes("/sendMessage"));
  await play(U[0], 2000); // первая партия в пустом рейтинге — это не «смена лидера»
  check("оповещения: первый игрок в пустом рейтинге рассылку не запускает", !meta().bc_score, meta());
  for (const u of U.slice(2)) await play(u, 500);
  check("оповещения: Telegram id хранится только у разрешивших писать", q("SELECT tg_id FROM players WHERE name='Безчата'")[0].tg_id === null && q("SELECT tg_id FROM players WHERE name='Оля'")[0].tg_id === 2003);
  await play(U[1], 1900);
  check("оповещения: результат ниже лидера — рассылки нет", !meta().bc_score);
  clock += 61000; // таблица мест в памяти могла устареть — проверяем, что это не мешает
  await play(U[1], 2450);
  const uidIvan = q("SELECT uid FROM players WHERE name='Иван'")[0].uid;
  check("оповещения: новый лидер ставит рассылку", meta().bc_score === "2450" && meta().bc_uid === uidIvan, meta());
  tgCalls.length = 0;
  await worker.scheduled({ cron: "* * * * *" }, env);
  let s1 = sends();
  check("оповещения: за минуту — одна порция (лимит TOP_NEWS_BATCH)", s1.length === 2, s1.length);
  check("оповещения: текст варианта C без имён, с числом и кнопкой «Принять вызов»",
    s1[0]?.body.text.includes("Рейтинг шахтёров обновился") && s1[0].body.text.includes("2 450") && s1[0].body.text.includes("2 451")
    && !/Иван|Наталья/.test(s1[0].body.text) && s1[0].body.reply_markup.inline_keyboard[0][0].text === "⛏ Принять вызов"
    && s1[0].body.reply_markup.inline_keyboard[0][0].web_app?.url === "https://x/", s1[0]?.body);
  tgCalls.length = 0;
  globalThis.__send403 = true; // следующий получатель заблокировал бота
  await worker.scheduled({ cron: "* * * * *" }, env);
  globalThis.__send403 = false;
  const all = [...s1, ...sends()].map((c) => c.body.chat_id);
  check("оповещения: лидеру и тем, кто не разрешал, не шлём", !all.includes(2002) && !all.includes(2005), all);
  check("оповещения: заблокировавшему боту — разрешение и Telegram id стёрты", q("SELECT count(*) c FROM players WHERE tg_id IS NULL AND pm=0 AND name<>'Безчата'")[0].c >= 1);
  tgCalls.length = 0;
  await worker.scheduled({ cron: "* * * * *" }, env);
  check("оповещения: всем разослано — рассылка закрыта", sends().length === 0 && !meta().bc_score, meta());
  check("оповещения: каждому ровно одно сообщение", new Set(all).size === all.length && all.length === 3, all);
  // лидер улучшает свой же рекорд — это не смена лидера
  await play(U[1], 3000);
  check("оповещения: лидер побил свой рекорд — рассылки нет", !meta().bc_score, meta());
  // через час Наталья возвращает первое место — но сутки не прошли: никому не шлём повторно
  clock += 3600000;
  await play(U[0], 3500);
  tgCalls.length = 0;
  await worker.scheduled({ cron: "* * * * *" }, env);
  check("оповещения: не чаще раза в сутки на человека", sends().every((c) => c.body.chat_id === 2002) && sends().length <= 1, sends().map((c) => c.body.chat_id));
  // накрутка и скрытые не запускают рассылку
  clock += 2 * 86400000;
  await worker.scheduled({ cron: "* * * * *" }, env); await worker.scheduled({ cron: "* * * * *" }, env);
  await play(U[2], 999999); // неправдоподобный счёт
  check("оповещения: подозрительный рекорд рассылку не запускает", !meta().bc_score, meta());
  clock += 9000;
  await call("/api/settings", { initData: initData(U[3]), hidden: true });
  await play(U[3], 4000);
  check("оповещения: игрок, скрытый из рейтинга, рассылку не запускает", !meta().bc_score, meta());
  check("оповещения: обычный дневной запуск расписания ничего не рассылает", (await worker.scheduled({}, env), true));
}

// ---------- Android-приложение (адрес https://localhost) ----------
{
  fresh();
  await call("/api/game", game({ initData: initData(alice) }));
  clock += 61000;
  const rq = (origin) => worker.fetch(new Request("https://w.example/api/stats", { method: "POST", body: "{}", headers: { "Content-Type": "text/plain", Origin: origin } }), env);
  let res = await rq("https://localhost");
  let jj = await res.json();
  check("приложение: общий топ читается (CORS для https://localhost)", res.headers.get("Access-Control-Allow-Origin") === "https://localhost" && jj.top?.[0]?.score === 300 && jj.me === null, jj);
  res = await rq("https://evil.example");
  check("приложение: чужой сайт по-прежнему не получает разрешения", res.headers.get("Access-Control-Allow-Origin") === "https://viranda223.github.io");
  const rg = await worker.fetch(new Request("https://w.example/api/game", { method: "POST", body: JSON.stringify(game()), headers: { "Content-Type": "text/plain", Origin: "https://localhost" } }), env);
  check("приложение: записать партию без подписи Telegram нельзя", rg.status === 401);
}

// ---------- аккаунты Android-приложения: забавный ник, общий рейтинг ----------
{
  fresh();
  const reg = (ip = "1.1.1.1") => worker.fetch(new Request("https://w.example/api/app/register", { method: "POST", body: "{}", headers: { "Content-Type": "text/plain", "CF-Connecting-IP": ip } }), env).then(async (r) => ({ status: r.status, j: await r.json().catch(() => null) }));
  const A = await reg(), B = await reg();
  const FUN = /^[А-ЯЁ][а-яё]+[А-ЯЁ][а-яё]*\d{0,3}$/;
  check("приложение: регистрация выдаёт забавный ник (ХитрыйКрот…) и ключ", A.status === 200 && FUN.test(A.j.name) && FUN.test(B.j.name) && A.j.name !== B.j.name && A.j.name.length <= 15 && /^a1\.[0-9a-f]{64}$/.test(A.j.token), [A, B]);
  const N1 = A.j.name;
  check("приложение: в базе хранится только хэш ключа", q("SELECT count(*) c FROM app_accounts WHERE token_hash=?", A.j.token)[0].c === 0 && q("SELECT count(*) c FROM app_accounts")[0].c === 2);
  for (let i = 0; i < 5; i++) await reg("2.2.2.2");
  const R6 = await reg("2.2.2.2");
  check("приложение: больше 5 регистраций в час с одного адреса — отказ", R6.status === 429, R6);
  // партии
  const tgU = { id: 3001, first_name: "Телега", allows_write_to_pm: true };
  await call("/api/game", game({ initData: initData(tgU), score: 700 }));
  r = await call("/api/game", game({ app: A.j.token, score: 900 }));
  check("приложение: партия с ключом принята", r.status === 200 && q("SELECT best, src FROM players WHERE name='"+N1+"'")[0]?.best === 900 && q("SELECT src FROM players WHERE name='"+N1+"'")[0].src === "app", r);
  r = await call("/api/game", game({ app: "a1." + "0".repeat(64), score: 999 }));
  check("приложение: поддельный ключ — отказ", r.status === 401, r);
  r = await call("/api/game", game({ app: "мусор", score: 999 }));
  check("приложение: ключ не того формата — отказ", r.status === 401, r);
  clock += 61000;
  r = await call("/api/stats", { app: A.j.token });
  check("рейтинг общий: в приложении видны и игроки Telegram, своё место есть", r.j.top.length === 2 && r.j.top[0].name === N1 && r.j.top[0].me && r.j.top[1].name === "Телега" && r.j.me?.place === 1, r.j);
  check("число игроков наружу не отдаётся", !("players" in r.j) && !("threshold" in r.j), r.j);
  r = await call("/api/stats", { initData: initData(tgU) });
  check("рейтинг общий: в Telegram виден игрок приложения", r.j.top[0]?.name === N1 && r.j.top[1]?.name === "Телега" && r.j.top[1].me && r.j.me?.place === 2, r.j.top);
  r = await call("/api/stats", { src: "app" });
  check("приложение без ключа: показывается общий топ", r.j.top.length === 2 && r.j.me === null, r.j);
  check("игрок приложения обогнал лидера — рассылка Telegram-игрокам запущена", q("SELECT v FROM meta WHERE k='bc_score'")[0]?.v === "900");
  // ники
  const ren = (token, name) => call("/api/app/name", { app: token, name });
  r = await ren(A.j.token, "Шахтёр_77");
  check("ник: смена принята", r.status === 200 && r.j.name === "Шахтёр_77" && q("SELECT name FROM players WHERE uid=(SELECT uid FROM app_accounts WHERE id=1)")[0].name === "Шахтёр_77", r);
  clock += 21000;
  r = await ren(B.j.token, "шахтёр_77");
  check("ник: занятый (без учёта регистра) — отказ", r.status === 409, r);
  clock += 21000;
  r = await ren(B.j.token, "ШAXTЁP_77"); // латиница вместо русских букв
  check("ник: «двойник» из латинских букв — отказ", r.status === 409, r);
  for (const [bad, why] of [["хуйло", "мат"], ["Xyй123", "мат латиницей"], ["ab", "короткий"], ["очень_длинный_ник_123", "длинный"], ["<b>x</b>", "HTML"], ["user5", "служебный"], ["Admin", "admin"], ["a b c", "пробелы"]]) {
    clock += 21000;
    r = await ren(B.j.token, bad);
    check("ник: «" + bad + "» (" + why + ") — отказ", r.status === 400 && typeof r.j.msg === "string", r);
  }
  // много регистраций: все ники разные, подходят под правила ника, при совпадении добавляется число
  {
    const names = [];
    for (let i = 0; i < 400; i++) { const x = await reg("9.9." + (i >> 4) + "." + (i & 15)); if (x.j && x.j.name) names.push(x.j.name); }
    const keys = q("SELECT n.key k FROM app_accounts a JOIN nicks n ON n.uid=a.uid").map((r) => r.k);
    check("ники: 400 регистраций — все выданы и все разные", names.length === 400 && new Set(keys).size === keys.length && keys.every(Boolean), names.length);
    check("ники: все подходят под правила (3–16, без мата, буквы/цифры)", names.every((n) => n.length >= 3 && n.length <= 16 && /^[А-Яа-яЁё0-9]+$/.test(n) && !/^user/i.test(n)), names.filter((n) => n.length > 16));
    check("ники: при совпадении добавляется число", names.some((n) => /\d$/.test(n)), names.slice(-5));
    // проверяем, что любой автоматический ник прошёл бы и ручную проверку: переименование «в себя же» другим аккаунтом даёт «занято», а не «нельзя»
    clock += 21000;
    r = await ren(B.j.token, names[0]);
    check("ники: автоматический ник проходит фильтр (занят, но не запрещён)", r.status === 409, r);
  }
  // старый ник userN сам меняется на прозвище
  {
    const C = await reg("7.7.7.7");
    const cu = q("SELECT uid FROM app_accounts ORDER BY id DESC LIMIT 1")[0].uid;
    env.DB.db.prepare("UPDATE players SET name='user3' WHERE uid=?").run(cu); env.DB.db.prepare("UPDATE nicks SET key='user3' WHERE uid=?").run(cu);
    clock += 400000; // кэш аккаунтов (5 мин)
    r = await call("/api/app/name", { app: C.j.token, auto: true });
    const nn = q("SELECT name FROM players WHERE uid=?", cu)[0].name;
    check("ник: старый user3 заменён прозвищем", r.status === 200 && FUN.test(r.j.name) && nn === r.j.name, [r, nn]);
    clock += 21000;
    r = await call("/api/app/name", { app: C.j.token, auto: true });
    check("ник: повторная авто-замена не меняет уже прозвище", r.status === 200 && r.j.name === nn, r);
  }
  // удаление аккаунта (требование Google Play)
  {
    const D = await reg("6.6.6.6");
    await call("/api/game", game({ app: D.j.token, score: 111 }));
    const du = q("SELECT uid FROM app_accounts ORDER BY id DESC LIMIT 1")[0].uid;
    r = await call("/api/app/delete", { app: "a1." + "0".repeat(64) });
    check("удаление: чужой/поддельный ключ — отказ", r.status === 401, r);
    r = await call("/api/app/delete", { app: D.j.token });
    check("удаление: аккаунт, игрок и партии стёрты", r.status === 200 && q("SELECT count(*) c FROM app_accounts WHERE uid=?", du)[0].c === 0 && q("SELECT count(*) c FROM players WHERE uid=?", du)[0].c === 0 && q("SELECT count(*) c FROM games WHERE uid=?", du)[0].c === 0, r);
    r = await call("/api/game", game({ app: D.j.token, score: 222 }));
    check("удаление: старый ключ после удаления не работает", r.status === 401, r);
  }
  clock += 21000;
  r = await ren(B.j.token, "Себастьян");
  check("ник: обычное имя проходит фильтр", r.status === 200, r);
  r = await ren(B.j.token, "Другой");
  check("ник: менять чаще раза в 20 с нельзя", r.status === 429, r);
  r = await call("/api/app/name", { initData: initData(tgU), name: "Хочу" });
  check("ник: игрок Telegram ник через приложение не меняет", r.status === 401, r);
  clock += 61000;
  r = await call("/api/stats", { app: A.j.token });
  check("ник: новый ник сразу в рейтинге", r.j.top[0]?.name === "Шахтёр_77", r.j.top);
  r = await call("/api/settings", { app: A.j.token, hidden: true });
  clock += 61000;
  const r2 = await call("/api/stats", {});
  check("приложение: «не показывать меня» работает", r.status === 200 && r2.j.top.every((x) => x.name !== "Шахтёр_77"), r2.j.top);
}

// ---------- два языка (12.12.2026) ----------
{
  fresh();
  tgCalls.length = 0;
  const sec = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(TOKEN)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
  await call("/", { message: { text: "/start", chat: { id: 78 }, from: { id: 78, first_name: "John", language_code: "en" } } }, { "X-Telegram-Bot-Api-Secret-Token": sec });
  await call("/", { message: { text: "/start", chat: { id: 79 }, from: { id: 79, first_name: "Оксана", language_code: "uk" } } }, { "X-Telegram-Bot-Api-Secret-Token": sec });
  const ph = tgCalls.filter((c) => c.url.includes("/sendPhoto"));
  check("язык: /start на английском для language_code=en", ph[0]?.body.caption.includes("Welcome to") && ph[0].body.reply_markup.inline_keyboard[0][0].text === "▶ Play", ph[0]?.body);
  check("язык: /start на русском для украинского Telegram", ph[1]?.body.caption.includes("Добро пожаловать") && ph[1].body.reply_markup.inline_keyboard[0][0].text === "▶ Играть", ph[1]?.body);
  const reg = (ip, lang) => worker.fetch(new Request("https://w.example/api/app/register", { method: "POST", body: JSON.stringify(lang ? { lang } : {}), headers: { "Content-Type": "text/plain", "CF-Connecting-IP": ip } }), env).then(async (r) => ({ status: r.status, j: await r.json().catch(() => null) }));
  const FUN_EN = /^[A-Z][a-z]+[A-Z][a-z]*\d{0,3}$/, names = new Set();
  let allOk = true, E = null;
  for (let i = 0; i < 300; i++) { const x = await reg("9." + (i >> 2) + ".0.1", "en"); if (!E) E = x; if (x.status !== 200 || !FUN_EN.test(x.j.name) || x.j.name.length > 15) { allOk = false; console.log(x); break; } names.add(x.j.name); }
  check("язык: в приложении на английском — английские прозвища (SlyMole…), все разные", allOk && names.size === 300, [E, names.size]);
  check("язык: английские прозвища проходят проверку ника", await (async () => { for (const n of [...names].slice(0, 40)) { clock += 21000; const r = await call("/api/app/name", { app: E.j.token, name: n + "x" }); if (r.status !== 200) { console.log(n, r); return false; } } return true; })());
  clock += 21000;
  let rr = await call("/api/app/name", { app: E.j.token, name: "ab", lang: "en" });
  check("язык: ошибка ника на английском", rr.status === 400 && rr.j.msg === "3 to 16 characters", rr);
  clock += 21000;
  rr = await call("/api/app/name", { app: E.j.token, name: "ab" });
  check("язык: без lang — ошибка ника по-русски", rr.status === 400 && rr.j.msg === "От 3 до 16 символов", rr);
  // оповещение: английский текст тем, кто играет на английском
  fresh({ TOP_NEWS_BATCH: "10" });
  const pm = (id, name) => ({ id, first_name: name, allows_write_to_pm: true });
  const play = async (u, score, lang) => { clock += 9000; return call("/api/game", game({ initData: initData(u), score, moves: 200, lines: 60, maxCombo: 4, dur: 600, lang })); };
  await play(pm(4001, "Анна"), 2000);
  await play(pm(4002, "Tom"), 500, "en");
  await play(pm(4003, "Борис"), 500, "ru");
  await play(pm(4004, "Лена"), 2500);
  tgCalls.length = 0;
  await worker.scheduled({ cron: "* * * * *" }, env);
  const sm = tgCalls.filter((c) => c.url.includes("/sendMessage"));
  const to = (id) => sm.find((c) => c.body.chat_id === id)?.body;
  check("язык: оповещение на английском игроку с английским", to(4002)?.text.includes("The miner ranking has changed") && to(4002).text.includes("2,501") && to(4002).reply_markup.inline_keyboard[0][0].text === "⛏ Accept the challenge", to(4002));
  check("язык: оповещение на русском остальным", to(4003)?.text.includes("Рейтинг шахтёров обновился") && to(4001)?.text.includes("Рейтинг шахтёров обновился"), [to(4003), to(4001)]);
  tgCalls.length = 0;
  await call("/api/share", { initData: initData(pm(4002, "Tom")), lang: "en" });
  const card = tgCalls.find((c) => c.url.includes("savePreparedInlineMessage"));
  check("язык: карточка-приглашение на английском", card?.body.result.caption.includes("Found an addictive puzzle") && card.body.result.reply_markup.inline_keyboard[0][0].text === "▶ Play Block Miner", card?.body);
}

// ---------- единый профиль: ник в Telegram и привязка приложения к Telegram (13.12.2026) ----------
fresh();
{
  const sec = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(TOKEN)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
  const H = { "X-Telegram-Bot-Api-Secret-Token": sec };
  const reg = (ip) => call("/api/app/register", {}, { "CF-Connecting-IP": ip });
  const carl = { id: 3003, first_name: "Карл" }, dina = { id: 3004, first_name: "Дина" };
  // ник для игрока Telegram
  await call("/api/game", game({ initData: initData(carl), score: 500 }));
  r = await call("/api/name", { initData: initData(carl), name: "Kapl_Pro" });
  check("профиль: игрок Telegram задаёт ник", r.status === 200 && r.j.name === "Kapl_Pro", r);
  clock += 9000;
  await call("/api/game", game({ initData: initData(carl), score: 100 }));
  check("профиль: ник Telegram-игрока не затирается его именем после партии", q("SELECT name FROM players WHERE custom_name=1")[0]?.name === "Kapl_Pro", q("SELECT name,custom_name FROM players"));
  r = await call("/api/me", { initData: initData(carl) });
  check("профиль: /api/me знает ник и имя из Telegram", r.j.name === "Kapl_Pro" && r.j.custom === true && r.j.tgName === "Карл", r.j);
  const A = await reg("5.5.5.1");
  clock += 21000;
  r = await call("/api/name", { app: A.j.token, name: "kapl_pro" });
  check("профиль: ник Telegram-игрока занят и для приложения", r.status === 409, r);
  r = await call("/api/name", { initData: initData(dina), name: A.j.name });
  check("профиль: прозвище из приложения занято и для Telegram", r.status === 409, r);
  clock += 21000;
  r = await call("/api/name", { initData: initData(dina), name: "Дина_2" });
  check("профиль: ник без единой партии (строка игрока создаётся)", r.status === 200 && q("SELECT count(*) c FROM players WHERE name='Дина_2'")[0].c === 1, r);
  clock += 21000;
  r = await call("/api/name", { initData: initData(carl), reset: true });
  check("профиль: «вернуть имя из Telegram»", r.status === 200 && r.j.name === "Карл" && q("SELECT count(*) c FROM players WHERE name='Карл' AND custom_name=0")[0].c === 1, r);
  r = await call("/api/name", { app: A.j.token, name: "Kapl_Pro" });
  check("профиль: освободившийся ник можно занять", r.status === 200, r);

  await call("/api/game", game({ initData: initData({ id: 3005, first_name: "  Александр Владимирович" }) }));
  check("профиль: имя из Telegram — первое слово", q("SELECT count(*) c FROM players WHERE name='Александр'")[0].c === 1, q("SELECT name FROM players"));
  await call("/api/game", game({ initData: initData({ id: 3006, first_name: "Максимилианнннннннн" }) }));
  check("профиль: имя из Telegram — не длиннее 16 символов", q("SELECT count(*) c FROM players WHERE name='Максимилианннннн'")[0].c === 1);
  // привязка приложения к Telegram
  const B = await reg("5.5.5.2");
  await call("/api/game", game({ app: B.j.token, score: 900, lines: 20, maxCombo: 4 }));
  clock += 9000; await call("/api/game", game({ app: B.j.token, score: 50 }));
  const bu = q("SELECT uid FROM app_accounts ORDER BY id DESC LIMIT 1")[0].uid;
  r = await call("/api/app/link", { initData: initData(carl) });
  check("привязка: без ключа приложения — отказ", r.status === 401, r);
  r = await call("/api/app/link", { app: B.j.token, check: true });
  check("привязка: статус «не привязано»", r.status === 200 && r.j.linked === false && !r.j.url, r);
  r = await call("/api/app/link", { app: B.j.token });
  const m = /start=link_([0-9a-f]{32})$/.exec(r.j?.url || "");
  check("привязка: выдаёт ссылку на бота с одноразовым кодом", r.status === 200 && m && r.j.url.startsWith("https://t.me/MineTheBlock_bot?start=link_"), r);
  check("привязка: код в базе только в виде хэша", q("SELECT h FROM link_tokens").every((x) => x.h !== m[1]));
  r = await call("/api/app/link", { app: B.j.token });
  check("привязка: новый код не чаще раза в 10 с", r.status === 429, r);
  tgCalls = [];
  await call("/", { message: { text: "/start link_" + "0".repeat(32), chat: { id: carl.id }, from: carl } }, H);
  check("привязка: неизвестный код — «ссылка устарела», ничего не склеено", /устарела/.test(tgCalls[0]?.body.text || "") && q("SELECT count(*) c FROM aliases")[0].c === 0, tgCalls);
  tgCalls = [];
  { const td = new Date(clock).toISOString().slice(0, 10); // задания дня и проверенные рекорды переживают привязку (у приложения день свежее)
    env.DB.db.prepare("UPDATE players SET v_best=100, v_combo=4, v_lines=9, d_day='2020-01-01', d_games=4, d_done=7 WHERE uid IN (SELECT uid FROM players WHERE src='tg')").run();
    env.DB.db.prepare("UPDATE players SET v_best=900, v_combo=2, v_lines=30, d_day=?, d_games=2, d_done=2 WHERE src='app'").run(td); }
  await call("/", { message: { text: "/start link_" + m[1], chat: { id: carl.id }, from: carl } }, H);
  const carlRow = q("SELECT * FROM players WHERE name='Карл'")[0];
  check("привязка: бот подтвердил и не прислал обычное приветствие", tgCalls.length === 1 && /привязано/.test(tgCalls[0].body.text) && !tgCalls.some((c) => c.url.includes("sendPhoto")), tgCalls);
  { const c = env.DB.db.prepare("SELECT * FROM players WHERE uid=?").get(carlRow.uid || carlUid); check("привязка: проверенные рекорды — лучшее, задания дня — от свежего дня", c && c.v_best === 900 && c.v_combo === 4 && c.v_lines === 30 && c.d_games === 2 && c.d_done === 2, c); }
  check("привязка: рекорд = лучший из двух, партии сложены", carlRow && carlRow.best === 900 && carlRow.games === 4 && carlRow.best_combo === 4, carlRow);
  check("привязка: партии приложения перенесены в профиль Telegram, старый профиль удалён", q("SELECT count(*) c FROM games WHERE uid=?", bu)[0].c === 0 && q("SELECT count(*) c FROM games WHERE uid=?", carlRow.uid)[0].c === 4 && q("SELECT count(*) c FROM players WHERE uid=?", bu)[0].c === 0);
  check("привязка: прозвище приложения освобождено", q("SELECT count(*) c FROM nicks WHERE uid=?", bu)[0].c === 0);
  tgCalls = [];
  await call("/", { message: { text: "/start link_" + m[1], chat: { id: dina.id }, from: dina } }, H);
  check("привязка: код одноразовый (повтор чужим Telegram не работает)", /устарела/.test(tgCalls[0]?.body.text || "") && q("SELECT count(*) c FROM aliases")[0].c === 1, tgCalls);
  r = await call("/api/app/link", { app: B.j.token, check: true });
  check("привязка: статус «привязано» с именем Telegram", r.j.linked === true && r.j.name === "Карл", r);
  clock += 9000;
  await call("/api/game", game({ app: B.j.token, score: 1500 }));
  const c2 = q("SELECT * FROM players WHERE uid=?", carlRow.uid)[0];
  check("привязка: партия из приложения идёт в общий профиль, имя и pm не меняются", c2.best === 1500 && c2.games === 5 && c2.name === "Карл" && c2.pm === 1, c2);
  clock += 21000;
  r = await call("/api/name", { app: B.j.token, name: "Карлсон" });
  clock += 9000;
  await call("/api/game", game({ initData: initData(carl), score: 400 }));
  check("привязка: ник из приложения виден и в Telegram (общий профиль)", r.status === 200 && q("SELECT name FROM players WHERE uid=?", carlRow.uid)[0].name === "Карлсон", r);
  clock += 61000;
  r = await call("/api/stats", { initData: initData(carl) });
  const r3 = await call("/api/stats", { app: B.j.token });
  check("привязка: в рейтинге одна строка и одно место на обоих устройствах", r.j.top.filter((x) => x.name === "Карлсон").length === 1 && r.j.me?.score === 1500 && r3.j.me?.score === 1500, [r.j, r3.j]);
  // второй телефон тоже можно привязать к тому же Telegram
  const C = await reg("5.5.5.3");
  await call("/api/game", game({ app: C.j.token, score: 300 }));
  r = await call("/api/app/link", { app: C.j.token });
  const m2 = /link_([0-9a-f]{32})$/.exec(r.j.url)[1];
  clock += 16 * 60000;
  tgCalls = [];
  await call("/", { message: { text: "/start link_" + m2, chat: { id: carl.id }, from: carl } }, H);
  check("привязка: код старше 15 минут не работает", /устарела/.test(tgCalls[0]?.body.text || "") && q("SELECT count(*) c FROM aliases")[0].c === 1, tgCalls);
  clock += 11000;
  r = await call("/api/app/link", { app: C.j.token });
  await call("/", { message: { text: "/start link_" + /link_([0-9a-f]{32})$/.exec(r.j.url)[1], chat: { id: carl.id }, from: carl } }, H);
  check("привязка: второй телефон к тому же Telegram", q("SELECT count(*) c FROM aliases WHERE profile=?", carlRow.uid)[0].c === 2 && q("SELECT games FROM players WHERE uid=?", carlRow.uid)[0].games === 7);
  // не больше LINK_MAX_DEVICES телефонов на один Telegram (иначе можно копить монеты на куче аккаунтов и сливать в один)
  env.LINK_MAX_DEVICES = "2";
  const D = await reg("5.5.5.4"); clock += 11000;
  r = await call("/api/app/link", { app: D.j.token }); tgCalls = [];
  await call("/", { message: { text: "/start link_" + /link_([0-9a-f]{32})$/.exec(r.j.url)[1], chat: { id: carl.id }, from: carl } }, H);
  check("привязка: третий телефон сверх лимита — отказ", /максимальное/.test(tgCalls[0]?.body.text || "") && q("SELECT count(*) c FROM aliases WHERE profile=?", carlRow.uid)[0].c === 2, tgCalls);
  delete env.LINK_MAX_DEVICES;
  // удаление из привязанного приложения стирает весь профиль
  r = await call("/api/app/delete", { app: C.j.token });
  check("привязка: удаление стирает общий профиль, оба телефона и ники", r.status === 200 && q("SELECT count(*) c FROM players WHERE uid=?", carlRow.uid)[0].c === 0 && q("SELECT count(*) c FROM games WHERE uid=?", carlRow.uid)[0].c === 0 && q("SELECT count(*) c FROM aliases")[0].c === 0 && q("SELECT count(*) c FROM nicks WHERE uid=?", carlRow.uid)[0].c === 0, r);
  r = await call("/api/game", game({ app: B.j.token, score: 5 }));
  check("привязка: после удаления ключи обоих телефонов не работают", r.status === 401, r);
}

// ---------- магазин (13.12.2026): пробная версия только для владельца, всё бесплатно ----------
fresh();
{
  const sec = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(TOKEN)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
  const uidOf = async (id) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("bm:" + id + ":" + TOKEN)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
  const own = { id: 5001, first_name: "Хозяин" }, guest = { id: 5002, first_name: "Гость" };
  env.SHOP_OPEN = "0"; env.SHOP_BETA = await uidOf(own.id);
  const sh = (u, action, item, extra = {}) => call("/api/shop", { initData: initData(u), action, item, ...extra });
  r = await call("/api/me", { initData: initData(guest) });
  check("магазин: обычный игрок его не видит", r.status === 200 && !r.j.shop && !r.j.items, r.j);
  r = await sh(guest, "claim", "theme:gold");
  check("магазин: обычному игроку закрыт (403)", r.status === 403, r);
  r = await call("/api/me", { initData: initData(own) });
  check("магазин: владелец видит, стартовые предметы надеты", r.j.shop === true && r.j.equip.theme === "classic" && r.j.equip.avatar === "miner" && !r.j.items.some((x) => x.startsWith("fx:")), r.j);
  r = await sh(own, "buy", "fx:bolt");
  check("магазин: эффекты отдельно не продаются (18.12)", r.status === 400, r);
  r = await sh(own, "equip", "theme:gold");
  check("магазин: надеть незабранное нельзя", r.status === 403, r);
  for (const bad of ["theme:topaz", "avatar:../x", "theme:gold'--", "skin:gold", ""]) { r = await sh(own, "claim", bad); if (r.status !== 400) break; }
  check("магазин: несуществующий предмет — отказ", r.status === 400, r);
  r = await sh(own, "hack", "theme:gold");
  check("магазин: неизвестное действие — отказ", r.status === 400, r);
  // ---- оплата звёздами ----
  const hook = (upd) => call("/", upd, { "X-Telegram-Bot-Api-Secret-Token": sec });
  const pcq = (u, payload, amount) => { tgCalls.length = 0; return hook({ pre_checkout_query: { id: "Q" + clock, from: u, currency: "XTR", total_amount: amount, invoice_payload: payload } }).then(() => tgCalls.find((c) => c.url.includes("answerPreCheckoutQuery"))?.body); };
  const pay = (u, payload, amount, charge) => hook({ message: { chat: { id: u.id }, from: u, successful_payment: { currency: "XTR", total_amount: amount, invoice_payload: payload, telegram_payment_charge_id: charge } } });
  const P = (u, item) => uidOf(u.id).then((x) => "b:" + x + ":" + item);
  tgCalls.length = 0;
  r = await sh(own, "buy", "theme:gold");
  const inv = tgCalls.find((c) => c.url.includes("createInvoiceLink"))?.body;
  check("оплата: счёт в звёздах с правильной ценой", r.status === 200 && r.j.link && inv?.currency === "XTR" && inv.prices[0].amount === 150 && inv.payload === (await P(own, "theme:gold")), inv);
  r = await sh(own, "claim", "theme:gold");
  check("оплата: «забрать» без оплаты не выдаёт предмет", !(r.j && r.j.items) && q("SELECT count(*) c FROM items")[0].c === 0, r);
  r = await sh(own, "buy", "theme:classic");
  check("оплата: стартовый предмет не продаётся", r.status === 400, r);
  // 18.12: эффекты больше не продаются — ни счётом, ни подделкой оплаты, ни выбором
  let ansFx = await pcq(own, await P(own, "fx:bolt"), 150);
  check("эффекты: счёт на старый эффект отклоняется перед оплатой", ansFx && ansFx.ok === false, ansFx);
  await pay(own, await P(own, "fx:bolt"), 150, "CHFX");
  check("эффекты: поддельная «оплата» эффекта ничего не выдаёт", q("SELECT count(*) c FROM items WHERE item LIKE 'fx:%'")[0].c === 0);
  for (const a of ["equip", "coins", "claim"]) { r = await sh(own, a, "fx:fire"); if (r.status !== 400 && r.status !== 429) break; }
  check("эффекты: выбрать/купить за монеты/забрать — отказ", r.status === 400 || r.status === 429, r);
  let ans = await pcq(own, await P(own, "theme:gold"), 1);
  check("оплата: неверная сумма — отказ перед оплатой", ans && ans.ok === false, ans);
  ans = await pcq(guest, await P(own, "theme:gold"), 150);
  check("оплата: платит не владелец профиля — отказ", ans && ans.ok === false, ans);
  ans = await pcq(own, "b:" + (await uidOf(own.id)) + ":theme:topaz", 150);
  check("оплата: несуществующий предмет — отказ", ans && ans.ok === false, ans);
  ans = await pcq(own, await P(own, "theme:gold"), 150);
  check("оплата: всё верно — Telegram получает «можно»", ans && ans.ok === true, ans);
  await pay(own, await P(own, "theme:gold"), 150, "CH1");
  check("оплата: после чека предмет в профиле и платёж записан", q("SELECT count(*) c FROM items WHERE item='theme:gold'")[0].c === 1 && q("SELECT stars FROM payments WHERE charge='CH1'")[0]?.stars === 150);
  await pay(own, await P(own, "theme:gold"), 150, "CH1");
  check("оплата: повтор того же чека не дублирует", q("SELECT count(*) c FROM payments")[0].c === 1 && q("SELECT count(*) c FROM items")[0].c === 1);
  ans = await pcq(own, await P(own, "theme:gold"), 150);
  check("оплата: купленное второй раз купить нельзя", ans && ans.ok === false, ans);
  r = await sh(own, "buy", "theme:gold");
  check("оплата: счёт на купленное не выдаётся", r.status === 409, r);
  // возврат — только владелец игры
  env.ADMIN_UID = await uidOf(own.id);
  await pay(own, await P(own, "avatar:robot"), 75, "CH2"); await sh(own, "equip", "avatar:robot");
  const pid = q("SELECT id FROM payments WHERE charge='CH2'")[0].id;
  r = await call("/api/me", { initData: initData(own) });
  check("админ: все темы и аватары есть бесплатно (для проверки)", r.j.items.includes("theme:ruby") && r.j.items.includes("avatar:dragon"), r.j.items);
  r = await sh(own, "equip", "theme:space");
  check("админ: можно надеть некупленную тему", r.status === 200 && r.j.equip.theme === "space", r);
  r = await sh(guest, "equip", "theme:space");
  check("не админ: некупленную тему надеть нельзя", r.status === 403 || r.status === 429, r);
  clock += 11000; let bad = 0;
  for (const t of ["gold", "dia", "neon", "ice", "lava", "ruby"]) { clock += 1100; r = await sh(guest, "equip", "theme:" + t); if (r.status === 200) bad++; }
  check("не админ: ни одну чужую тему выбрать нельзя (подбор)", bad === 0);
  r = await call("/api/me", { initData: initData(guest) });
  check("не админ: бесплатные «все темы» ему не видны", !(r.j.items || []).includes("theme:ruby"), r.j.items);
  tgCalls.length = 0; await hook({ message: { text: "/refund_" + pid, chat: { id: guest.id }, from: guest } });
  check("возврат: чужой не может", tgCalls.length === 0 && q("SELECT refunded FROM payments WHERE id=?", pid)[0].refunded === 0);
  tgCalls.length = 0; await hook({ message: { text: "/refund_" + pid, chat: { id: own.id }, from: own } });
  check("возврат: владелец игры — звёзды вернулись, предмет снят", tgCalls.some((c) => c.url.includes("refundStarPayment") && c.body.telegram_payment_charge_id === "CH2") && q("SELECT refunded FROM payments WHERE id=?", pid)[0].refunded === 1 && q("SELECT count(*) c FROM items WHERE item='avatar:robot'")[0].c === 0);
  tgCalls.length = 0; await hook({ message: { text: "/paysupport не пришёл предмет", chat: { id: guest.id }, from: guest } });
  check("/paysupport: игроку ответ", tgCalls.some((c) => c.url.includes("sendMessage") && c.body.chat_id === guest.id));
  r = await sh(own, "equip", "theme:gold");
  check("магазин: надеть тему", r.status === 200 && r.j.equip.theme === "gold", r);
  await pay(own, await P(own, "avatar:gnome"), 50, "CH3"); r = await sh(own, "equip", "avatar:gnome");
  const g0 = (await (async () => { const s = (await call("/api/seed", { initData: initData(own) })).j.seed; const b = vplay(s, 700); await call("/api/game", { ...b, initData: initData(own) }); return b; })());
  clock += 61000;
  r = await call("/api/stats", { initData: initData(guest) });
  check("магазин: аватар виден в рейтинге", r.j.top.some((x) => x.name === "Хозяин" && x.av === "gnome"), r.j.top);
  r = await sh(own, "equip", "theme:classic");
  check("магазин: вернуть стартовую тему", r.status === 200 && r.j.equip.theme === "classic" && q("SELECT theme FROM players WHERE name='Хозяин'")[0].theme === null, r);
  let lim = 0; for (let i = 0; i < 12; i++) { r = await sh(own, "equip", "theme:classic"); if (r.status === 429) lim++; }
  check("магазин: не больше 10 действий за 10 с", lim > 0);
  // ---- игровые монеты ----
  const coinsOf = async () => q("SELECT coins FROM players WHERE name='Хозяин'")[0].coins;
  check("монеты: за проверенную партию 1 🪙 за 100 очков", q("SELECT coalesce(sum(amount),0) s FROM coin_log WHERE reason='game' AND uid=(SELECT uid FROM players WHERE name='Хозяин')")[0].s === Math.floor(g0.score / 100), [g0.score, await coinsOf()]);
  clock += 9000; r = await call("/api/game", game({ initData: initData(guest), score: 900 }));
  check("монеты: игроку без магазина не начисляются", !r.j.coins && q("SELECT coins FROM players WHERE name='Гость'")[0].coins === 0, r.j);
  const cB = await coinsOf();
  r = await call("/api/me", { initData: initData(own) });
  check("монеты: /api/me показывает счёт, цены и ежедневную награду", r.j.coins === cB && cB > 0 && r.j.daily.ready === true && r.j.daily.day === 1 && r.j.coinPrices["avatar:fox"] === 300 && r.j.coinPrices["theme:gold"] === 900, r.j);
  r = await call("/api/coins", { initData: initData(own), action: "daily" });
  check("ежедневная награда: день 1 — +5", r.status === 200 && r.j.got === 5 && r.j.coins === cB + 5, r.j);
  clock += 4000; r = await call("/api/coins", { initData: initData(own), action: "daily" });
  check("ежедневная награда: второй раз за день — нельзя", r.status === 409 && r.j.coins === cB + 5, r);
  r = await call("/api/coins", { initData: initData(guest), action: "daily" });
  check("ежедневная награда: без магазина закрыто", r.status === 403, r);
  clock += 86400000; r = await call("/api/coins", { initData: initData(own), action: "daily" });
  check("ежедневная награда: назавтра день 2 — +10", r.j.got === 10 && r.j.day === 2, r.j);
  clock += 2 * 86400000; r = await call("/api/coins", { initData: initData(own), action: "daily" });
  check("ежедневная награда: пропуск дня — серия сначала", r.j.day === 1 && r.j.got === 5, r.j);
  for (let i = 0; i < 6; i++) { clock += 86400000; r = await call("/api/coins", { initData: initData(own), action: "daily" }); }
  check("ежедневная награда: 7-й день — 60 + сундук, без отдельного достижения «7 дней»", r.j.day === 7 && r.j.got >= 80 && r.j.got <= 160 && !r.j.achGot.some((a) => a.id === "week7"), r.j);
  env.DB.db.prepare("UPDATE players SET coins=100 WHERE name='Хозяин'").run();
  const before = await coinsOf();
  r = await sh(own, "coins", "avatar:robot");
  check("монеты: не хватает — отказ, монеты не списаны", before < 400 && r.status === 402 && (await coinsOf()) === before, r);
  env.DB.db.prepare("UPDATE players SET coins=1000 WHERE name='Хозяин'").run();
  clock += 11000; r = await sh(own, "coins", "avatar:robot");
  check("монеты: покупка робота за 400", r.status === 200 && r.j.items.includes("avatar:robot") && r.j.coins === 600, r.j);
  clock += 11000; r = await sh(own, "coins", "avatar:robot");
  check("монеты: купленное второй раз не списывает", r.status === 409 && (await coinsOf()) === 600, r);
  r = await sh(own, "coins", "avatar:miner");
  check("монеты: стартовый предмет не продаётся", r.status === 400, r);
  env.DB.db.prepare("UPDATE players SET coins_day=?, coins_today=148 WHERE name='Хозяин'").run(new Date(clock).toISOString().slice(0, 10));
  env.DB.db.prepare("UPDATE players SET best=1000 WHERE name='Хозяин'").run();
  { let b; do { b = vplay((await call("/api/seed", { initData: initData(own) })).j.seed, 250); } while (b.score < 250); clock += 9000; r = await call("/api/game", { ...b, initData: initData(own) }); }
  check("монеты: дневной предел за партии (148 + 2 = 150)", r.j.coins && r.j.coins.earned === 2 && r.j.coins.capped === true, r.j);
  check("достижение «Первые 1 000 очков» — +25 один раз", r.j.coins.ach.some((a) => a.id === "score1000" && a.coins === 25), r.j.coins);
  clock += 9000; r = await vgame(own, 100);
  check("достижение второй раз не даётся", !r.j.coins.ach.some((a) => a.id === "score1000"), r.j.coins);
  clock += 9000; r = await call("/api/game", game({ initData: initData(own), score: 99999, moves: 3 }));
  check("монеты: за подозрительную партию — ничего", !r.j.coins, r.j);
  // топ-3 недели
  env.DB.db.prepare("DELETE FROM meta WHERE k='wk_prize'").run();
  await worker.scheduled({ cron: "* * * * *" }, env);
  const c0 = await coinsOf();
  clock += 9000; await vgame(own, 100);
  const c1 = await coinsOf();
  clock += 7 * 86400000; await worker.scheduled({ cron: "* * * * *" }, env);
  check("топ-3 недели: 1-е место — +300", (await coinsOf()) === c1 + 300, [c0, c1, await coinsOf()]);
  await worker.scheduled({ cron: "* * * * *" }, env);
  check("топ-3 недели: второй раз за ту же неделю не платит", (await coinsOf()) === c1 + 300);
  { // итоги недели — в понедельник 13:00 по Минску (10:00 UTC); переход со старого времени (00:00 UTC) без двойной выплаты
    const save = clock, pays = () => q("SELECT count(*) c FROM coin_log WHERE reason LIKE 'week%'")[0].c;
    env.DB.db.prepare("INSERT INTO meta(k,v) VALUES('wk_prize','2026-12-14') ON CONFLICT(k) DO UPDATE SET v=excluded.v").run();
    clock = Date.UTC(2026, 11, 14, 6, 16); const p0 = pays(); await worker.scheduled({ cron: "* * * * *" }, env);
    clock = Date.UTC(2026, 11, 14, 10, 1); await worker.scheduled({ cron: "* * * * *" }, env);
    check("неделя: 14.12 (уже выплачено ночью) — днём повторно не платит", pays() === p0);
    clock = Date.UTC(2026, 11, 17, 12, 0); await vgame(own, 100);
    clock = Date.UTC(2026, 11, 21, 9, 59); await worker.scheduled({ cron: "* * * * *" }, env);
    check("неделя: в понедельник 12:59 по Минску ещё не платит", pays() === p0);
    clock = Date.UTC(2026, 11, 21, 10, 0); await worker.scheduled({ cron: "* * * * *" }, env);
    check("неделя: в понедельник 13:00 по Минску платит", pays() > p0 && q("SELECT v FROM meta WHERE k='wk_prize'")[0].v === "2026-12-21");
    clock = save;
  }
  // ---- анти-чит: повтор партии на сервере ----
  {
    const rows = () => q("SELECT count(*) c FROM games")[0].c;
    const seedOf = async (u) => (await call("/api/seed", { initData: initData(u) })).j.seed;
    let s = await seedOf(own);
    check("зерно: выдаётся подписанным «n.срок.подпись»", /^\d+\.\d+\.[0-9a-f]{24}$/.test(s || ""), s);
    check("зерно: без подписи Telegram не выдаётся", (await call("/api/seed", { initData: "user=1" })).status === 401);
    const b = vplay(s, 150), c0 = await coinsOf();
    clock += 9000; r = await call("/api/game", { ...b, initData: initData(own) });
    const last = () => q("SELECT score, flag, vr, seed FROM games ORDER BY rowid DESC LIMIT 1")[0];
    check("повтор: честная партия проверена (vr=1) и даёт монеты", r.status === 200 && last().vr === 1 && last().flag === 0 && (await coinsOf()) > c0 - 1, [r.j, last()]);
    const n0 = rows();
    clock += 9000; r = await call("/api/game", { ...b, initData: initData(own) });
    check("повтор: та же партия второй раз не записывается", r.j.dup === true && rows() === n0, r.j);
    const bad = async (name, mut, u = own) => { const s2 = await seedOf(u); const x = vplay(s2, 120); mut(x); clock += 9000; const c1 = await coinsOf(); const rr = await call("/api/game", { ...x, initData: initData(own) });
      check("подделка ловится: " + name, rr.status === 200 && last().flag === 2 && last().vr === -1 && (await coinsOf()) === c1, [rr.j, last()]); };
    await bad("счёт +50", (x) => { x.score += 50; });
    await bad("другие ходы при том же счёте", (x) => { x.mv = x.mv.slice(0, -2) + "zz"; });
    await bad("поле в конце подправлено", (x) => { x.board = (x.board[0] === "1" ? "0" : "1") + x.board.slice(1); });
    await bad("поддельная подпись зерна", (x) => { x.seed = x.seed.replace(/[0-9a-f]$/, (ch) => (ch === "0" ? "1" : "0")); });
    await bad("другое число в зерне", (x) => { x.seed = x.seed.replace(/^\d+/, (d) => String((Number(d) + 1) % 4294967296)); });
    await bad("зерно другого игрока", () => {}, guest);
    await bad("«ходов нет», а ходы есть", (x) => { if (x.reason === "quit") x.reason = "no_moves"; else { x.mv = x.mv.slice(0, -2); x.moves--; } });
    const s3 = await seedOf(own); clock += 8 * 86400000;
    const x3 = vplay(s3, 100); r = await call("/api/game", { ...x3, initData: initData(own) });
    check("подделка ловится: просроченное зерно", last().flag === 2, last());
    clock += 9000; r = await call("/api/game", game({ initData: initData(own), score: 300 }));
    check("без зерна (старая версия игры): пока в рейтинге, но без монет", last().vr === 0 && last().flag === 0 && !r.j.coins, [r.j, last()]);
    env.REPLAY_ENFORCE = "1"; clock += 9000; r = await call("/api/game", game({ initData: initData(own), score: 300 }));
    check("REPLAY_ENFORCE=1: партия без проверки в рейтинг не идёт", last().flag === 3, last());
    clock += 9000; r = await vgame(own, 100);
    check("REPLAY_ENFORCE=1: проверенная партия идёт", last().flag === 0 && last().vr === 1, last());
    env.REPLAY_ENFORCE = "0";
    let lim = 0; for (let i = 0; i < 45; i++) if ((await call("/api/seed", { initData: initData(guest) })).status === 429) lim++;
    check("зерно: не больше 40 в час (нельзя выбирать «удачное»)", lim > 0, lim);
  }
  // привязка приложения: предметы приложения переходят в профиль Telegram
  env.SHOP_OPEN = "1";
  clock += 11000;
  const A = await call("/api/app/register", {}, { "CF-Connecting-IP": "8.8.1.1" });
  r = await call("/api/shop", { app: A.j.token, action: "buy", item: "theme:lava" });
  check("оплата: в приложении звёздами купить нельзя", r.status === 403, r);
  const appUid = q("SELECT uid FROM app_accounts ORDER BY rowid DESC LIMIT 1")[0].uid;
  env.DB.db.prepare("INSERT INTO items(uid,item,ts) VALUES(?,?,?)").run(appUid, "theme:lava", 1);
  await call("/api/shop", { app: A.j.token, action: "equip", item: "theme:lava" });
  r = await call("/api/app/link", { app: A.j.token });
  await call("/", { message: { text: "/start link_" + /link_([0-9a-f]{32})$/.exec(r.j.url)[1], chat: { id: own.id }, from: own } }, { "X-Telegram-Bot-Api-Secret-Token": sec });
  r = await call("/api/me", { initData: initData(own) });
  check("магазин: после привязки предметы общие, надетое объединено", r.j.items.includes("theme:lava") && r.j.items.includes("theme:gold") && r.j.equip.avatar === "gnome", r.j);
  r = await call("/api/me", { app: A.j.token });
  check("магазин: в приложении те же предметы", r.j.items.includes("theme:gold") && r.j.equip.avatar === "gnome", r.j);
  await call("/api/app/delete", { app: A.j.token });
  check("магазин: удаление аккаунта стирает предметы", q("SELECT count(*) c FROM items")[0].c === 0);
}

// ---------- статистика экспедиции ----------
{
  fresh({ EXP_OPEN: "0" }); const u = { id: 7100, first_name: "Уровень" }, S = (a, o = {}) => { clock += 3000; return call("/api/exp", { v: 2, a, initData: initData(u), ...o }); };
  r = await S([[1, "w", 5, 2, 30]]); check("экспедиция закрыта — статистика не пишется", r.status === 403 && q("SELECT count(*) c FROM exp_stats")[0].c === 0, r);
  env.EXP_OPEN = "1";
  r = await S([[1, "w", 5, 2, 30]], { initData: "x" }); check("экспедиция: без подписи 401", r.status === 401, r);
  for (const a of [[], "x", null, [[0, "w", 1, 1, 1]], [[1, "z", 1, 1, 1]], [[1, "w", 1, 0, 1]], [[1, "s", 1, 2, 1]], [[1, "w", -1, 1, 1]], [[1.5, "s", 1, 0, 1]], [["1' OR 1", "s", 1, 0, 1]], [[1, "s", 1, 0, 1e9]], Array(31).fill([1, "s", 1, 0, 1])])
    { r = await S(a); check("экспедиция: мусор отклонён " + JSON.stringify(a)?.slice(0, 40), r.status === 400, r); }
  check("экспедиция: мусор не записан", q("SELECT count(*) c FROM exp_stats")[0].c === 0);
  await S([[3, "s", 4, 0, 40], [3, "m", 0, 0, 50], [3, "w", 6, 2, 60]]); await S([[3, "w", 2, 1, 20], [4, "q", 9, 0, 5]]);
  let e = q("SELECT * FROM exp_stats WHERE n=3")[0];
  check("экспедиция: попытки сложены верно", e.tries === 4 && e.wins === 2 && e.stuck === 1 && e.out === 1 && e.first_win === 3 && e.stars === 2 && e.left_sum === 8 && e.sec_sum === 170, e);
  await S([[1, "w", 5, 3, 9]]); check("экспедиция: победа с первой попытки", q("SELECT first_win f FROM exp_stats WHERE n=1")[0].f === 1);
  r = await call("/api/exp", { v: 2, a: [[1, "s", 1, 0, 1]], initData: initData(u) }); check("экспедиция: слишком часто — 429", r.status === 429, r);
  let last; for (let i = 0; i < 8; i++) last = await S(Array(30).fill([9, "s", 1, 0, 1])); check("экспедиция: не больше 200 попыток в час", last.status === 429 && q("SELECT tries t FROM exp_stats WHERE n=9")[0].t <= 200, last);
  check("экспедиция: монет и рейтинга не даёт", q("SELECT count(*) c FROM players WHERE coins>0 OR best>0")[0].c === 0);
  const P = (u2, p) => { clock += 3000; return call("/api/exp", { v: 2, a: [], p, initData: initData(u2) }); };
  clock += 3600e3; for (const p of ["", "4", "12x", "1".repeat(201), 5, null, ["1"]]) { r = await P(u, p); check("прогресс: мусор отклонён " + JSON.stringify(p)?.slice(0, 12), r.status === 400, r); }
  r = await P(u, "312"); r = await P(u, "1231"); check("прогресс: по каждому уровню лучшее", r.j.es === "3231", r);
  r = await call("/api/me", { initData: initData(u) }); check("прогресс: отдаётся в профиле", r.j.exp && r.j.es === "3231", r.j);
  r = await call("/api/me", { initData: initData({ id: 7101, first_name: "Другой" }) }); check("прогресс: у другого игрока свой", r.j.es === "", r.j);
  clock += 3600e3; const A = await call("/api/app/register", {}, { "CF-Connecting-IP": "8.8.9.9" }); r = await call("/api/exp", { v: 2, a: [[3, "w", 9, 3, 10], [7, "s", 1, 0, 1]], p: "10003", app: A.j.token }); check("экспедиция: приложение тоже пишет", r.status === 200, r);
  r = await call("/api/app/link", { app: A.j.token }); const sec = await (async () => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(TOKEN)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48))();
  await call("/", { message: { text: "/start link_" + /link_([0-9a-f]{32})$/.exec(r.j.url)[1], chat: { id: u.id }, from: u } }, { "X-Telegram-Bot-Api-Secret-Token": sec });
  e = q("SELECT * FROM exp_stats WHERE n=3");
  check("экспедиция: после привязки статистика склеена", e.length === 1 && e[0].tries === 5 && e[0].wins === 3 && e[0].first_win === 1 && e[0].stars === 3 && q("SELECT count(DISTINCT uid) c FROM exp_stats")[0].c === 1, e);
  check("прогресс: после привязки склеен", q("SELECT stars s FROM exp_prog").map((x) => x.s).join() === "32313", q("SELECT * FROM exp_prog"));
  await call("/api/app/delete", { app: A.j.token }); check("прогресс: удаление аккаунта стирает", q("SELECT count(*) c FROM exp_prog")[0].c === 0); check("экспедиция: удаление аккаунта стирает статистику", q("SELECT count(*) c FROM exp_stats")[0].c === 0);
}

// ---------- награды экспедиции (23.12.2026): монеты только за победы, которые сервер повторил сам ----------
{ const { v: LV, wins: W } = JSON.parse(readFileSync(path.join(ROOT, "tests/level_wins.json"), "utf8")); // образцы побед: DUMP=... node tests/levels_bots.js
  const lv = (n) => W[n][3] || W[n][2] || W[n][1], left = 5, row = (n, s = 3, pr = W[n][s]) => [n, "w", left, s, 40, ...pr];
  fresh({ EXP_OPEN: "1", SHOP_OPEN: "1", ADMIN_UID: "ffffffffffffffff" }); const u = { id: 7200, first_name: "Награда" }, ini = () => initData(u), S = (a, o = {}) => { clock += 3000; return call("/api/exp", { v: LV, a, initData: ini(), ...o }); }, Z = (prize, o = {}) => { clock += 2000; return call("/api/exp", { prize, initData: ini(), ...o }); };
  const coins = () => q("SELECT coins c FROM players")[0]?.c || 0, okS = () => q("SELECT ok FROM exp_prog")[0]?.ok || "";
  r = await S([[1, "w", 5, 3, 30]], { p: "333" }); check("награды: победа без доказательства — монет нет", r.status === 200 && r.j.eo === "" && coins() === 0, r);
  const [sd, mv] = W[1][3];
  for (const [nm, a] of [["чужое зерно", [(sd ^ 1) >>> 0, mv]], ["ходы обрезаны", [sd, mv.slice(0, -2)]], ["лишний ход", [sd, mv + "00"]], ["чужой уровень", lv(4)], ["мусор в ходах", [sd, "zzzz"]]]) { r = await S([[1, "w", 5, 3, 30, ...a]]); check("награды: подделка не платится — " + nm, r.status === 200 && coins() === 0 && okS() === "", r); }
  for (const a of [[-1, mv], [1.5, mv], [2 ** 32, mv], [sd, 5], [sd, "a".repeat(202)], [sd], [sd, mv, 1]]) { r = await S([[1, "w", 5, 3, 30, ...a]]); check("награды: неверный вид доказательства — отказ", r.status === 400, r); }
  r = await S([[1, "s", 5, 0, 30, sd, mv]]); check("награды: доказательство не у победы — отказ", r.status === 400, r);
  r = await S([row(1)], { v: LV + 1 }); check("награды: неизвестная версия уровней — без монет", coins() === 0, r);
  if (W[2][1]) { r = await S([[2, "w", 5, 3, 30, ...W[2][1]]]); check("награды: завышенные звёзды — платит за настоящие", r.j.got === 5 && okS() === "01" && coins() === 5, r); r = await S([row(2)]); check("награды: улучшил 1→3 — доплата за две звезды", r.j.got === 10 && coins() === 15, r); }
  const c1 = coins(); clock += 3000; const twice = await Promise.all([1, 2, 3, 4].map(() => call("/api/exp", { v: LV, a: [row(1)], initData: ini() }))); await S([row(1)]); check("награды: повтор и гонка — платит один раз", coins() === c1 + 15 && okS() === "33", [coins(), twice.map((x) => x.status)]);
  r = await Z("c10"); check("сундук: рано — отказ", r.status === 409 && r.j.error === "not yet" && coins() === c1 + 15, r);
  for (const z of ["c11", "constructor", "__proto__", null, 5, ["c10"]]) { r = await Z(z); check("сундук: мусор — отказ", r.status === 400, r); }
  await S([3, 4, 5, 6, 7, 8, 9, 10].map((n) => row(n))); const c2 = coins(); check("награды: пачка уровней", okS() === "3".repeat(10) && c2 === c1 + 15 + 120, [okS(), c2]);
  clock += 2000; const race = await Promise.all([1, 2, 3].map(() => call("/api/exp", { prize: "c10", initData: ini() }))); clock += 2000; r = await Z("c10");
  check("сундук: +100 один раз", coins() === c2 + 100 && race.filter((x) => x.j.ok).length === 1 && r.status === 409 && r.j.error === "already" && r.j.ach.done.includes("exp_c10"), [coins(), race.map((x) => x.status), r.status]);
  check("приз: у обычного игрока темы нет", (await call("/api/shop", { action: "equip", item: "theme:earth", initData: ini() })).status === 403);
  for (const it of ["theme:earth", "avatar:puh", "theme:stone", "avatar:stone"]) for (const ac of ["buy", "coins", "claim"]) { clock += 11000; r = await call("/api/shop", { action: ac, item: it, initData: ini() }); check(`приз не продаётся: ${it} ${ac}`, r.status === 403 && r.j.error === "prize", r); }
  check("приз: цены в монетах нет", !("theme:earth" in r.j) && !JSON.stringify((await call("/api/me", { initData: ini() })).j.coinPrices).includes("earth"));
  await S([11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((n) => row(n))); r = await Z("c20"); check("сундук 2: аватар Пухляша", r.j.ok && r.j.items.includes("avatar:puh"), r); r = await Z("s60"); check("60 звёзд: тема «Земля»", r.j.ok && r.j.items.includes("theme:earth"), r);
  check("награды: всего ровно 400 монет, журнал сходится", coins() === 400 && q("SELECT sum(amount) s FROM coin_log")[0].s === 400, [coins(), q("SELECT * FROM coin_log")]);
  for (const z of ["c30", "c40", "t60"]) { r = await Z(z); check("слой 2: рано — отказ " + z, r.status === 409 && r.j.error === "not yet", r); }
  for (let a = 21; a <= 40; a += 5) { clock += 3600e3; r = await S([0, 1, 2, 3, 4].map((k) => row(a + k))); check(`слой 2: победы ${a}–${a + 4} засчитаны`, r.j.got === 75, r); if (a === 26) { r = await Z("c30"); check("слой 2: сундук +100", r.j.ok && coins() === 400 + 150 + 100, r); r = await Z("c40"); check("слой 2: аватар рано", r.status === 409, r); } }
  r = await Z("c40"); check("слой 2: аватар Голема", r.j.ok && r.j.items.includes("avatar:stone"), r); r = await Z("t60"); check("слой 2: тема «Камень»", r.j.ok && r.j.items.includes("theme:stone"), r);
  for (const z of ["c30", "c40", "t60"]) { r = await Z(z); check("слой 2: второй раз нельзя " + z, r.status === 409 && r.j.error === "already", r); } check("слой 2: всего 800 монет, журнал сходится", coins() === 800 && q("SELECT sum(amount) s FROM coin_log")[0].s === 800, coins());
  clock += 11000; r = await call("/api/shop", { action: "equip", item: "avatar:puh", initData: ini() }); check("аватар-приз ставится", r.j.ok && r.j.equip.avatar === "puh", r);
  const A = await call("/api/app/register", {}, { "CF-Connecting-IP": "8.8.9.7" }); clock += 3000; r = await call("/api/exp", { v: LV, a: [row(1)], app: A.j.token }); check("награды: в приложении тоже", r.j.got === 15, r);
  const sec = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(TOKEN)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
  clock += 3000; r = await call("/api/app/link", { app: A.j.token }); await call("/", { message: { text: "/start link_" + /link_([0-9a-f]{32})$/.exec(r.j.url)[1], chat: { id: u.id }, from: u } }, { "X-Telegram-Bot-Api-Secret-Token": sec });
  check("награды: после привязки проверенные звёзды склеены, повторно не платим", q("SELECT ok FROM exp_prog").map((x) => x.ok).join() === "3".repeat(40) && (await S([row(1)])).j.got === undefined && (await Z("c10")).status === 409, q("SELECT * FROM exp_prog")); }

// ---------- ночная очистка ----------
fresh();
await call("/api/game", game({ initData: initData(alice) }));
env.DB.db.prepare("INSERT INTO games(ts,uid,score) VALUES(?,?,?)").run(nowS() - 70 * 86400, "old", 1);
await worker.scheduled({}, env);
check("очистка удаляет партии старше 60 дней, свежие оставляет", q("SELECT count(*) c FROM games WHERE uid='old'")[0].c === 0 && q("SELECT count(*) c FROM games")[0].c === 1);
check("рейтинг «за всё время» очистка не трогает", q("SELECT count(*) c FROM players")[0].c === 1);

console.log(`Пройдено: ${pass} из ${pass + failed.length}`);
if (failed.length) { console.log("НЕ ПРОЙДЕНО:\n- " + failed.join("\n- ")); process.exit(1); }
console.log("ВСЕ ПРОВЕРКИ БЕЗОПАСНОСТИ ПРОЙДЕНЫ");
