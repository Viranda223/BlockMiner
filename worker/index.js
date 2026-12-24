import { replay } from "./replay.js";
import { levelStars } from "./levels.js";
// Сервер бота Block Miner (Cloudflare Worker).
// Telegram присылает сюда сообщения (webhook). На /start бот отвечает приветствием с кнопками.
// BOT_TOKEN — секрет Cloudflare (кладётся автоматически из GitHub Secrets при деплое).

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) return withAppOrigin(req, await api(url.pathname, req, env));
    if (req.method !== "POST") return new Response("Block Miner bot is running");

    // Проверяем, что запрос действительно от Telegram (секрет задаётся при setWebhook).
    const expected = await webhookSecret(env.BOT_TOKEN);
    if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== expected) {
      return new Response("forbidden", { status: 403 });
    }

    const update = await req.json().catch(() => null);
    const msg = update && update.message;
    try {
      // оплата звёздами: Telegram спрашивает «можно ли продавать» (ответить за 10 с) и потом присылает чек
      if (update && update.pre_checkout_query) await preCheckout(env, update.pre_checkout_query);
      else if (msg && msg.successful_payment) await paid(env, msg);
      else if (msg && typeof msg.text === "string" && /^\/(paysupport|refund_\d+)(@\w+)?(\s|$)/.test(msg.text.trim())) await payCommand(env, msg);
      else if (msg && typeof msg.text === "string" && msg.text.startsWith("/start")) {
        const lk = /^\/start(?:@\w+)?\s+link_([0-9a-f]{32})$/.exec(msg.text.trim());
        if (lk && msg.from && msg.from.id) await linkFromBot(env, msg, lk[1]);
        else await welcome(env, msg);
      }
    } catch (e) {
      console.log("handler error", e && e.message);
    }
    return new Response("ok");
  },

  // Ежедневная очистка: удаляем статистику старше STATS_KEEP_DAYS дней и старые счётчики.
  async scheduled(event, env) {
    if (event && event.cron === "* * * * *") { await weeklyPrize(env).catch((e) => console.log("weeklyPrize", e && e.message)); return sendTopNews(env); }
    const keep = parseInt(env.STATS_KEEP_DAYS || "60", 10);
    const cutoff = Math.floor(Date.now() / 1000) - keep * 86400;
    await env.DB.prepare("DELETE FROM games WHERE ts < ?").bind(cutoff).run();
    await env.DB.prepare("DELETE FROM coin_log WHERE ts < ?").bind(cutoff).run();
    await env.DB.prepare("DELETE FROM exp_stats WHERE last_ts < ?").bind(cutoff).run();
    const oldDay = new Date((cutoff - 86400) * 1000).toISOString().slice(0, 10);
    await env.DB.prepare("DELETE FROM daily_counter WHERE day < ?").bind(oldDay).run();
  },
};

function api(path, req, env) {
  if (path === "/api/game") return saveGame(req, env);
  if (path === "/api/stats") return getStats(req, env);
  if (path === "/api/settings") return saveSettings(req, env);
  if (path === "/api/share") return prepareShare(req, env);
  if (path === "/api/welcome") return welcomePm(req, env);
  if (path === "/api/app/register") return appRegister(req, env);
  if (path === "/api/app/name") return rename(req, env, true);
  if (path === "/api/name") return rename(req, env, false);
  if (path === "/api/me") return getMe(req, env);
  if (path === "/api/app/link") return appLink(req, env);
  if (path === "/api/shop") return shop(req, env);
  if (path === "/api/coins") return coinsApi(req, env);
  if (path === "/api/seed") return seedApi(req, env);
  if (path === "/api/exp") return expApi(req, env);
  if (path === "/api/app/delete") return appDelete(req, env);
  return new Response("not found", { status: 404 });
}
// Android-приложение (Capacitor) открывает игру с адреса https://localhost — ему тоже разрешаем читать ответы
// (без подписи Telegram сервер отдаёт только общий топ, записать партию нельзя).
const APP_ORIGINS = ["https://localhost"];
function withAppOrigin(req, res) {
  const o = req.headers.get("Origin");
  if (o && APP_ORIGINS.includes(o) && res.headers.has("Access-Control-Allow-Origin")) {
    const h = new Headers(res.headers); h.set("Access-Control-Allow-Origin", o); h.set("Vary", "Origin");
    return new Response(res.body, { status: res.status, headers: h });
  }
  return res;
}

/* ---------- Язык (12.12.2026): русский для ru/uk/be/kk/ky, иначе английский. Игра присылает свой выбор (d.lang). ---------- */
// язык неизвестен (старая версия приложения, нет language_code) — русский, как было до 12.12
const langOf = (code) => (!code || /^(ru|uk|be|kk|ky)(\b|_|$)/i.test(String(code)) ? "ru" : "en");
const pickLang = (d, code) => (d && (d.lang === "ru" || d.lang === "en") ? d.lang : langOf(code));

/* ---------- Статистика партий и рейтинг ---------- */
// Все запросы от игры — POST text/plain JSON (без CORS-предзапроса), ответ читается благодаря Allow-Origin.
const corsH = (env) => ({ "Access-Control-Allow-Origin": env.GAME_ORIGIN || "*", "Content-Type": "application/json; charset=utf-8" });
const json = (env, data, status = 200) => new Response(JSON.stringify(data), { status, headers: corsH(env) });
const now = () => Math.floor(Date.now() / 1000);

async function readBody(req) {
  const raw = await req.text();
  if (raw.length > 16000) throw new Error("too big"); // ходы партии: 2 символа на ход
  return JSON.parse(raw || "{}");
}

// Итог партии. Защита места: дневной потолок записей STATS_DAILY_CAP, автоочистка в scheduled().
async function saveGame(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    // 1) Только с настоящей подписью Telegram или ключом аккаунта приложения (анонимные запросы не тратят лимиты).
    const user = await authUser(env, d, true);
    if (!user) return json(env, { error: "auth" }, 401);

    const int = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
    const str = (v, max, re) => (typeof v === "string" && re.test(v) ? v.slice(0, max) : null);
    const score = int(d.score, 1e9), moves = int(d.moves, 1e6), lines = int(d.lines, 1e6),
      combo = int(d.maxCombo, 1e4), dur = int(d.dur, 864000), t = now();

    // 2) Не чаще одной партии в MIN_GAME_GAP секунд с одного аккаунта — проверка в памяти воркера,
    //    без лишнего обращения к базе (под пиковой нагрузкой база — узкое место).
    const gap = parseInt(env.MIN_GAME_GAP || "8", 10);
    const last = recentGames.get(user.uid);
    if (last && t - last < gap) return json(env, { error: "too often" }, 429);
    recentGames.set(user.uid, t);
    if (recentGames.size > 20000) recentGames.clear();

    // 3) Общий дневной потолок записей (контроль места). Счётчик читается из базы не чаще раза в 30 с.
    const day = new Date().toISOString().slice(0, 10);
    const cap = parseInt(env.STATS_DAILY_CAP || "12000", 10);
    const used = await cached(env, "counter-" + day, 30, async () => {
      const r = await env.DB.prepare("SELECT n FROM daily_counter WHERE day=?").bind(day).first();
      return r ? r.n : 0;
    });
    if (used >= cap) return json(env, { ok: true, capped: true });

    // 4) Проверка правдоподобия: очки не могут быть больше, чем позволяют правила игры.
    let flag = plausible({ score, moves, lines, combo, dur }) ? 0 : 1;
    // 4б) Повтор партии: сервер сам переигрывает ходы по своему зерну и сверяет счёт (см. replay.js).
    const chk = await verifyGame(env, user.uid, d, { score, moves, lines, combo, t });
    if (chk.dup) return json(env, { ok: true, dup: true }); // эту партию уже записали (повторная отправка)
    if (chk.vr < 0 && !flag) flag = 2;
    if (chk.vr === 0 && !flag && env.REPLAY_ENFORCE === "1") flag = 3;
    if (chk.vr < 0) console.log("replay mismatch", user.uid, chk.why);

    // 5) Новый лидер рейтинга? (только честная, законченная партия). Чтобы не читать базу на каждой партии,
    //    сначала сравниваем с лидером из таблицы мест в памяти: она может отставать, но рекорд только растёт,
    //    поэтому «не больше старого лидера» — точно не новый лидер. (Отдельный ключ кэша, таблицу мест не трогаем.)
    let newTop = false;
    if (!flag && score > 0) { // рейтинг общий (Telegram + приложение) — лидер может быть из любой версии
      const memTop = await cached(env, "top1", 60, async () => {
        const r = await env.DB.prepare("SELECT max(best) m FROM players WHERE hidden=0 AND games>0").first();
        return (r && r.m) || 0;
      }).catch(() => 0);
      if (score > memTop) {
        const r = await env.DB.prepare(
          "SELECT (SELECT max(best) FROM players WHERE hidden=0 AND games>0 AND uid<>?) top, (SELECT best FROM players WHERE uid=?) mine, (SELECT hidden FROM players WHERE uid=?) h"
        ).bind(user.uid, user.uid, user.uid).first().catch(() => null);
        // был не первым (его прежний рекорд не выше остальных), стал первым, не скрыт; рейтинг не пустой
        newTop = !!r && r.top > 0 && score > r.top && (r.mine || 0) <= r.top && !r.h;
      }
    }

    // Всё одной пачкой — одно обращение к базе на партию.
    const stmts = [
      env.DB.prepare("INSERT INTO daily_counter(day,n) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET n=n+1").bind(day),
      env.DB.prepare(
        "INSERT INTO games(ts,gid,uid,score,moves,lines,max_combo,dur,revived,reason,board,tray,ver,flag,seed,vr) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
      ).bind(
        t, str(d.gid, 16, /^[a-z0-9]+$/), user.uid, score, moves, lines, combo, dur,
        d.revived ? 1 : 0, d.reason === "quit" ? "quit" : "no_moves",
        str(d.board, 64, /^[01]{64}$/), str(d.tray, 200, /^[01,;|]*$/), str(d.ver, 24, /^[\w.-]+$/), flag, chk.seed, chk.vr
      ),
    ];
    if (!flag) {
      stmts.push(env.DB.prepare(
        `INSERT INTO players(uid,name,best,games,total_score,best_combo,best_lines,first_ts,last_ts,pm,tg_id,src,lang) VALUES(?,?,?,1,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(uid) DO UPDATE SET name=${KEEP_NAME}, pm=${KEEP_PM}, tg_id=${KEEP_TGID}, lang=excluded.lang, best=max(best,excluded.best), games=games+1,
           total_score=total_score+excluded.total_score, best_combo=max(best_combo,excluded.best_combo),
           best_lines=max(best_lines,excluded.best_lines), last_ts=excluded.last_ts`
      ).bind(user.uid, user.name, score, score, combo, lines, t, t, user.pm, user.pm ? user.tgId : null, user.src, pickLang(d, user.langCode)));
    } else {
      // подозрительная партия: в рейтинг не идёт, но время фиксируем (ограничение частоты работает и для них)
      stmts.push(env.DB.prepare(
        `INSERT INTO players(uid,name,first_ts,last_ts,pm,tg_id,src,lang) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(uid) DO UPDATE SET last_ts=excluded.last_ts, pm=${KEEP_PM}, tg_id=${KEEP_TGID}, lang=excluded.lang`
      ).bind(user.uid, user.name, t, t, user.pm, user.pm ? user.tgId : null, user.src, pickLang(d, user.langCode)));
    }
    if (newTop) {
      // ставим (или обновляем) рассылку; сами сообщения уходят по минутному расписанию — sendTopNews()
      stmts.push(env.DB.prepare(
        "INSERT INTO meta(k,v) VALUES('bc_score',?),('bc_uid',?),('bc_ts',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v"
      ).bind(String(score), user.uid, String(t)));
    }
    try { await env.DB.batch(stmts); }
    catch (e) { if (chk.seed && /UNIQUE/i.test(String(e && e.message))) return json(env, { ok: true, dup: true }); throw e; }
    if (newTop) memCache.clear();
    // монеты за партию и достижения — только честная партия и пока только тем, кому открыт магазин
    let coins = null;
    // монеты — только за партию, которую сервер сам переиграл и счёт сошёлся (vr=1)
    if (!flag && chk.vr === 1 && shopOpen(env, user.uid)) coins = await awardGame(env, user.uid, { score, combo, lines, moves }).catch((e) => { console.log("awardGame", e && e.message); return null; });
    return json(env, coins ? { ok: true, coins } : { ok: true });
  } catch (e) {
    console.log("saveGame", e && e.message);
    return json(env, { error: "bad" }, 400);
  }
}

// При обновлении игрока: имя из Telegram не затирает ник, заданный вручную; партии из привязанного приложения
// (excluded.src='app') не меняют имя и Telegram-признаки (разрешение писать, id для оповещений) профиля.
const KEEP_NAME = "CASE WHEN custom_name=1 OR excluded.src<>'tg' THEN name ELSE excluded.name END";
const KEEP_PM = "CASE WHEN excluded.src='tg' THEN excluded.pm ELSE pm END";
const KEEP_TGID = "CASE WHEN excluded.src='tg' THEN excluded.tg_id ELSE tg_id END";

// Верхняя граница очков по правилам: за ход максимум 9 клеток; за ход с линиями cnt²·10·комбо,
// а cnt² ≤ 6·cnt (максимум 6 линий за ход) → сумма за линии ≤ 60·комбо·линии.
function plausible({ score, moves, lines, combo, dur }) {
  if (moves < 1) return score === 0;
  if (score < moves) return false;                 // каждый ход даёт минимум 1 очко
  if (lines > moves * 6) return false;             // не больше 6 линий за ход
  if (combo > lines || combo > moves) return false;
  if (score > 9 * moves + 60 * combo * lines) return false;
  if (dur + 5 < moves * 0.25) return false;        // ход занимает хотя бы четверть секунды
  return true;
}

// Личная статистика + рейтинг. period: day | week | all.
// Пока игроков меньше RATING_DAILY_FROM — только постоянный рейтинг «за всё время» (mode: "all").
async function getStats(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    // Таблица мест собирается раз в минуту и раздаётся из памяти: открытие рейтинга почти не тратит лимит базы.
    // рейтинг ОДИН на всех: игроки Telegram и приложения вместе (решение владельца 11.12.2026);
    // раздельные только аккаунты (имя из Telegram / ник приложения)
    const user = await authUser(env, d);
    const all = await cachedBoard(env, "all");
    const total = all.players;
    const from = parseInt(env.RATING_DAILY_FROM || "300", 10);
    const mode = total >= from ? "periods" : "all";
    let period = mode === "all" ? "all" : ["day", "week", "all"].includes(d.period) ? d.period : "day";

    const myUid = user && user.uid;
    const [board, p] = await Promise.all([
      period === "all" ? all : cachedBoard(env, period),
      // при перегрузке базы личные данные пропускаем, но рейтинг всё равно отдаём
      user ? env.DB.prepare("SELECT * FROM players WHERE uid=?").bind(user.uid).first().catch(() => null) : null,
    ]);
    let me = null, personal = null, myScore = null;
    const tgId = user && user.pm ? user.tgId : null;
    if (user && user.src === "tg" && p && (p.pm !== user.pm || p.tg_id !== tgId)) await env.DB.prepare("UPDATE players SET pm=?, tg_id=? WHERE uid=?").bind(user.pm, tgId, user.uid).run().catch(() => {});
    if (user && p) {
      personal = { best: p.best, games: p.games, avg: p.games ? Math.round(p.total_score / p.games) : 0, bestCombo: p.best_combo, hidden: !!p.hidden };
      if (p.games > 0) myScore = period === "all" ? p.best : await periodBest(env, user.uid, period).catch(() => null);
    }
    // свой свежий результат подмешиваем сразу (таблица в памяти может отставать до минуты)
    let rows = board.rows;
    if (myUid) {
      rows = rows.filter((r) => r.uid !== myUid);
      if (myScore != null && p && !p.hidden && p.games > 0) {
        const mine = { uid: myUid, name: p.name || "Игрок", score: myScore, av: p.avatar };
        let i = 0; while (i < rows.length && rows[i].score >= myScore) i++;
        rows = rows.slice(0, i).concat([mine], rows.slice(i));
      }
    }
    if (myScore != null) {
      let above = 0; for (const r of rows) { if (r.uid !== myUid && r.score > myScore) above++; else if (r.score <= myScore) break; }
      me = { score: myScore, place: above + 1 };
    }
    const top = rows.slice(0, 10).map((r) => ({ name: r.name, score: r.score, me: !!myUid && r.uid === myUid, av: r.av || undefined }));
    return json(env, { mode, period, top, me, personal }); // число игроков наружу не отдаём (решение владельца 11.12)
  } catch (e) {
    console.log("getStats", e && e.message);
    return json(env, { error: "bad" }, 400);
  }
}

async function saveSettings(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    const user = await authUser(env, d);
    if (!user) return json(env, { error: "auth" }, 401);
    await env.DB.prepare(
      "INSERT INTO players(uid,name,hidden,first_ts,last_ts,src) VALUES(?,?,?,?,?,?) ON CONFLICT(uid) DO UPDATE SET hidden=excluded.hidden"
    ).bind(user.uid, user.name, d.hidden ? 1 : 0, now(), now(), user.src).run();
    memCache.clear();
    return json(env, { ok: true, hidden: !!d.hidden });
  } catch (e) {
    return json(env, { error: "bad" }, 400);
  }
}

function periodStart(period) {
  const n = new Date(Date.now());
  if (period === "day") return Math.floor(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()) / 1000);
  return Math.floor(weekStartMs(Date.now()) / 1000);
}
// Неделя рейтинга: с понедельника 13:00 по Минску (10:00 UTC) — решение владельца 14.12 (итоги не ночью)
const WEEK_RESET_UTC_H = 10;
function weekStartMs(ms) {
  const d = new Date(ms), dow = (d.getUTCDay() + 6) % 7;
  let s = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow, WEEK_RESET_UTC_H);
  if (s > ms) s -= 7 * 86400000;
  return s;
}

async function periodBest(env, uid, period) {
  const r = await env.DB.prepare("SELECT max(score) m FROM games WHERE uid=? AND ts>=? AND flag=0").bind(uid, periodStart(period)).first();
  return r && r.m != null ? r.m : null;
}


// Кэш в памяти воркера (до 60 секунд), чтобы частые открытия рейтинга не тратили лимит чтений базы.
// (Cache API на адресах *.workers.dev не работает, поэтому кэш — в памяти.)
const memCache = new Map();
const recentGames = new Map(); // uid → время последней партии (ограничение частоты)
const cacheKey = (env, k) => k;
async function cached(env, k, ttl, fn) {
  const hit = memCache.get(k);
  if (hit && hit.exp > Date.now()) return hit.val;
  const val = await fn();
  memCache.set(k, { val, exp: Date.now() + ttl * 1000 });
  if (memCache.size > 50) memCache.delete(memCache.keys().next().value);
  return val;
}
// Полная таблица мест (по убыванию счёта). Для «за всё время» — из players (там же число игроков),
// для дня/недели — лучшие партии периода. Обновляется не чаще раза в минуту на копию воркера.
const cachedBoard = (env, period) => cached(env, "board-" + period + (period === "all" ? "" : "-" + periodStart(period)), 60, async () => {
  if (period === "all") {
    const r = await env.DB.prepare("SELECT uid, coalesce(name,'Игрок') name, best score, hidden, avatar av FROM players WHERE games>0 ORDER BY best DESC").all();
    const res = r.results || [];
    return { players: res.length, rows: res.filter((x) => !x.hidden).map(({ uid, name, score, av }) => ({ uid, name, score, av })) };
  }
  const r = await env.DB.prepare(
    `SELECT g.uid uid, coalesce(p.name,'Игрок') name, max(g.score) score, p.avatar av FROM games g JOIN players p ON p.uid=g.uid
       WHERE g.ts>=? AND g.flag=0 AND p.hidden=0 GROUP BY g.uid ORDER BY score DESC`
  ).bind(periodStart(period)).all();
  return { players: 0, rows: r.results || [] };
});

// «Поделиться результатом»: готовим красивую карточку от имени бота (баннер + текст + кнопка «Играть»),
// игра показывает её через Telegram.WebApp.shareMessage — без голой ссылки в тексте.
const recentShares = new Map();
// Карточка-приглашение: кнопка «Пригласить друга» на экране итогов (через игру: shareMessage).
const inviteCaption = (lang) => lang === "en" ?
  "🎮 Found an addictive puzzle game in Telegram — Block Miner ⛏\n\n" +
  "Drop blocks on the board and complete full lines — they burn and give you points. " +
  "It runs right inside Telegram, nothing to download.\n\n" +
  "Give it a try — you'll be hooked from the first game! 👇" :
  "🎮 Нашёл в Telegram залипательную головоломку — Block Miner ⛏\n\n" +
  "Ставишь блоки на поле, собираешь целые линии — они сгорают и приносят очки. " +
  "Играется прямо в Telegram, ничего скачивать не надо.\n\n" +
  "Попробуй — затягивает с первой партии! 👇"; // без очков — просто приглашение (решение владельца)
const inviteMarkup = (env, lang) => ({ inline_keyboard: [[{ text: lang === "en" ? "▶ Play Block Miner" : "▶ Играть в Block Miner", url: "https://t.me/" + env.BOT_USERNAME + "?startapp=share" }]] });
async function prepareShare(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    const user = await userInfo(env, d.initData);
    if (!user) return json(env, { error: "auth" }, 401);
    const t = now(), last = recentShares.get(user.uid);
    if (last && t - last < 3) return json(env, { error: "too often" }, 429);
    recentShares.set(user.uid, t); if (recentShares.size > 20000) recentShares.clear();
    const lang = pickLang(d, user.langCode), caption = inviteCaption(lang);
    const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/savePreparedInlineMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user_id: user.tgId,
        result: {
          type: "photo", id: "s" + t.toString(36) + Math.random().toString(36).slice(2, 8),
          photo_url: env.BANNER_URL, thumbnail_url: env.BANNER_URL, caption,
          reply_markup: inviteMarkup(env, lang),
        },
        allow_user_chats: true, allow_bot_chats: false, allow_group_chats: true, allow_channel_chats: true,
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!j.ok || !j.result || !j.result.id) { console.log("share", j.description); return json(env, { error: "telegram" }, 502); }
    return json(env, { id: j.result.id });
  } catch (e) {
    return json(env, { error: "bad" }, 400);
  }
}

// Игрок разрешил боту писать (штатное окно Telegram): присылаем первое сообщение — так в списке чатов появляется чат с ботом.
// Без разрешения Telegram не даст боту написать (ошибка 403) — тогда ничего не записываем. Один раз на игрока.
const recentWelcome = new Map();
async function welcomePm(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    const user = await userInfo(env, d.initData);
    if (!user) return json(env, { error: "auth" }, 401);
    const t = now(), last = recentWelcome.get(user.uid);
    if (last && t - last < 10) return json(env, { error: "too often" }, 429);
    recentWelcome.set(user.uid, t); if (recentWelcome.size > 20000) recentWelcome.clear();
    const row = await env.DB.prepare("SELECT pm FROM players WHERE uid=?").bind(user.uid).first().catch(() => null);
    if (row && row.pm === 1) return json(env, { ok: true, sent: false });
    const lang = pickLang(d, user.langCode);
    const r = await tg(env, "sendMessage", {
      chat_id: user.tgId,
      text: lang === "en"
        ? "Done! ✅ The game is now in your chat list — tap “Play” whenever you want to come back.\n\nIf you don't need messages, just mute this chat."
        : "Готово! ✅ Игра теперь в списке твоих чатов — жми «Играть», когда захочешь вернуться.\n\nЕсли сообщения не нужны, просто выключи звук этого чата.",
      reply_markup: { inline_keyboard: [[{ text: lang === "en" ? "▶ Play" : "▶ Играть", web_app: { url: env.GAME_URL } }]] },
    });
    if (!r.ok) return json(env, { ok: true, sent: false });
    await env.DB.prepare(
      "INSERT INTO players(uid,name,first_ts,last_ts,pm,tg_id,lang) VALUES(?,?,?,?,1,?,?) ON CONFLICT(uid) DO UPDATE SET pm=1, tg_id=excluded.tg_id, lang=excluded.lang"
    ).bind(user.uid, user.name, t, t, user.tgId, lang).run().catch(() => {});
    return json(env, { ok: true, sent: true });
  } catch (e) {
    return json(env, { error: "bad" }, 400);
  }
}

/* ---------- Аккаунты Android-приложения (11.12.2026) ----------
   Без регистрации: при первом запуске приложение получает ник userN и секретный ключ (хранится только в телефоне,
   на сервере — его хэш). Ключ — вместо подписи Telegram. Рейтинг общий с Telegram; players.src='app' — только пометка. */
async function sha256hex(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const randHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const appUsers = new Map(); // хэш ключа → игрок (кэш 5 минут, чтобы не читать базу на каждый запрос)
// fresh=true — без кэша (запись партии, ник, привязка, удаление): после привязки к Telegram аккаунт приложения
// сразу пишет в общий профиль, а не в свой старый.
async function authUser(env, d, fresh) {
  if (d && typeof d.app === "string") return appUser(env, d.app, fresh);
  return userInfo(env, d && d.initData);
}
// uid — профиль (общий с Telegram, если приложение привязано), login — сам аккаунт приложения.
async function appUser(env, token, fresh) {
  if (!/^a1\.[0-9a-f]{64}$/.test(token)) return null;
  const h = await sha256hex(token);
  const hit = appUsers.get(h);
  if (!fresh && hit && hit.exp > Date.now()) return hit.user;
  const r = await env.DB.prepare(
    "SELECT a.uid login, coalesce(al.profile, a.uid) uid, p.name name FROM app_accounts a LEFT JOIN aliases al ON al.uid=a.uid LEFT JOIN players p ON p.uid=coalesce(al.profile, a.uid) WHERE a.token_hash=?"
  ).bind(h).first();
  const user = r ? { uid: r.uid, login: r.login, linked: r.uid !== r.login, name: r.name, pm: 0, tgId: null, src: "app" } : null;
  appUsers.set(h, { user, exp: Date.now() + 60000 });
  if (appUsers.size > 20000) appUsers.clear();
  return user;
}
// Автоматический ник «прозвище в стиле шахты» (вариант B владельца, 11.12.2026): ХитрыйКрот, ЗолотойГном…
// Если занято — добавляем число: ХитрыйКрот7. Все сочетания ≤ 12 букв (+ до 3 цифр ≤ 16) и проходят checkNick (проверено тестом).
const NICK_ADJ = ["Хитрый", "Быстрый", "Золотой", "Ловкий", "Смелый", "Весёлый", "Тихий", "Алмазный", "Огненный", "Звёздный", "Стальной", "Ночной", "Шустрый", "Мудрый", "Удалой", "Бравый", "Лихой", "Рыжий"];
const NICK_NOUN = ["Крот", "Гном", "Бур", "Шахтёр", "Алмаз", "Енот", "Барсук", "Лис", "Ёж", "Рубин", "Изумруд", "Молот", "Медведь", "Волк", "Филин", "Кот"];
// английские прозвища — для игроков на английском (SlyMole, GoldenGnome…)
const NICK_ADJ_EN = ["Sly", "Swift", "Golden", "Lucky", "Brave", "Jolly", "Silent", "Diamond", "Fiery", "Starry", "Steel", "Night", "Nimble", "Wise", "Bold", "Wild", "Rusty", "Cosmic"];
const NICK_NOUN_EN = ["Mole", "Gnome", "Drill", "Miner", "Gem", "Raccoon", "Badger", "Fox", "Hedgehog", "Ruby", "Emerald", "Hammer", "Bear", "Wolf", "Owl", "Cat"];
function funNick(withNum, lang) {
  const A = lang === "en" ? NICK_ADJ_EN : NICK_ADJ, B = lang === "en" ? NICK_NOUN_EN : NICK_NOUN;
  let n;
  do { n = A[rnd(A.length)] + B[rnd(B.length)]; } while (n.length > 12);
  return withNum ? n + (2 + rnd(withNum)) : n;
}
function rnd(k) { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % k; }
// Ники уникальны для всех (Telegram и приложение): таблица nicks, один ник на профиль.
// Занятый ник — ошибка UNIQUE (вся пачка откатывается, старый ник остаётся за игроком).
const nickStmts = (env, uid, key) => [
  env.DB.prepare("DELETE FROM nicks WHERE uid=?").bind(uid),
  env.DB.prepare("INSERT INTO nicks(key,uid) VALUES(?,?)").bind(key, uid),
];
const isUnique = (e) => /UNIQUE/i.test(String(e && e.message));
// Занимает свободное прозвище за профилем uid.
async function claimFunNick(env, uid, lang) {
  for (let i = 0; i < 8; i++) {
    const name = funNick(i === 0 ? 0 : i < 4 ? 98 : 998, lang);
    try { await env.DB.batch(nickStmts(env, uid, nickKey(name))); return name; } catch (e) { if (!isUnique(e)) throw e; }
  }
  const name = (lang === "en" ? "Miner" : "Шахтёр") + randHex(3);
  await env.DB.batch(nickStmts(env, uid, nickKey(name)));
  return name;
}
const recentReg = new Map(); // IP → [число регистраций, начало часа] (в памяти, IP нигде не сохраняется)
async function appRegister(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const t = now(), ip = req.headers.get("CF-Connecting-IP") || "?";
    const rr = recentReg.get(ip);
    const hourLimit = parseInt(env.APP_REG_PER_HOUR || "5", 10);
    if (rr && t - rr[1] < 3600 && rr[0] >= hourLimit) return json(env, { error: "too often" }, 429);
    recentReg.set(ip, rr && t - rr[1] < 3600 ? [rr[0] + 1, rr[1]] : [1, t]);
    if (recentReg.size > 20000) recentReg.clear();
    // общий дневной потолок новых аккаунтов (защита базы от заваливания)
    const day = "reg:" + new Date().toISOString().slice(0, 10);
    const c = await env.DB.prepare("SELECT n FROM daily_counter WHERE day=?").bind(day).first();
    if (c && c.n >= parseInt(env.APP_REG_DAILY_CAP || "20000", 10)) return json(env, { error: "busy" }, 503);
    let d = {}; try { d = await readBody(req); } catch {}
    const lang = pickLang(d, "");
    const token = "a1." + randHex(32), uid = "ap" + randHex(7);
    await env.DB.prepare("INSERT INTO app_accounts(uid,token_hash,created) VALUES(?,?,?)").bind(uid, await sha256hex(token), t).run();
    const name = await claimFunNick(env, uid, lang);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO players(uid,name,src,pm,first_ts,last_ts,lang) VALUES(?,?,'app',0,?,?,?)").bind(uid, name, t, t, lang),
      env.DB.prepare("INSERT INTO daily_counter(day,n) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET n=n+1").bind(day),
    ]);
    return json(env, { token, name });
  } catch (e) {
    console.log("appRegister", e && e.message);
    return json(env, { error: "bad" }, 400);
  }
}
// Удаление аккаунта приложения и всех его данных (требование Google Play: удаление из приложения + страница в интернете)
async function appDelete(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    const user = typeof d.app === "string" ? await appUser(env, d.app, true) : null;
    if (!user) return json(env, { error: "auth" }, 401);
    // профиль целиком: если приложение привязано к Telegram — это общий профиль (рекорд, статистика, ник)
    const P = user.uid;
    await env.DB.batch([
      env.DB.prepare("DELETE FROM games WHERE uid=?").bind(P),
      env.DB.prepare("DELETE FROM players WHERE uid=?").bind(P),
      env.DB.prepare("DELETE FROM nicks WHERE uid=?").bind(P),
      env.DB.prepare("DELETE FROM items WHERE uid=?").bind(P),
      env.DB.prepare("DELETE FROM ach WHERE uid=?").bind(P),
      env.DB.prepare("DELETE FROM exp_stats WHERE uid=?").bind(P),
      env.DB.prepare("DELETE FROM exp_prog WHERE uid=?").bind(P),
      env.DB.prepare("DELETE FROM coin_log WHERE uid=?").bind(P),
      env.DB.prepare("DELETE FROM link_tokens WHERE uid=? OR uid IN (SELECT uid FROM aliases WHERE profile=?)").bind(user.login, P),
      env.DB.prepare("DELETE FROM app_accounts WHERE uid=? OR uid IN (SELECT uid FROM aliases WHERE profile=?)").bind(user.login, P),
      env.DB.prepare("DELETE FROM aliases WHERE uid=? OR profile=?").bind(user.login, P),
    ]);
    appUsers.clear(); memCache.clear();
    return json(env, { ok: true });
  } catch (e) {
    console.log("appDelete", e && e.message);
    return json(env, { error: "bad" }, 400);
  }
}
// Проверка ника: 3–16 символов, буквы/цифры/_ . -, без мата, без «userN» (это ники по умолчанию) и без служебных слов.
const BAD_NICK = /(ху[йяеёи]|пизд|п[иі]дор|пидр|ебан|ебат|ебал|ебл|ёб|бля|сука|суки|сучк|мудак|мудил|гандон|залуп|шлюх|дроч|жоп|говн|чмо|fuck|shit|bitch|cunt|pussy|nigg|faggot|whore|slut|porn|порн|секс|hitler|гитлер|nazi|admin|админ|moder|модер|support|поддержк|telegram|телеграм|blockminer|official)/;
function nickKey(n) {
  // нижний регистр + латинские «двойники» русских букв, чтобы не обходили фильтр и не делали похожих ников
  const map = { a: "а", b: "в", c: "с", e: "е", h: "н", k: "к", m: "м", o: "о", p: "р", t: "т", x: "х", y: "у", "0": "о", "3": "з", ё: "е" };
  return n.toLowerCase().replace(/[abcehkmoptxy03ё]/g, (ch) => map[ch] || ch).replace(/[_.\-]/g, "");
}
const NICK_MSG_EN = {
  "Ник не задан": "Nickname is empty", "От 3 до 16 символов": "3 to 16 characters",
  "Только буквы, цифры и знаки _ . -": "Only letters, digits and _ . -",
  "Такой ник выдаётся автоматически — придумай другой": "Such nicknames are given automatically — choose another one",
  "Такой ник нельзя — выбери другой": "This nickname isn't allowed — choose another one",
  "Подожди немного и попробуй снова": "Please wait a little and try again", "Этот ник уже занят": "This nickname is already taken",
};
const nickMsg = (m, lang) => (lang === "en" && NICK_MSG_EN[m]) || m;
function checkNick(raw) {
  if (typeof raw !== "string") return { error: "Ник не задан" };
  const n = raw.trim();
  if (n.length < 3 || n.length > 16) return { error: "От 3 до 16 символов" };
  if (!/^[A-Za-zА-Яа-яЁё0-9_.\-]+$/.test(n)) return { error: "Только буквы, цифры и знаки _ . -" };
  if (/^user\d*$/i.test(n)) return { error: "Такой ник выдаётся автоматически — придумай другой" };
  const low = n.toLowerCase();
  if (BAD_NICK.test(low) || BAD_NICK.test(nickKey(n))) return { error: "Такой ник нельзя — выбери другой" };
  return { name: n, key: nickKey(n) };
}
const recentRename = new Map();
// Смена ника (13.12.2026: и в Telegram, и в приложении). appOnly — старый адрес /api/app/name (только приложение).
// d.name — новый ник; d.reset — вернуть имя из Telegram; d.auto — старый userN → забавное прозвище (приложение).
async function rename(req, env, appOnly) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    const user = appOnly ? (typeof d.app === "string" ? await appUser(env, d.app, true) : null) : await authUser(env, d, true);
    if (!user) return json(env, { error: "auth" }, 401);
    const t = now(), last = recentRename.get(user.uid), lang = pickLang(d, user.langCode);
    if (last && t - last < 20) return json(env, { error: "too often", msg: nickMsg("Подожди немного и попробуй снова", lang) }, 429);
    if (d.auto === true) {
      if (user.src !== "app" || !/^user\d+$/i.test(user.name || "")) return json(env, { ok: true, name: user.name });
      const name = await claimFunNick(env, user.uid, lang);
      await env.DB.prepare("UPDATE players SET name=? WHERE uid=?").bind(name, user.uid).run();
      appUsers.clear(); memCache.clear();
      return json(env, { ok: true, name });
    }
    // строка игрока может ещё не существовать (Telegram-игрок не сыграл ни одной партии)
    const ensure = env.DB.prepare("INSERT INTO players(uid,name,first_ts,last_ts,src,lang) VALUES(?,?,?,?,?,?) ON CONFLICT(uid) DO NOTHING")
      .bind(user.uid, user.name, t, t, user.src, lang);
    if (d.reset === true) {
      if (user.src !== "tg") return json(env, { error: "bad" }, 400);
      recentRename.set(user.uid, t);
      await env.DB.batch([ensure,
        env.DB.prepare("DELETE FROM nicks WHERE uid=?").bind(user.uid),
        env.DB.prepare("UPDATE players SET name=?, custom_name=0 WHERE uid=?").bind(user.name, user.uid)]);
      appUsers.clear(); memCache.clear();
      return json(env, { ok: true, name: user.name, custom: false });
    }
    const c = checkNick(d.name);
    if (c.error) return json(env, { error: "nick", msg: nickMsg(c.error, lang) }, 400);
    recentRename.set(user.uid, t); if (recentRename.size > 20000) recentRename.clear();
    try {
      await env.DB.batch([ensure, ...nickStmts(env, user.uid, c.key),
        env.DB.prepare("UPDATE players SET name=?, custom_name=1 WHERE uid=?").bind(c.name, user.uid)]);
    } catch (e) {
      if (isUnique(e)) return json(env, { error: "taken", msg: nickMsg("Этот ник уже занят", lang) }, 409);
      throw e;
    }
    appUsers.clear(); memCache.clear();
    return json(env, { ok: true, name: c.name, custom: true });
  } catch (e) {
    console.log("rename", e && e.message);
    return json(env, { error: "bad" }, 400);
  }
}

// Кто я: имя в рейтинге, задан ли ник вручную, привязано ли приложение к Telegram.
async function getMe(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    const user = await authUser(env, d, true);
    if (!user) return json(env, { error: "auth" }, 401);
    const r = await env.DB.prepare("SELECT name, custom_name, theme, fx, avatar FROM players WHERE uid=?").bind(user.uid).first();
    const out = { name: (r && r.name) || user.name, custom: !!(r && r.custom_name), tgName: user.src === "tg" ? user.name : undefined, linked: user.src === "tg" || !!user.linked, pick: pickOn(env, user.uid) || undefined, exp: expOn(env, user.uid) || undefined };
    if (out.exp) { const x = await expProg(env, user.uid); out.es = x.stars; out.eo = x.ok; }
    if (shopOpen(env, user.uid)) { const got = await achCheck(env, user.uid, now()); Object.assign(out, { shop: true }, await shopState(env, user.uid, r), await coinState(env, user.uid), got.length ? { achGot: got } : {}); }
    return json(env, out);
  } catch (e) {
    return json(env, { error: "bad" }, 400);
  }
}

/* ---------- Магазин (13.12.2026): пробная версия, всё бесплатно; цены в звёздах Telegram — только показ ----------
   Предметы живут в ПРОФИЛЕ (общем для Telegram и привязанного приложения). Пока магазин видит только владелец
   (SHOP_BETA — uid профилей через запятую); для всех — SHOP_OPEN="1". Оплату подключим позже (Stars / Google Play). */
const SHOP = {
  theme: { classic: 0, gold: 150, dia: 250, neon: 100, ice: 200, lava: 250, space: 300, jungle: 150, candy: 100, retro: 150, matrix: 200, ocean: 120, sakura: 180, wood: 100, mine: 220, ruby: 300, earth: null, stone: null },
  avatar: { miner: 0, gnome: 50, mole: 50, robot: 75, golem: 100, fox: 60, cat: 60, panda: 40, owl: 60, pirate: 90, astro: 100, ninja: 100, frog: 90, dragon: 150, puh: null, stone: null },
};
/* 18.12.2026 (решение владельца): эффект и фон — часть темы, отдельно эффекты не продаются; купленные вернули монетами (миграция 0016) */
// null — не продаётся ни за звёзды, ни за монеты и не выпадает на колесе: только приз экспедиции (решение владельца 23.12)
const isPrize = (kind, id) => SHOP[kind][id] === null;
const SHOP_DEFAULT = { theme: "classic", avatar: "miner" };
const SHOP_NAMES = {
  "theme:gold": ["Тема «Золото»", "Gold theme"], "theme:dia": ["Тема «Алмаз»", "Diamond theme"], "theme:neon": ["Тема «Неон»", "Neon theme"],
  "theme:ice": ["Тема «Ледник»", "Glacier theme"], "theme:lava": ["Тема «Лава»", "Lava theme"], "theme:space": ["Тема «Космос»", "Space theme"], "theme:jungle": ["Тема «Изумрудные джунгли»", "Emerald Jungle theme"], "theme:candy": ["Тема «Сладости»", "Candy theme"], "theme:retro": ["Тема «Ретро 8-бит»", "Retro 8-bit theme"], "theme:matrix": ["Тема «Матрица»", "Matrix theme"], "theme:ocean": ["Тема «Океан»", "Ocean theme"], "theme:sakura": ["Тема «Сакура»", "Sakura theme"], "theme:wood": ["Тема «Деревянная мастерская»", "Woodshop theme"], "theme:mine": ["Тема «Штольня»", "Old Tunnel theme"], "theme:ruby": ["Тема «Рубин»", "Ruby theme"],
  "avatar:gnome": ["Аватар «Золотой гном»", "Golden Gnome avatar"], "avatar:mole": ["Аватар «Крот»", "Mole avatar"], "avatar:robot": ["Аватар «Робот-шахтёр»", "Robot Miner avatar"],
  "avatar:golem": ["Аватар «Алмазный голем»", "Diamond Golem avatar"], "avatar:fox": ["Аватар «Лис»", "Fox avatar"],
  "avatar:cat": ["Аватар «Кот-шахтёр»", "Miner Cat avatar"], "avatar:panda": ["Аватар «Панда»", "Panda avatar"], "avatar:owl": ["Аватар «Сова-мудрец»", "Wise Owl avatar"], "avatar:pirate": ["Аватар «Пират-кладоискатель»", "Treasure Pirate avatar"], "avatar:astro": ["Аватар «Космонавт»", "Astronaut avatar"], "avatar:ninja": ["Аватар «Ниндзя»", "Ninja avatar"], "avatar:frog": ["Аватар «Король-лягушка»", "Frog King avatar"], "avatar:dragon": ["Аватар «Дракон-хранитель»", "Guardian Dragon avatar"],
};
// Кирка (20.12.2026): пробная версия — только PICK_BETA (uid профилей через запятую); для всех — PICK_OPEN="1".
const pickOn = (env, uid) => env.PICK_OPEN === "1" || String(env.PICK_BETA || "").split(",").map((x) => x.trim()).includes(uid);
// Экспедиция (22.12.2026): уровни; пробная версия — только EXP_BETA, для всех — EXP_OPEN="1".
// Статистика прохождения (23.12.2026): {v, a:[[уровень, исход w|s|m|q, осталось ходов, звёзды, секунд], ...]} — до 30 попыток за раз.
// Только для подбора сложности: ни монет, ни рейтинга от неё нет. Не чаще раза в 2 с и не больше 200 попыток в час с игрока.
// Вместе с ними p — звёзды по уровням («3210…»): хранятся в профиле, при встрече двух прогрессов берётся лучшее по каждому уровню.
// p присылает сама игра, наград за него нет. НАГРАДЫ (23.12.2026) — только за звёзды, которые сервер проверил сам: к победе игра
// прикладывает зерно и ходы ([…, зерно, ходы]), levelStars проходит уровень заново; проверенное хранится в exp_prog.ok, за каждую новую
// звезду EXP_STAR монет (один раз, в дневной предел не входит). Призы — {prize:"c10"|"c20"|"s60"|"c30"|"c40"|"t60"}, один раз (ach exp_*).
const EXP_STAR = 5;
const EXP_PRIZES = { c10: { lv: 10, coins: 100 }, c20: { lv: 20, item: "avatar:puh" }, s60: { stars: 60, item: "theme:earth" },
  c30: { from: 21, lv: 30, coins: 100 }, c40: { from: 21, lv: 40, item: "avatar:stone" }, t60: { from: 21, stars: 60, item: "theme:stone" } }; // слой 2 «Камень» (23.12)
const expReady = (ok, z) => { const a = (z.from || 1) - 1; // from — с какого уровня считаем (слой)
  return z.lv ? ok.length >= z.lv && /^[1-3]+$/.test(ok.slice(a, z.lv)) : [...ok.slice(a, a + 20)].reduce((x, c) => x + +c, 0) >= z.stars; };
const ensurePlayer = (env, user, d, t) => env.DB.prepare("INSERT INTO players(uid,name,first_ts,last_ts,src,lang) VALUES(?,?,?,?,?,?) ON CONFLICT(uid) DO NOTHING")
  .bind(user.uid, user.name, t, t, user.src, pickLang(d, user.langCode));
// записать проверенные звёзды и заплатить за новые: «сравни и замени» по прежнему ok — параллельные запросы не заплатят дважды
async function expPay(env, user, d, won, t) {
  const uid = user.uid; let got = 0;
  await env.DB.batch([ensurePlayer(env, user, d, t), env.DB.prepare("INSERT INTO exp_prog(uid,stars,ts) VALUES(?,'',?) ON CONFLICT(uid) DO NOTHING").bind(uid, t)]);
  for (let k = 0; k < 4; k++) {
    const r = await env.DB.prepare("SELECT stars, ok FROM exp_prog WHERE uid=?").bind(uid).first(), was = (r && r.ok) || "", ok = expMerge(was, won);
    const add = EXP_STAR * ([...ok].reduce((a, c) => a + +c, 0) - [...was].reduce((a, c) => a + +c, 0));
    if (!add) return { eo: was, got: 0 };
    const same = "EXISTS(SELECT 1 FROM exp_prog WHERE uid=? AND ok=?)";
    const rs = await env.DB.batch([env.DB.prepare("UPDATE players SET coins=coins+? WHERE uid=? AND " + same).bind(add, uid, uid, was),
      env.DB.prepare("INSERT INTO coin_log(ts,uid,amount,reason) SELECT ?,?,?,'exp:stars' WHERE " + same).bind(t, uid, add, uid, was),
      env.DB.prepare("UPDATE exp_prog SET ok=?, stars=?, ts=? WHERE uid=? AND ok=?").bind(ok, expMerge(r.stars, ok), t, uid, was)]);
    if (rs && rs[2] && rs[2].meta && rs[2].meta.changes) { got = add; return { eo: ok, got }; }
  }
  return { eo: undefined, got };
}
const recentPrize = new Map();
async function expPrize(env, user, d) {
  const z = typeof d.prize === "string" && Object.prototype.hasOwnProperty.call(EXP_PRIZES, d.prize) ? EXP_PRIZES[d.prize] : null, uid = user.uid, t = now();
  if (!z) return json(env, { error: "bad" }, 400);
  if (t - (recentPrize.get(uid) || 0) < 1) return json(env, { error: "too often" }, 429);
  recentPrize.set(uid, t); if (recentPrize.size > 20000) recentPrize.clear();
  const eo = (await expProg(env, uid)).ok, id = "exp_" + d.prize;
  if (!expReady(eo, z)) return json(env, { error: "not yet", eo }, 409);
  // всё одной пачкой: монеты и журнал — только пока отметки нет, отметка — последней
  const no = "NOT EXISTS(SELECT 1 FROM ach WHERE uid=? AND id=?)";
  const rs = await env.DB.batch([ensurePlayer(env, user, d, t),
    env.DB.prepare("UPDATE players SET coins=coins+? WHERE uid=? AND " + no).bind(z.coins || 0, uid, uid, id),
    env.DB.prepare("INSERT INTO coin_log(ts,uid,amount,reason) SELECT ?,?,?,? WHERE " + no).bind(t, uid, z.coins || 0, "exp:" + d.prize, uid, id),
    ...(z.item ? [env.DB.prepare("INSERT INTO items(uid,item,ts) SELECT ?,?,? WHERE " + no + " ON CONFLICT DO NOTHING").bind(uid, z.item, t, uid, id)] : []),
    env.DB.prepare("INSERT INTO ach(uid,id,ts) VALUES(?,?,?) ON CONFLICT(uid,id) DO NOTHING").bind(uid, id, t)]);
  const last = rs && rs[rs.length - 1], row = await env.DB.prepare("SELECT theme, fx, avatar FROM players WHERE uid=?").bind(uid).first();
  const out = Object.assign({ eo }, await shopState(env, uid, row), await coinState(env, uid));
  if (!last || !last.meta || !last.meta.changes) return json(env, Object.assign({ error: "already" }, out), 409);
  return json(env, Object.assign({ ok: true, prize: z.item ? { item: z.item } : { coins: z.coins } }, out));
}
const EXP_P = /^[0-3]{1,200}$/;
const expMerge = (a, b) => { a = a || ""; b = b || ""; let o = ""; for (let i = 0; i < Math.max(a.length, b.length); i++) o += Math.max(+a[i] || 0, +b[i] || 0); return o; };
const expProg = async (env, uid) => { const r = await env.DB.prepare("SELECT stars, ok FROM exp_prog WHERE uid=?").bind(uid).first(); return { stars: (r && r.stars) || "", ok: (r && r.ok) || "" }; };
const expPut = (env, uid, s, t) => env.DB.prepare("INSERT INTO exp_prog(uid,stars,ts) VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET stars=excluded.stars, ts=excluded.ts").bind(uid, s, t);
const recentExp = new Map(); let expDay = "", expDayN = 0;
async function expApi(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req), user = await authUser(env, d, true);
    if (!user) return json(env, { error: "auth" }, 401);
    if (!expOn(env, user.uid)) return json(env, { error: "off" }, 403);
    if (d.prize !== undefined) return await expPrize(env, user, d);
    const int = (x, a, b) => Number.isInteger(x) && x >= a && x <= b;
    const hasP = d.p !== undefined;
    if ((hasP && !(typeof d.p === "string" && EXP_P.test(d.p))) || !int(d.v, 1, 999) || !Array.isArray(d.a) || (!d.a.length && !hasP) || d.a.length > 30 ||
      !d.a.every((r) => Array.isArray(r) && int(r[0], 1, 200) && ["w", "s", "m", "q"].includes(r[1]) && int(r[2], 0, 99) && int(r[3], 0, 3) && int(r[4], 0, 7200) && (r[1] === "w") === (r[3] > 0) &&
        (r.length <= 5 || (r.length === 7 && r[1] === "w" && int(r[5], 0, 4294967295) && typeof r[6] === "string" && r[6].length <= 200))))
      return json(env, { error: "bad" }, 400);
    const t = now(), day = new Date(t * 1000).toISOString().slice(0, 10), p = recentExp.get(user.uid) || { t: 0, h: 0, n: 0 }, hour = Math.floor(t / 3600);
    if (p.h !== hour) { p.h = hour; p.n = 0; }
    if (expDay !== day) { expDay = day; expDayN = 0; }
    if (t - p.t < 2 || p.n + d.a.length > 200 || expDayN + d.a.length > parseInt(env.EXP_DAILY_CAP || "15000", 10)) return json(env, { error: "too often" }, 429);
    p.t = t; p.n += d.a.length; expDayN += d.a.length; recentExp.set(user.uid, p); if (recentExp.size > 20000) recentExp.clear();
    const prog = await expProg(env, user.uid), was = prog.stars, es = hasP ? expMerge(was, d.p) : undefined, put = hasP && es !== was ? [expPut(env, user.uid, es, t)] : [];
    const list = put.concat(d.a.map(([n, k, left, stars, sec]) => { const w = k === "w" ? 1 : 0;
      return env.DB.prepare(`INSERT INTO exp_stats(uid,v,n,tries,wins,stuck,out,quits,first_win,stars,left_sum,sec_sum,first_ts,last_ts) VALUES(?,?,?,1,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(uid,v,n) DO UPDATE SET first_win=coalesce(first_win,CASE WHEN excluded.wins THEN tries+1 END), tries=tries+1, wins=wins+excluded.wins, stuck=stuck+excluded.stuck,
        out=out+excluded.out, quits=quits+excluded.quits, stars=max(stars,excluded.stars), left_sum=left_sum+excluded.left_sum, sec_sum=sec_sum+excluded.sec_sum, last_ts=excluded.last_ts`)
        .bind(user.uid, d.v, n, w, k === "s" ? 1 : 0, k === "m" ? 1 : 0, k === "q" ? 1 : 0, w ? 1 : null, stars, w ? left : 0, sec, t, t); }));
    if (list.length) await env.DB.batch(list);
    // победы с доказательством: проверяем только то, за что ещё не заплачено
    let won = "", pay = null;
    for (const [n, k, , stars, , seed, mv] of d.a) if (k === "w" && mv && stars > (+prog.ok[n - 1] || 0) && stars > (+won[n - 1] || 0)) {
      const s = levelStars(d.v, n, seed, mv); if (s) won = expMerge(won, "0".repeat(n - 1) + s); else console.log("exp proof", user.uid, d.v, n); }
    if (won) pay = await expPay(env, user, d, won, t);
    return json(env, Object.assign({ ok: true, es, eo: pay ? pay.eo : prog.ok }, pay && pay.got ? Object.assign({ got: pay.got }, await coinState(env, user.uid)) : {}));
  } catch (e) { console.log("exp", e && e.message); return json(env, { error: "bad" }, 400); }
}
const expOn = (env, uid) => env.EXP_OPEN === "1" || String(env.EXP_BETA || "").split(",").map((x) => x.trim()).includes(uid);
const shopOpen = (env, uid) => env.SHOP_OPEN === "1" || String(env.SHOP_BETA || "").split(",").map((x) => x.trim()).includes(uid);
const parseItem = (v) => { const m = /^(theme|avatar):([a-z]{2,12})$/.exec(String(v || "")); return m && Object.prototype.hasOwnProperty.call(SHOP[m[1]], m[2]) ? { kind: m[1], id: m[2] } : null; };
async function shopState(env, uid, row) {
  const r = await env.DB.prepare("SELECT item FROM items WHERE uid=?").bind(uid).all();
  const own = Object.entries(SHOP_DEFAULT).map(([k, v]) => k + ":" + v).concat((r.results || []).map((x) => x.item));
  // администратору (владельцу игры) — все предметы бесплатно, чтобы проверять их (решение владельца 18.12.2026)
  if (uid && uid === adminUid(env)) for (const k of Object.keys(SHOP)) for (const id of Object.keys(SHOP[k])) own.push(k + ":" + id);
  return { items: [...new Set(own)], equip: { theme: (row && row.theme) || "classic", avatar: (row && row.avatar) || "miner" } };
}
const recentShop = new Map();
async function shop(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    const user = await authUser(env, d, true);
    if (!user) return json(env, { error: "auth" }, 401);
    if (!shopOpen(env, user.uid)) return json(env, { error: "closed" }, 403);
    const it = parseItem(d.item);
    if (!it || !["buy", "claim", "equip", "coins"].includes(d.action)) return json(env, { error: "bad" }, 400);
    const t = now(), k = user.uid, last = recentShop.get(k) || [];
    const recent = last.filter((x) => t - x < 10);
    if (recent.length >= 10) return json(env, { error: "too often" }, 429);
    recent.push(t); recentShop.set(k, recent); if (recentShop.size > 20000) recentShop.clear();
    const key = it.kind + ":" + it.id, free = SHOP_DEFAULT[it.kind] === it.id;
    if (d.action !== "equip" && isPrize(it.kind, it.id)) return json(env, { error: "prize" }, 403);
    // строка игрока может ещё не существовать (не сыграл ни одной партии)
    const ensure = env.DB.prepare("INSERT INTO players(uid,name,first_ts,last_ts,src,lang) VALUES(?,?,?,?,?,?) ON CONFLICT(uid) DO NOTHING")
      .bind(user.uid, user.name, t, t, user.src, pickLang(d, user.langCode));
    if (d.action === "coins") {
      // покупка за игровые монеты: списание только если хватает (одним запросом — двойного списания не будет)
      if (free) return json(env, { error: "free" }, 400);
      if (await env.DB.prepare("SELECT 1 x FROM items WHERE uid=? AND item=?").bind(user.uid, key).first()) return json(env, { error: "owned" }, 409);
      const price = coinPrice(it.kind, it.id);
      // два одновременных нажатия: предмет «займёт» только один запрос — монеты не спишутся дважды
      const ins = await env.DB.prepare("INSERT INTO items(uid,item,ts) VALUES(?,?,?) ON CONFLICT DO NOTHING").bind(user.uid, key, t).run();
      if (!ins || !ins.meta || !ins.meta.changes) return json(env, { error: "owned" }, 409);
      const r = await env.DB.prepare("UPDATE players SET coins=coins-? WHERE uid=? AND coins>=?").bind(price, user.uid, price).run();
      if (!r || !r.meta || !r.meta.changes) {
        await env.DB.prepare("DELETE FROM items WHERE uid=? AND item=?").bind(user.uid, key).run();
        return json(env, Object.assign({ error: "no coins" }, await coinState(env, user.uid)), 402);
      }
      await env.DB.prepare("INSERT INTO coin_log(ts,uid,amount,reason) VALUES(?,?,?,?)").bind(t, user.uid, -price, "buy:" + key).run();
      const row = await env.DB.prepare("SELECT theme, fx, avatar FROM players WHERE uid=?").bind(user.uid).first();
      return json(env, Object.assign({ ok: true }, await shopState(env, user.uid, row), await coinState(env, user.uid)));
    }
    if (d.action === "buy" || d.action === "claim") {
      // платные предметы — только через оплату звёздами (13.12.2026): сервер выдаёт счёт, предмет записывается после чека Telegram
      if (free) return json(env, { error: "free" }, 400);
      if (await env.DB.prepare("SELECT 1 x FROM items WHERE uid=? AND item=?").bind(user.uid, key).first()) return json(env, { error: "owned" }, 409);
      if (user.src !== "tg" || !user.tgId) return json(env, { error: "tg only" }, 403);
      const en = pickLang(d, user.langCode) === "en", nm = SHOP_NAMES[key] || [key, key], price = SHOP[it.kind][it.id];
      const r = await tg(env, "createInvoiceLink", {
        title: nm[en ? 1 : 0], description: en ? "Block Miner item. It stays in your profile on all your devices." : "Предмет для Block Miner. Остаётся в профиле на всех твоих устройствах.",
        payload: "b:" + user.uid + ":" + key, currency: "XTR", prices: [{ label: nm[en ? 1 : 0], amount: price }],
      });
      const j = await r.json().catch(() => ({}));
      if (!j.ok || !j.result) return json(env, { error: "invoice" }, 502);
      return json(env, { ok: true, link: j.result });
    } else {
      if (!free && user.uid !== adminUid(env) && !(await env.DB.prepare("SELECT 1 x FROM items WHERE uid=? AND item=?").bind(user.uid, key).first())) return json(env, { error: "not owned" }, 403);
      await env.DB.batch([ensure, env.DB.prepare(`UPDATE players SET ${it.kind}=? WHERE uid=?`).bind(free ? null : it.id, user.uid)]);
      if (it.kind === "avatar") memCache.clear();
    }
    const row = await env.DB.prepare("SELECT theme, fx, avatar FROM players WHERE uid=?").bind(user.uid).first();
    return json(env, Object.assign({ ok: true }, await shopState(env, user.uid, row)));
  } catch (e) {
    console.log("shop", e && e.message);
    return json(env, { error: "bad" }, 400);
  }
}

/* ---------- Привязка приложения к Telegram (единый профиль, 13.12.2026) ----------
   Приложение просит одноразовый код → открывает бота t.me/<бот>?start=link_<код> → бот склеивает профили:
   главный — профиль Telegram; рекорд = max, партии и статистика суммируются, партии переносятся.
   Аккаунт приложения остаётся (его ключ), но дальше пишет в общий профиль (таблица aliases). */
const LINK_TTL = 900; // код живёт 15 минут
const recentLink = new Map();
async function appLink(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    const user = typeof d.app === "string" ? await appUser(env, d.app, true) : null;
    if (!user) return json(env, { error: "auth" }, 401);
    if (user.linked) return json(env, { linked: true, name: user.name });
    if (d.check === true) return json(env, { linked: false });
    const t = now(), last = recentLink.get(user.login);
    if (last && t - last < 10) return json(env, { error: "too often" }, 429);
    recentLink.set(user.login, t); if (recentLink.size > 20000) recentLink.clear();
    const code = randHex(16);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM link_tokens WHERE uid=? OR created<?").bind(user.login, t - LINK_TTL),
      env.DB.prepare("INSERT INTO link_tokens(h,uid,created) VALUES(?,?,?)").bind(await sha256hex(code), user.login, t),
    ]);
    return json(env, { linked: false, url: "https://t.me/" + env.BOT_USERNAME + "?start=link_" + code });
  } catch (e) {
    console.log("appLink", e && e.message);
    return json(env, { error: "bad" }, 400);
  }
}

/* ---------- Оплата звёздами (13.12.2026) ----------
   1) игра просит у /api/shop {action:"buy"} ссылку на счёт → Telegram.WebApp.openInvoice;
   2) Telegram присылает pre_checkout_query — проверяем: предмет есть, цена та же, платит сам владелец профиля, ещё не куплен;
   3) после оплаты — successful_payment: записываем платёж (номер Telegram уникален — дубль не выдаст второй раз) и предмет. */
function parsePayload(p) {
  const m = /^b:([0-9a-f]{16}):((theme|avatar):([a-z]{2,12}))$/.exec(String(p || ""));
  if (!m) return null;
  const it = parseItem(m[2]);
  return it && SHOP_DEFAULT[it.kind] !== it.id && !isPrize(it.kind, it.id) ? { uid: m[1], key: m[2], price: SHOP[it.kind][it.id] } : null;
}
async function preCheckout(env, q) {
  const en = langOf(q.from && q.from.language_code) === "en";
  const no = (ru, e) => tg(env, "answerPreCheckoutQuery", { pre_checkout_query_id: q.id, ok: false, error_message: en ? e : ru });
  const pl = parsePayload(q.invoice_payload);
  if (!pl || q.currency !== "XTR" || q.total_amount !== pl.price) return no("Цена изменилась — открой магазин заново.", "The price has changed — reopen the shop.");
  if (!q.from || (await tgUid(env, q.from.id)) !== pl.uid) return no("Оплатить может только владелец профиля.", "Only the profile owner can pay.");
  if (await env.DB.prepare("SELECT 1 x FROM items WHERE uid=? AND item=?").bind(pl.uid, pl.key).first()) return no("Этот предмет уже у тебя.", "You already own this item.");
  return tg(env, "answerPreCheckoutQuery", { pre_checkout_query_id: q.id, ok: true });
}
async function paid(env, msg) {
  const sp = msg.successful_payment, pl = parsePayload(sp.invoice_payload), t = now();
  const en = langOf(msg.from && msg.from.language_code) === "en";
  if (!pl || sp.currency !== "XTR") { console.log("paid: bad payload", sp.invoice_payload); return; }
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO payments(charge,uid,item,stars,tg_user,ts) VALUES(?,?,?,?,?,?)").bind(sp.telegram_payment_charge_id, pl.uid, pl.key, sp.total_amount, msg.from.id, t),
    env.DB.prepare("INSERT OR IGNORE INTO items(uid,item,ts) VALUES(?,?,?)").bind(pl.uid, pl.key, t),
  ]);
  memCache.clear();
  const nm = (SHOP_NAMES[pl.key] || [pl.key, pl.key])[en ? 1 : 0];
  let text = (en ? "✅ Purchase complete: " : "✅ Покупка: ") + nm + (en ? ". It's already in the shop — tap “Select”." : ". Уже в магазине — нажми «Выбрать».");
  // владелец проверяет оплату на себе — сразу даём команду вернуть звёзды
  if (pl.uid === adminUid(env)) {
    const row = await env.DB.prepare("SELECT id FROM payments WHERE charge=?").bind(sp.telegram_payment_charge_id).first();
    if (row) text += "\n\n🧪 Тестовая покупка. Вернуть звёзды: /refund_" + row.id;
  }
  await tg(env, "sendMessage", { chat_id: msg.chat.id, text, reply_markup: { inline_keyboard: [[{ text: en ? "▶ Play" : "▶ Играть", web_app: { url: env.GAME_URL } }]] } });
}
const adminUid = (env) => String(env.ADMIN_UID || "").trim();
async function payCommand(env, msg) {
  const en = langOf(msg.from && msg.from.language_code) === "en", text = msg.text.trim();
  const say = (s) => tg(env, "sendMessage", { chat_id: msg.chat.id, text: s });
  const rf = /^\/refund_(\d+)/.exec(text);
  if (rf) {
    // возврат — только владелец игры (по обезличенному uid его Telegram), только из своего чата с ботом
    if (!msg.from || !adminUid(env) || (await tgUid(env, msg.from.id)) !== adminUid(env)) return;
    const p = await env.DB.prepare("SELECT * FROM payments WHERE id=?").bind(+rf[1]).first();
    if (!p) return say("Платёж не найден.");
    if (p.refunded) return say("Звёзды по этому платежу уже возвращены.");
    const r = await tg(env, "refundStarPayment", { user_id: p.tg_user, telegram_payment_charge_id: p.charge });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) return say("Telegram не принял возврат: " + (j.description || r.status));
    const [kind] = p.item.split(":");
    await env.DB.batch([
      env.DB.prepare("UPDATE payments SET refunded=1 WHERE id=?").bind(p.id),
      env.DB.prepare("DELETE FROM items WHERE uid=? AND item=?").bind(p.uid, p.item),
      env.DB.prepare(`UPDATE players SET ${kind}=NULL WHERE uid=? AND ${kind}=?`).bind(p.uid, p.item.split(":")[1]),
    ]);
    memCache.clear();
    return say("↩ Возвращено " + p.stars + " ⭐. Предмет убран из профиля.");
  }
  // /paysupport — обязательная команда для ботов, которые продают за звёзды
  const body = text.replace(/^\/paysupport(@\w+)?/, "").trim();
  if (!body) return say(en ? "💬 Payment support. Describe the problem in one message, starting with /paysupport — for example:\n/paysupport I paid but didn't get the item\nWe'll check and, if needed, refund your Stars."
                           : "💬 Помощь с оплатой. Опиши проблему одним сообщением, начав с /paysupport — например:\n/paysupport оплатил, но предмет не появился\nМы проверим и при необходимости вернём звёзды.");
  const adm = adminUid(env) && (await env.DB.prepare("SELECT tg_id FROM players WHERE uid=? AND tg_id IS NOT NULL").bind(adminUid(env)).first());
  if (adm) {
    const u = msg.from ? await tgUid(env, msg.from.id) : "?";
    const pays = await env.DB.prepare("SELECT id, item, stars, refunded FROM payments WHERE uid=? ORDER BY id DESC LIMIT 5").bind(u).all();
    const list = (pays.results || []).map((x) => `/refund_${x.id} — ${x.item}, ${x.stars} ⭐${x.refunded ? " (возвращено)" : ""}`).join("\n") || "платежей нет";
    await tg(env, "sendMessage", { chat_id: adm.tg_id, text: "📩 Вопрос по оплате:\n" + body.slice(0, 1500) + "\n\nПлатежи игрока:\n" + list });
  }
  return say(en ? "✅ Message received. We'll get back to you here." : "✅ Сообщение получено. Ответим здесь, в чате с ботом.");
}

/* ---------- Анти-чит: зерно партии и повтор на сервере (13.12.2026) ----------
   /api/seed выдаёт подписанное зерно «n.срок.подпись» (подпись = HMAC от uid, n и срока; ключ — от BOT_TOKEN).
   Игра берёт его в начале партии, фигуры выпадают из генератора по этому зерну, на сервер уходит список ходов.
   Сервер переигрывает (replay.js) и сверяет счёт, линии, комбо, число ходов, поле и «ходов нет». Зерно одноразовое. */
const SEED_TTL = 7 * 86400, REPLAY_MAX_MOVES = 2000;
async function seedSig(env, uid, n, exp) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("bm-seed:" + env.BOT_TOKEN), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(uid + "." + n + "." + exp)));
  return [...sig.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const recentSeeds = new Map();
async function seedApi(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    const user = await authUser(env, d, true);
    if (!user) return json(env, { error: "auth" }, 401);
    const t = now(), l = (recentSeeds.get(user.uid) || []).filter((x) => t - x < 3600);
    if (l.length >= 40) return json(env, { error: "too often" }, 429); // зёрна «на выбор» не набрать
    l.push(t); recentSeeds.set(user.uid, l); if (recentSeeds.size > 20000) recentSeeds.clear();
    const n = crypto.getRandomValues(new Uint32Array(1))[0], exp = t + SEED_TTL;
    return json(env, { seed: n + "." + exp + "." + (await seedSig(env, user.uid, n, exp)) });
  } catch (e) { return json(env, { error: "bad" }, 400); }
}
async function verifyGame(env, uid, d, g) {
  const m = /^(\d{1,10})\.(\d{1,12})\.([0-9a-f]{24})$/.exec(typeof d.seed === "string" ? d.seed : "");
  if (!m || d.revived) return { vr: 0, seed: null };
  const n = Number(m[1]), exp = Number(m[2]);
  if (n > 4294967295 || exp < g.t || m[3] !== (await seedSig(env, uid, n, exp))) return { vr: -1, seed: null, why: "seed" };
  if (await env.DB.prepare("SELECT 1 x FROM games WHERE seed=?").bind(d.seed).first()) return { dup: true };
  if (typeof d.mv !== "string" || d.mv.length > REPLAY_MAX_MOVES * 2) return { vr: 0, seed: d.seed, why: "long" };
  const r = replay(n, d.mv, { pick: pickOn(env, uid) && (d.pick === 1 || d.pick === 3) ? d.pick : 0 });
  const ok = r.ok && r.score === g.score && r.lines === g.lines && r.maxCombo === g.combo && r.moves === g.moves &&
    (d.reason === "quit" || r.over) && (typeof d.board !== "string" || r.board === d.board);
  return ok ? { vr: 1, seed: d.seed } : { vr: -1, seed: d.seed, why: r.ok ? "result" : r.why };
}

/* ---------- Игровые монеты (13.12.2026) ----------
   За партию: 1 монета за каждые 100 очков (без предела на партию — решение владельца 14.12) и не больше COINS_DAY_CAP в сутки за партии.
   Ежедневная награда за вход: серия 1..7 дней (5,10,15,20,25,30,60 + сундук 20–100 на 7-й), пропуск дня — серия сначала.
   Достижения — один раз. Топ-3 недели — 300/200/100 (cron, weeklyPrize). Монеты начисляет ТОЛЬКО сервер и только за честные партии. */
const DAILY = [5, 10, 15, 20, 25, 30, 60];
const ACH = [
  ["score1000", 25, (s) => s.best >= 1000], ["score3000", 75, (s) => s.best >= 3000], ["combo5", 50, (s) => s.bestCombo >= 5],
];
// «Сыграй N партий» — ступенями, награда растёт (решение владельца 18.12). «7 дней подряд» убрано: дублировало награду 7-го дня.
// Те же ступени — GAME_TIERS в index.html.
const GAME_TIERS = [[10, 25], [100, 100], [250, 150], [500, 250], [1000, 400], [2000, 600], [5000, 1000], [10000, 2000]];
// Ступени по очкам, комбо и линиям за одну партию (решение владельца 23.12) — только по партиям, которые сервер переиграл (v_*), иначе их можно подделать.
// Выше 20 000 очков / 800 линий ступеней нет: партии длиннее REPLAY_MAX_MOVES ходов сервер не переигрывает. Те же ступени — в index.html.
const SCORE_TIERS = [[5000, 100], [10000, 200], [15000, 300], [20000, 500]], COMBO_TIERS = [[6, 75], [8, 150], [10, 250], [12, 400]],
  LINE_TIERS = [[50, 25], [100, 50], [200, 100], [400, 200], [600, 300], [800, 600]];
for (const [n, c] of SCORE_TIERS) ACH.push(["score" + n, c, (s) => s.vBest >= n]);
for (const [n, c] of COMBO_TIERS) ACH.push(["combo" + n, c, (s) => s.vCombo >= n]);
for (const [n, c] of LINE_TIERS) ACH.push(["lines" + n, c, (s) => s.vLines >= n]);
for (const [n, c] of GAME_TIERS) ACH.push(["games" + n, c, (s) => s.games >= n]);
/* Задания на день (решение владельца 23.12): три лёгких, у всех одинаковые, меняются в полночь UTC; вместе 35 монет, в дневной предел за партии не входят.
   k — что считаем (колонка players.d_*): games партии (от DAY_MIN_MOVES ходов), lines линии за день, sum блоки за день, best/combo/ln — лучшее за одну партию. */
const DAY_MIN_MOVES = 10, DAY_POOL = [
  [["games", 3], ["games", 2], ["games", 4]],
  [["lines", 40], ["sum", 1000], ["lines", 30], ["sum", 1500]],
  [["best", 500], ["combo", 3], ["ln", 20], ["best", 700], ["combo", 4]]], DAY_PAY = [10, 10, 15];
const dayTasks = (day) => { const i = Math.floor(Date.parse(day + "T00:00:00Z") / 86400000); return DAY_POOL.map((l, j) => ({ k: l[i % l.length][0], n: l[i % l.length][1], c: DAY_PAY[j] })); };
function dayState(p, today) {
  const live = p && p.d_day === today;
  return { d: today, list: dayTasks(today).map((x, i) => ({ ...x, v: Math.min(x.n, (live && p["d_" + x.k]) || 0), done: !!(live && p.d_done >> i & 1) })) };
}
// выдать выполненные задания дня: бит ставится условным запросом — параллельные партии не заплатят дважды
async function grantDay(env, uid, today, t) {
  const p = await env.DB.prepare("SELECT * FROM players WHERE uid=?").bind(uid).first(), got = [];
  for (const [i, x] of dayState(p, today).list.entries()) {
    if (x.done || x.v < x.n) continue;
    const r = await env.DB.prepare("UPDATE players SET d_done=d_done|? WHERE uid=? AND d_day=? AND (d_done&?)=0").bind(1 << i, uid, today, 1 << i).run();
    if (!r || !r.meta || !r.meta.changes) continue;
    await env.DB.batch([env.DB.prepare("UPDATE players SET coins=coins+? WHERE uid=?").bind(x.c, uid),
      env.DB.prepare("INSERT INTO coin_log(ts,uid,amount,reason) VALUES(?,?,?,?)").bind(t, uid, x.c, "task" + i)]);
    got.push({ k: x.k, n: x.n, coins: x.c });
  }
  return got;
}
/* Колесо фортуны: шансы из 1000 (игроку не показываются — решение владельца 13.12; если сделаем платные вращения — показывать ОБЯЗАТЕЛЬНО).
   "item" — случайный предмет магазина, которого у игрока ещё нет (если всё есть — 100 монет). */
const SPIN = [[2, 350], [5, 300], [10, 200], [25, 100], [50, 40], [100, 9], ["item", 1]];
function spinRoll() {
  let x = crypto.getRandomValues(new Uint32Array(1))[0] % 1000;
  for (const [v, w] of SPIN) { if (x < w) return v; x -= w; }
  return 2;
}
const round50 = (v) => Math.max(50, Math.round(v / 50) * 50);
const coinPrice = (kind, id) => round50(SHOP[kind][id] * (kind === "theme" ? 6 : 5));
const dayStr = (ms) => new Date(ms).toISOString().slice(0, 10);
const achStat = (p) => ({ best: p.best || 0, bestCombo: p.best_combo || 0, games: p.games || 0, vBest: p.v_best || 0, vCombo: p.v_combo || 0, vLines: p.v_lines || 0 });
async function awardAch(env, uid, st, t) {
  const done = new Set(((await env.DB.prepare("SELECT id FROM ach WHERE uid=?").bind(uid).all()).results || []).map((x) => x.id));
  return ACH.filter(([id, , ok]) => !done.has(id) && ok(st)).map(([id, c]) => ({ id, coins: c }));
}
async function grantAch(env, uid, list, t) {
  const got = [];
  for (const a of list) {
    const r = await env.DB.prepare("INSERT INTO ach(uid,id,ts) VALUES(?,?,?) ON CONFLICT(uid,id) DO NOTHING").bind(uid, a.id, t).run();
    if (!r || !r.meta || !r.meta.changes) continue; // уже выдано (в т.ч. параллельным запросом)
    await env.DB.batch([env.DB.prepare("UPDATE players SET coins=coins+? WHERE uid=?").bind(a.coins, uid),
      env.DB.prepare("INSERT INTO coin_log(ts,uid,amount,reason) VALUES(?,?,?,?)").bind(t, uid, a.coins, "ach:" + a.id)]);
    got.push(a);
  }
  return got;
}
// проверить ВСЕ достижения по текущей статистике игрока и выдать выполненные (раньше — только в конце новой партии)
async function achCheck(env, uid, t) {
  const p = await env.DB.prepare("SELECT games, best, best_combo, v_best, v_combo, v_lines FROM players WHERE uid=?").bind(uid).first();
  if (!p) return [];
  return grantAch(env, uid, await awardAch(env, uid, achStat(p), t), t);
}
async function awardGame(env, uid, g) {
  const t = now(), today = dayStr(Date.now()), cap = parseInt(env.COINS_DAY_CAP || "150", 10);
  // проверенные рекорды и счётчики дня — одним запросом (новый день начинает счёт заново)
  const D = "d_day IS ?1", gm = g.moves >= DAY_MIN_MOVES ? 1 : 0;
  await env.DB.prepare(`UPDATE players SET v_best=max(v_best,?2), v_combo=max(v_combo,?3), v_lines=max(v_lines,?4),
    d_games=CASE WHEN ${D} THEN d_games ELSE 0 END+?5, d_lines=CASE WHEN ${D} THEN d_lines ELSE 0 END+?4, d_sum=CASE WHEN ${D} THEN d_sum ELSE 0 END+?2,
    d_best=max(CASE WHEN ${D} THEN d_best ELSE 0 END,?2), d_combo=max(CASE WHEN ${D} THEN d_combo ELSE 0 END,?3), d_ln=max(CASE WHEN ${D} THEN d_ln ELSE 0 END,?4),
    d_done=CASE WHEN ${D} THEN d_done ELSE 0 END, d_day=?1 WHERE uid=?6`).bind(today, g.score, g.combo, g.lines, gm, uid).run();
  const p = await env.DB.prepare("SELECT coins, coins_day, coins_today, games, best, best_combo, v_best, v_combo, v_lines FROM players WHERE uid=?").bind(uid).first();
  if (!p) return null;
  const want = Math.max(0, Math.floor(g.score / 100));
  // дневной предел: запись «сравни и замени» (coins_today не изменился с момента чтения) — параллельные партии не превысят предел
  let earned = 0, cur = p;
  for (let k = 0; k < 5 && cur; k++) {
    const used = cur.coins_day === today ? cur.coins_today : 0, add = Math.max(0, Math.min(want, cap - used));
    const r = await env.DB.prepare("UPDATE players SET coins=coins+?, coins_today=?, coins_day=? WHERE uid=? AND coins_today=? AND coins_day IS ?")
      .bind(add, used + add, today, uid, cur.coins_today, cur.coins_day).run();
    if (r && r.meta && r.meta.changes) { earned = add; break; }
    cur = await env.DB.prepare("SELECT coins_day, coins_today FROM players WHERE uid=?").bind(uid).first();
  }
  if (earned) await env.DB.prepare("INSERT INTO coin_log(ts,uid,amount,reason) VALUES(?,?,?,?)").bind(t, uid, earned, "game").run();
  const ach = await grantAch(env, uid, await awardAch(env, uid, achStat(p), t), t);
  const day = await grantDay(env, uid, today, t);
  const st = await coinState(env, uid), now_ = await env.DB.prepare("SELECT coins_today FROM players WHERE uid=?").bind(uid).first();
  return { earned, ach, day, total: st.coins, capped: !!(now_ && now_.coins_today >= cap), st };
}
async function coinState(env, uid) {
  // два запроса параллельно — ответ быстрее (жалоба владельца 17.12: «Забрать» думало ~2 с)
  const [p, a] = await Promise.all([env.DB.prepare("SELECT * FROM players WHERE uid=?").bind(uid).first(),
    env.DB.prepare("SELECT id FROM ach WHERE uid=?").bind(uid).all()]);
  const done = ((a && a.results) || []).map((x) => x.id);
  const today = dayStr(Date.now()), yest = dayStr(Date.now() - 86400000);
  const streak = (p && p.streak) || 0, last = p && p.streak_day;
  const ready = last !== today, next = ready ? (last === yest ? (streak % 7) + 1 : 1) : streak;
  const prices = {};
  for (const k of Object.keys(SHOP)) for (const id of Object.keys(SHOP[k])) if (SHOP_DEFAULT[k] !== id && !isPrize(k, id)) prices[k + ":" + id] = coinPrice(k, id);
  return { coins: (p && p.coins) || 0, coinPrices: prices, daily: { ready, day: next, rewards: DAILY }, spin: { ready: !p || p.spin_day !== today }, tasks: dayState(p, today),
    ach: { done, games: (p && p.games) || 0, best: (p && p.best) || 0, bestCombo: (p && p.best_combo) || 0, vBest: (p && p.v_best) || 0, vCombo: (p && p.v_combo) || 0, vLines: (p && p.v_lines) || 0, streak: ready && last !== yest ? 0 : streak } };
}
const recentCoins = new Map();
async function coinsApi(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    const user = await authUser(env, d, true);
    if (!user) return json(env, { error: "auth" }, 401);
    if (!shopOpen(env, user.uid)) return json(env, { error: "closed" }, 403);
    if (d.action !== "daily" && d.action !== "spin") return json(env, { error: "bad" }, 400);
    const t = now(), rk = user.uid + ":" + d.action, last = recentCoins.get(rk) || 0;
    if (t - last < 3) return json(env, { error: "too often" }, 429);
    recentCoins.set(rk, t); if (recentCoins.size > 20000) recentCoins.clear();
    const today = dayStr(Date.now()), yest = dayStr(Date.now() - 86400000);
    await env.DB.prepare("INSERT INTO players(uid,name,first_ts,last_ts,src,lang) VALUES(?,?,?,?,?,?) ON CONFLICT(uid) DO NOTHING")
      .bind(user.uid, user.name, t, t, user.src, pickLang(d, user.langCode)).run();
    if (d.action === "spin") return spinApi(env, user.uid, today, t);
    const p = await env.DB.prepare("SELECT streak, streak_day FROM players WHERE uid=?").bind(user.uid).first();
    if (p.streak_day === today) return json(env, Object.assign({ error: "already" }, await coinState(env, user.uid)), 409);
    const n = p.streak_day === yest ? (p.streak % 7) + 1 : 1;
    const chest = n === 7 ? 20 + Math.floor(Math.random() * 81) : 0, got = DAILY[n - 1] + chest;
    // условие streak_day<>today в самом запросе — два одновременных нажатия не дадут награду дважды
    // начисление и запись в журнал — одной пачкой (журнал пишется, только если начисление прошло)
    const rs = await env.DB.batch([env.DB.prepare("UPDATE players SET streak=?, streak_day=?, coins=coins+? WHERE uid=? AND (streak_day IS NULL OR streak_day<>?)")
      .bind(n, today, got, user.uid, today),
      env.DB.prepare("INSERT INTO coin_log(ts,uid,amount,reason) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM coin_log WHERE uid=? AND reason LIKE 'daily%' AND ts>=?)")
        .bind(t, user.uid, got, "daily" + n, user.uid, Math.floor(Date.now() / 86400000) * 86400)]);
    const r = rs && rs[0];
    if (!r || !r.meta || !r.meta.changes) return json(env, Object.assign({ error: "already" }, await coinState(env, user.uid)), 409);
    const ach = []; // за вход достижений больше нет («7 дней подряд» убрано 18.12) — они выдаются в конце партии и при открытии игры
    return json(env, Object.assign({ ok: true, got, chest, day: n, achGot: ach }, await coinState(env, user.uid)));
  } catch (e) {
    console.log("coinsApi", e && e.message);
    return json(env, { error: "bad" }, 400);
  }
}
// Колесо фортуны: «сравни и замени» по spin_day — два одновременных нажатия не дадут двух вращений
async function spinApi(env, uid, today, t) {
  const r = await env.DB.prepare("UPDATE players SET spin_day=? WHERE uid=? AND (spin_day IS NULL OR spin_day<>?)").bind(today, uid, today).run();
  if (!r || !r.meta || !r.meta.changes) return json(env, Object.assign({ error: "already" }, await coinState(env, uid)), 409);
  let v = spinRoll(), item = null;
  if (v === "item") {
    const own = new Set(((await env.DB.prepare("SELECT item FROM items WHERE uid=?").bind(uid).all()).results || []).map((x) => x.item));
    const pool = [];
    for (const k of Object.keys(SHOP)) for (const id of Object.keys(SHOP[k])) if (SHOP_DEFAULT[k] !== id && !isPrize(k, id) && !own.has(k + ":" + id)) pool.push(k + ":" + id);
    v = 100;
    if (pool.length) {
      const key = pool[crypto.getRandomValues(new Uint32Array(1))[0] % pool.length];
      const ins = await env.DB.prepare("INSERT INTO items(uid,item,ts) VALUES(?,?,?) ON CONFLICT DO NOTHING").bind(uid, key, t).run();
      if (ins && ins.meta && ins.meta.changes) {
        item = key; v = 0;
        await env.DB.prepare("INSERT INTO coin_log(ts,uid,amount,reason) VALUES(?,?,?,?)").bind(t, uid, 0, "spin:" + key).run();
      }
    }
  }
  if (v) await env.DB.batch([env.DB.prepare("UPDATE players SET coins=coins+? WHERE uid=?").bind(v, uid),
    env.DB.prepare("INSERT INTO coin_log(ts,uid,amount,reason) VALUES(?,?,?,?)").bind(t, uid, v, "spin")]);
  const out = Object.assign({ ok: true, prize: item ? { item } : { coins: v } }, await coinState(env, uid));
  if (item) out.items = ((await env.DB.prepare("SELECT item FROM items WHERE uid=?").bind(uid).all()).results || []).map((x) => x.item);
  return json(env, out);
}
// Топ-3 недели (понедельник 13:00 по Минску = 10:00 UTC): 300/200/100 монет. Вызывается минутным cron; неделя отмечается в meta ДО начисления,
// поэтому повторно не платит. Пока магазин открыт не всем — получают только те, кому он открыт.
const WEEK_PRIZE = [300, 200, 100];
async function weeklyPrize(env) {
  const mon = weekStartMs(Date.now()), wk = dayStr(mon);
  const m = await env.DB.prepare("SELECT v FROM meta WHERE k='wk_prize'").first();
  if (m && m.v >= wk) return; // уже платили за эту (или более позднюю) смену недели
  await env.DB.prepare("INSERT INTO meta(k,v) VALUES('wk_prize',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(wk).run();
  if (!m) return; // первый запуск — прошлую неделю не награждаем
  const from = Math.floor(mon / 1000) - 7 * 86400, to = Math.floor(mon / 1000);
  const top = ((await env.DB.prepare(
    "SELECT g.uid, max(g.score) s, min(g.ts) f, p.tg_id, p.pm, p.lang FROM games g JOIN players p ON p.uid=g.uid WHERE g.ts>=? AND g.ts<? AND g.flag=0 AND g.vr=1 AND p.hidden=0 GROUP BY g.uid ORDER BY s DESC, f LIMIT 3"
  ).bind(from, to).all()).results || []);
  const t = now();
  for (let i = 0; i < top.length; i++) {
    const w = top[i], c = WEEK_PRIZE[i];
    if (!shopOpen(env, w.uid)) continue;
    await env.DB.batch([env.DB.prepare("UPDATE players SET coins=coins+? WHERE uid=?").bind(c, w.uid),
      env.DB.prepare("INSERT INTO coin_log(ts,uid,amount,reason) VALUES(?,?,?,?)").bind(t, w.uid, c, "week" + (i + 1))]);
    if (w.pm && w.tg_id) {
      const en = w.lang === "en";
      await tg(env, "sendMessage", { chat_id: w.tg_id, text: en ? `🏅 You took place #${i + 1} in last week's ranking! Reward: +${c} coins 🪙. Spend them in the shop.` : `🏅 Ты занял ${i + 1}-е место в рейтинге прошлой недели! Награда: +${c} монет 🪙. Потрать их в магазине.`,
        reply_markup: { inline_keyboard: [[{ text: en ? "▶ Play" : "▶ Играть", web_app: { url: env.GAME_URL } }]] } }).catch(() => {});
    }
  }
}

async function tgUid(env, id) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("bm:" + id + ":" + env.BOT_TOKEN));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}
// Имя из Telegram для рейтинга (13.12.2026): только первое слово, до 16 символов — как в рейтинге и как ник
// («Александр Владимирович» → «Александр»). Без управляющих, невидимых и «переворачивающих текст» символов.
function cleanName(s) {
  const w = String(s || "").replace(/[\u0000-\u001f\u007f-\u009f<>\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").trim().split(/\s+/)[0] || "";
  return [...w].slice(0, 16).join("") || null;
}

async function linkFromBot(env, msg, code) {
  const en = langOf(msg.from.language_code) === "en";
  const say = (text) => tg(env, "sendMessage", {
    chat_id: msg.chat.id, text,
    reply_markup: { inline_keyboard: [[{ text: en ? "▶ Play" : "▶ Играть", web_app: { url: env.GAME_URL } }]] },
  });
  const t = now(), h = await sha256hex(code);
  const tok = await env.DB.prepare("SELECT uid, created FROM link_tokens WHERE h=?").bind(h).first();
  await env.DB.prepare("DELETE FROM link_tokens WHERE h=?").bind(h).run();
  if (!tok || t - tok.created > LINK_TTL) {
    return say(en ? "⏳ This link has expired. Open the app → Settings → “Link Telegram” and try again."
                  : "⏳ Ссылка устарела. Открой приложение → Настройки → «Привязать Telegram» и попробуй ещё раз.");
  }
  const other = tok.uid, main = await tgUid(env, msg.from.id);
  const acc = await env.DB.prepare("SELECT a.uid FROM app_accounts a LEFT JOIN aliases al ON al.uid=a.uid WHERE a.uid=? AND al.uid IS NULL").bind(other).first();
  if (!acc) return say(en ? "This app is already linked to Telegram." : "Это приложение уже привязано к Telegram.");
  // не больше LINK_MAX_DEVICES телефонов на профиль — иначе можно «наферить» монеты на куче аккаунтов приложения и слить в один
  const devs = await env.DB.prepare("SELECT count(*) n FROM aliases WHERE profile=?").bind(main).first();
  if (devs && devs.n >= parseInt(env.LINK_MAX_DEVICES || "3", 10)) return say(en ? "⚠️ This Telegram account already has the maximum number of linked phones." : "⚠️ К этому Telegram уже привязано максимальное число телефонов.");
  const expOther = await expProg(env, other), expMain = await expProg(env, main);
  const sub = (col) => `coalesce((SELECT ${col} FROM players o WHERE o.uid=?2),0)`;
  const dayNew = "coalesce((SELECT d_day FROM players o WHERE o.uid=?2),'')>coalesce(d_day,'')"; // задания дня берём у того, кто играл позже
  await env.DB.batch([
    // профиль Telegram (если игрок ещё не играл в Telegram); он сам запустил бота — писать ему можно
    env.DB.prepare("INSERT INTO players(uid,name,first_ts,last_ts,pm,tg_id,src,lang) VALUES(?,?,?,?,1,?,'tg',?) ON CONFLICT(uid) DO UPDATE SET pm=1, tg_id=excluded.tg_id")
      .bind(main, cleanName(msg.from.first_name), t, t, msg.from.id, en ? "en" : "ru"),
    env.DB.prepare(`UPDATE players SET best=max(best,${sub("best")}), games=games+${sub("games")}, total_score=total_score+${sub("total_score")},
      best_combo=max(best_combo,${sub("best_combo")}), best_lines=max(best_lines,${sub("best_lines")}), coins=coins+${sub("coins")},
      ${["v_best", "v_combo", "v_lines"].map((c) => `${c}=max(${c},${sub(c)})`).join(", ")},
      ${["d_games", "d_lines", "d_sum", "d_best", "d_combo", "d_ln", "d_done"].map((c) => `${c}=CASE WHEN ${dayNew} THEN ${sub(c)} ELSE ${c} END`).join(", ")},
      d_day=CASE WHEN ${dayNew} THEN (SELECT d_day FROM players o WHERE o.uid=?2) ELSE d_day END,
      first_ts=min(coalesce(first_ts,?3),coalesce((SELECT first_ts FROM players o WHERE o.uid=?2),?3)),
      last_ts=max(coalesce(last_ts,0),${sub("last_ts")}) WHERE uid=?1`).bind(main, other, t),
    env.DB.prepare("UPDATE games SET uid=? WHERE uid=?").bind(main, other),
    // магазин: предметы объединяются, надетое — профиля Telegram, а если там стартовое — из приложения
    env.DB.prepare("INSERT OR IGNORE INTO items(uid,item,ts) SELECT ?, item, ts FROM items WHERE uid=?").bind(main, other),
    env.DB.prepare("DELETE FROM items WHERE uid=?").bind(other),
    env.DB.prepare("INSERT OR IGNORE INTO ach(uid,id,ts) SELECT ?, id, ts FROM ach WHERE uid=?").bind(main, other),
    env.DB.prepare("DELETE FROM ach WHERE uid=?").bind(other),
    env.DB.prepare("UPDATE coin_log SET uid=? WHERE uid=?").bind(main, other),
    env.DB.prepare(`INSERT INTO exp_stats SELECT ?1,v,n,tries,wins,stuck,out,quits,first_win,stars,left_sum,sec_sum,first_ts,last_ts FROM exp_stats WHERE uid=?2
      ON CONFLICT(uid,v,n) DO UPDATE SET tries=tries+excluded.tries, wins=wins+excluded.wins, stuck=stuck+excluded.stuck, out=out+excluded.out, quits=quits+excluded.quits,
      first_win=coalesce(min(first_win,excluded.first_win),first_win,excluded.first_win), stars=max(stars,excluded.stars), left_sum=left_sum+excluded.left_sum,
      sec_sum=sec_sum+excluded.sec_sum, first_ts=min(first_ts,excluded.first_ts), last_ts=max(last_ts,excluded.last_ts)`).bind(main, other),
    env.DB.prepare("DELETE FROM exp_stats WHERE uid=?").bind(other),
    ...(expOther.stars || expOther.ok ? [expPut(env, main, expMerge(expMain.stars, expOther.stars), t), env.DB.prepare("UPDATE exp_prog SET ok=? WHERE uid=?").bind(expMerge(expMain.ok, expOther.ok), main), env.DB.prepare("DELETE FROM exp_prog WHERE uid=?").bind(other)] : []),
    env.DB.prepare(`UPDATE players SET theme=coalesce(theme,(SELECT theme FROM players o WHERE o.uid=?2)), fx=coalesce(fx,(SELECT fx FROM players o WHERE o.uid=?2)),
      avatar=coalesce(avatar,(SELECT avatar FROM players o WHERE o.uid=?2)) WHERE uid=?1`).bind(main, other),
    env.DB.prepare("DELETE FROM players WHERE uid=?").bind(other),
    env.DB.prepare("DELETE FROM nicks WHERE uid=?").bind(other),
    env.DB.prepare("UPDATE aliases SET profile=? WHERE profile=?").bind(main, other),
    env.DB.prepare("INSERT INTO aliases(uid,profile,ts) VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET profile=excluded.profile").bind(other, main, t),
    env.DB.prepare("DELETE FROM link_tokens WHERE uid=?").bind(other),
  ]);
  appUsers.clear(); memCache.clear();
  return say(en ? "✅ Done! The app is now linked to your Telegram. Your best score and stats are shared — play wherever you like."
                : "✅ Готово! Приложение привязано к твоему Telegram. Рекорд и статистика теперь общие — играй где удобно.");
}

// Проверяем подпись Telegram initData. Возвращает { uid, name } или null.
// uid — обезличенный хэш от user.id; name — first_name (до 20 символов) для рейтинга.
async function userInfo(env, initData) {
  if (typeof initData !== "string" || !initData || initData.length > 4000) return null;
  try {
    const p = new URLSearchParams(initData);
    const hash = p.get("hash");
    if (!hash) return null;
    p.delete("hash");
    const check = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n");
    const enc = new TextEncoder();
    const hmac = async (key, msg) => {
      const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return new Uint8Array(await crypto.subtle.sign("HMAC", k, typeof msg === "string" ? enc.encode(msg) : msg));
    };
    const secret = await hmac(enc.encode("WebAppData"), env.BOT_TOKEN);
    const sig = [...(await hmac(secret, check))].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (sig !== hash) return null;
    // подпись старше INITDATA_MAX_AGE часов не принимаем (защита от повторного использования перехваченных данных)
    const age = now() - parseInt(p.get("auth_date") || "0", 10);
    if (!(age >= -300 && age <= parseInt(env.INITDATA_MAX_AGE_H || "48", 10) * 3600)) return null;
    const user = JSON.parse(p.get("user") || "{}");
    if (!user.id) return null;
    const d = await crypto.subtle.digest("SHA-256", enc.encode("bm:" + user.id + ":" + env.BOT_TOKEN));
    const uid = [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
    // имя без управляющих, невидимых и «переворачивающих текст» символов
    const name = cleanName(user.first_name);
    const pm = user.allows_write_to_pm === true ? 1 : 0; // разрешил ли игрок боту писать ему (чат с ботом есть)
    return { uid, name, pm, tgId: user.id, src: "tg", langCode: String(user.language_code || "") }; // tgId сохраняется в базе ТОЛЬКО если игрок разрешил боту писать (pm=1) — для оповещений
  } catch {
    return null;
  }
}

/* ---------- Оповещение «Рейтинг шахтёров обновился» (вариант C, без имён — решение владельца 08.12.2026) ----------
   Новый лидер ставит рассылку в meta; каждую минуту cron отправляет её следующей порции (до TOP_NEWS_BATCH),
   так укладываемся в лимит запросов бесплатного плана Cloudflare. Каждому — не чаще раза в сутки;
   самому лидеру не шлём. Если пока идёт рассылка лидер сменился снова — дальше уходит новое число. */
const topNewsText = (score, lang) => {
  const f = (n) => n.toLocaleString(lang === "en" ? "en-US" : "ru-RU");
  if (lang === "en") return `🏆 <b>The miner ranking has changed!</b>\n\n` +
    `The new leader mined <b>${f(score)} blocks</b> and took 1st place.\n` +
    `To become first, you need <b>${f(score + 1)}</b>. Up for it?`;
  return `🏆 <b>Рейтинг шахтёров обновился!</b>\n\n` +
    `Новый лидер добыл <b>${f(score)} блоков</b> и вырвался на 1-е место.\n` +
    `Чтобы стать первым, нужно <b>${f(score + 1)}</b>. Попробуешь?`;
};
async function sendTopNews(env) {
  const m = await env.DB.prepare("SELECT k, v FROM meta WHERE k IN ('bc_score','bc_uid','bc_ts')").all().catch(() => null);
  const bc = Object.fromEntries(((m && m.results) || []).map((x) => [x.k, x.v]));
  if (!bc.bc_score) return { sent: 0 };
  const score = parseInt(bc.bc_score, 10), t = now();
  const batch = parseInt(env.TOP_NEWS_BATCH || "35", 10);
  const list = (await env.DB.prepare(
    "SELECT uid, tg_id, lang FROM players WHERE pm=1 AND tg_id IS NOT NULL AND uid<>? AND (notify_ts IS NULL OR notify_ts<?) LIMIT ?"
  ).bind(bc.bc_uid || "", t - 86400, batch).all()).results || [];
  if (!list.length) {
    await env.DB.prepare("DELETE FROM meta WHERE k IN ('bc_score','bc_uid','bc_ts')").run();
    return { sent: 0, done: true };
  }
  const msg = (lang) => ({
    text: topNewsText(score, lang),
    markup: { inline_keyboard: [[{ text: lang === "en" ? "⛏ Accept the challenge" : "⛏ Принять вызов", web_app: { url: env.GAME_URL } }]] },
  });
  const M = { ru: msg("ru"), en: msg("en") };
  const upd = [];
  let sent = 0;
  for (const p of list) {
    let r = null;
    const m = M[p.lang === "en" ? "en" : "ru"]; // у старых игроков язык не записан — русский
    try { r = await tg(env, "sendMessage", { chat_id: p.tg_id, text: m.text, parse_mode: "HTML", reply_markup: m.markup }); } catch {}
    if (r && r.status === 403) {
      // бот заблокирован или разрешение отозвано — больше не пишем и стираем Telegram id
      upd.push(env.DB.prepare("UPDATE players SET pm=0, tg_id=NULL, notify_ts=? WHERE uid=?").bind(t, p.uid));
    } else {
      if (r && r.ok) sent++;
      upd.push(env.DB.prepare("UPDATE players SET notify_ts=? WHERE uid=?").bind(t, p.uid));
    }
  }
  await env.DB.batch(upd);
  return { sent };
}

async function webhookSecret(token) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token || ""));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
}

const esc = (s) => String(s || "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

async function welcome(env, msg) {
  const en = langOf(msg.from && msg.from.language_code) === "en";
  const name = esc(msg.from && msg.from.first_name) || (en ? "miner" : "шахтёр");
  const caption = en ?
    `Hi, <b>${name}</b>! ⛏\n\n` +
    `Welcome to <b>Block Miner</b> — place pieces, complete lines and mine blocks.\n\n` +
    `Tap “Play” and try to beat the record!` :
    `Привет, <b>${name}</b>! ⛏\n\n` +
    `Добро пожаловать в <b>Block Miner</b> — ставь фигуры, собирай линии и добывай блоки.\n\n` +
    `Жми «Играть» и попробуй побить рекорд!`;

  await tg(env, "sendPhoto", {
    chat_id: msg.chat.id,
    photo: env.BANNER_URL,
    caption,
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [{ text: en ? "▶ Play" : "▶ Играть", web_app: { url: env.GAME_URL } }],
      ],
    },
  });
}

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  // Telegram ограничивает частоту сообщений бота: при 429 ждём, сколько он просит (до 3 с), и пробуем ещё раз
  if (r.status === 429) {
    const j = await r.json().catch(() => ({}));
    const wait = Math.min(3, (j.parameters && j.parameters.retry_after) || 1);
    await new Promise((res) => setTimeout(res, wait * 1000));
    return fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }
  if (!r.ok) console.log(method, r.status, await r.text());
  return r;
}
