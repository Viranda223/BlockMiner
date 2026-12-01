// Сервер бота Block Miner (Cloudflare Worker).
// Telegram присылает сюда сообщения (webhook). На /start бот отвечает приветствием с кнопками.
// BOT_TOKEN — секрет Cloudflare (кладётся автоматически из GitHub Secrets при деплое).

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/api/game") return saveGame(req, env);
    if (url.pathname === "/api/stats") return getStats(req, env);
    if (url.pathname === "/api/settings") return saveSettings(req, env);
    if (req.method !== "POST") return new Response("Block Miner bot is running");

    // Проверяем, что запрос действительно от Telegram (секрет задаётся при setWebhook).
    const expected = await webhookSecret(env.BOT_TOKEN);
    if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== expected) {
      return new Response("forbidden", { status: 403 });
    }

    const update = await req.json().catch(() => null);
    const msg = update && update.message;
    try {
      if (msg && typeof msg.text === "string" && msg.text.startsWith("/start")) {
        await welcome(env, msg);
      }
    } catch (e) {
      console.log("handler error", e && e.message);
    }
    return new Response("ok");
  },

  // Ежедневная очистка: удаляем статистику старше STATS_KEEP_DAYS дней и старые счётчики.
  async scheduled(event, env) {
    const keep = parseInt(env.STATS_KEEP_DAYS || "60", 10);
    const cutoff = Math.floor(Date.now() / 1000) - keep * 86400;
    await env.DB.prepare("DELETE FROM games WHERE ts < ?").bind(cutoff).run();
    const oldDay = new Date((cutoff - 86400) * 1000).toISOString().slice(0, 10);
    await env.DB.prepare("DELETE FROM daily_counter WHERE day < ?").bind(oldDay).run();
  },
};

/* ---------- Статистика партий и рейтинг ---------- */
// Все запросы от игры — POST text/plain JSON (без CORS-предзапроса), ответ читается благодаря Allow-Origin.
const corsH = (env) => ({ "Access-Control-Allow-Origin": env.GAME_ORIGIN || "*", "Content-Type": "application/json; charset=utf-8" });
const json = (env, data, status = 200) => new Response(JSON.stringify(data), { status, headers: corsH(env) });
const now = () => Math.floor(Date.now() / 1000);

async function readBody(req) {
  const raw = await req.text();
  if (raw.length > 6000) throw new Error("too big");
  return JSON.parse(raw || "{}");
}

// Итог партии. Защита места: дневной потолок записей STATS_DAILY_CAP, автоочистка в scheduled().
async function saveGame(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    const day = new Date().toISOString().slice(0, 10);
    const cap = parseInt(env.STATS_DAILY_CAP || "12000", 10);
    const row = await env.DB.prepare(
      "INSERT INTO daily_counter(day,n) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET n=n+1 RETURNING n"
    ).bind(day).first();
    if (row && row.n > cap) return json(env, { ok: true, capped: true });

    const user = await userInfo(env, d.initData);
    const int = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
    const str = (v, max, re) => (typeof v === "string" && re.test(v) ? v.slice(0, max) : null);
    const score = int(d.score, 1e9), lines = int(d.lines, 1e6), combo = int(d.maxCombo, 1e4), t = now();

    const stmts = [
      env.DB.prepare(
        "INSERT INTO games(ts,gid,uid,score,moves,lines,max_combo,dur,revived,reason,board,tray,ver) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)"
      ).bind(
        t, str(d.gid, 16, /^[a-z0-9]+$/), user && user.uid,
        score, int(d.moves, 1e6), lines, combo, int(d.dur, 864000),
        d.revived ? 1 : 0, d.reason === "quit" ? "quit" : "no_moves",
        str(d.board, 64, /^[01]{64}$/), str(d.tray, 200, /^[01,;|]*$/), str(d.ver, 20, /^[\w.-]+$/)
      ),
    ];
    if (user) {
      stmts.push(env.DB.prepare(
        `INSERT INTO players(uid,name,best,games,total_score,best_combo,best_lines,first_ts,last_ts) VALUES(?,?,?,1,?,?,?,?,?)
         ON CONFLICT(uid) DO UPDATE SET name=excluded.name, best=max(best,excluded.best), games=games+1,
           total_score=total_score+excluded.total_score, best_combo=max(best_combo,excluded.best_combo),
           best_lines=max(best_lines,excluded.best_lines), last_ts=excluded.last_ts`
      ).bind(user.uid, user.name, score, score, combo, lines, t, t));
    }
    await env.DB.batch(stmts);
    return json(env, { ok: true });
  } catch (e) {
    console.log("saveGame", e && e.message);
    return json(env, { error: "bad" }, 400);
  }
}

// Личная статистика + рейтинг. period: day | week | all.
// Пока игроков меньше RATING_DAILY_FROM — только постоянный рейтинг «за всё время» (mode: "all").
async function getStats(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    // Всё, что не зависит друг от друга, — параллельно (быстрее ответ).
    const [user, total] = await Promise.all([userInfo(env, d.initData), cachedPlayers(env)]);
    const from = parseInt(env.RATING_DAILY_FROM || "300", 10);
    const mode = total >= from ? "periods" : "all";
    let period = mode === "all" ? "all" : ["day", "week", "all"].includes(d.period) ? d.period : "day";

    const myUid = user && user.uid;
    const [topRaw, p] = await Promise.all([
      cachedTop(env, period),
      user ? env.DB.prepare("SELECT * FROM players WHERE uid=?").bind(user.uid).first() : null,
    ]);
    const top = topRaw.map((r) => ({ name: r.name, score: r.score, me: !!myUid && r.uid === myUid }));
    let me = null, personal = null;
    if (user) {
      if (p) {
        personal = { best: p.best, games: p.games, avg: p.games ? Math.round(p.total_score / p.games) : 0, bestCombo: p.best_combo, hidden: !!p.hidden };
        const myScore = period === "all" ? p.best : await periodBest(env, user.uid, period);
        if (myScore != null) me = { score: myScore, place: await placeOf(env, period, myScore) };
      }
    }
    return json(env, { mode, period, players: total, threshold: from, top, me, personal });
  } catch (e) {
    console.log("getStats", e && e.message);
    return json(env, { error: "bad" }, 400);
  }
}

async function saveSettings(req, env) {
  if (req.method !== "POST") return json(env, { error: "method" }, 405);
  try {
    const d = await readBody(req);
    const user = await userInfo(env, d.initData);
    if (!user) return json(env, { error: "auth" }, 401);
    await env.DB.prepare(
      "INSERT INTO players(uid,name,hidden,first_ts,last_ts) VALUES(?,?,?,?,?) ON CONFLICT(uid) DO UPDATE SET hidden=excluded.hidden"
    ).bind(user.uid, user.name, d.hidden ? 1 : 0, now(), now()).run();
    await caches.default.delete(cacheKey(env, "top-all")).catch(() => {});
    return json(env, { ok: true, hidden: !!d.hidden });
  } catch (e) {
    return json(env, { error: "bad" }, 400);
  }
}

function periodStart(period) {
  const n = new Date();
  if (period === "day") return Math.floor(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()) / 1000);
  // неделя с понедельника (UTC)
  const dow = (n.getUTCDay() + 6) % 7;
  return Math.floor(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() - dow) / 1000);
}

async function periodBest(env, uid, period) {
  const r = await env.DB.prepare("SELECT max(score) m FROM games WHERE uid=? AND ts>=?").bind(uid, periodStart(period)).first();
  return r && r.m != null ? r.m : null;
}

async function placeOf(env, period, score) {
  if (period === "all") {
    const r = await env.DB.prepare("SELECT count(*) c FROM players WHERE hidden=0 AND best>?").bind(score).first();
    return (r ? r.c : 0) + 1;
  }
  const r = await env.DB.prepare(
    `SELECT count(*) c FROM (SELECT g.uid, max(g.score) m FROM games g JOIN players p ON p.uid=g.uid
       WHERE g.ts>=? AND p.hidden=0 GROUP BY g.uid) WHERE m>?`
  ).bind(periodStart(period), score).first();
  return (r ? r.c : 0) + 1;
}

// Кэш на 60 секунд, чтобы частые открытия рейтинга не тратили лимит чтений базы.
const cacheKey = (env, k) => new Request("https://cache.blockminer/" + k);
async function cached(env, k, ttl, fn) {
  const key = cacheKey(env, k);
  const hit = await caches.default.match(key).catch(() => null);
  if (hit) return hit.json();
  const val = await fn();
  await caches.default.put(key, new Response(JSON.stringify(val), { headers: { "Cache-Control": "max-age=" + ttl } })).catch(() => {});
  return val;
}
const cachedPlayers = (env) => cached(env, "players", 60, async () => {
  const r = await env.DB.prepare("SELECT count(*) c FROM players WHERE games>0").first();
  return r ? r.c : 0;
});
const cachedTop = (env, period) => cached(env, "top-" + period + (period === "all" ? "" : "-" + periodStart(period)), 60, async () => {
  const q = period === "all"
    ? env.DB.prepare("SELECT uid, coalesce(name,'Игрок') name, best score FROM players WHERE hidden=0 AND games>0 ORDER BY best DESC LIMIT 10")
    : env.DB.prepare(
        `SELECT g.uid uid, coalesce(p.name,'Игрок') name, max(g.score) score FROM games g JOIN players p ON p.uid=g.uid
           WHERE g.ts>=? AND p.hidden=0 GROUP BY g.uid ORDER BY score DESC LIMIT 10`
      ).bind(periodStart(period));
  const r = await q.all();
  return r.results || [];
});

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
    const user = JSON.parse(p.get("user") || "{}");
    if (!user.id) return null;
    const d = await crypto.subtle.digest("SHA-256", enc.encode("bm:" + user.id + ":" + env.BOT_TOKEN));
    const uid = [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
    const name = String(user.first_name || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 20) || null;
    return { uid, name };
  } catch {
    return null;
  }
}

async function webhookSecret(token) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token || ""));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
}

const esc = (s) => String(s || "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

async function welcome(env, msg) {
  const name = esc(msg.from && msg.from.first_name) || "майнер";
  // Текст приглашения объясняет новичку, что это за игра; ссылка ?startapp сразу открывает игру.
  const share =
    "https://t.me/share/url?url=" +
    encodeURIComponent("https://t.me/" + env.BOT_USERNAME + "?startapp=invite") +
    "&text=" +
    encodeURIComponent(
      "🎮 Смотри, какая игра есть прямо в Telegram — Block Miner ⛏\n\n" +
      "Головоломка с блоками: ставишь фигуры на поле, собираешь целые линии и набираешь очки. " +
      "Ничего скачивать не надо — открывается за секунду.\n\nПопробуй побить мой рекорд 👇"
    );

  const caption =
    `Привет, <b>${name}</b>! ⛏\n\n` +
    `Добро пожаловать в <b>Block Miner</b> — ставь блоки, собирай линии и добывай сатоши.\n\n` +
    `Жми «Играть» и попробуй побить рекорд!`;

  await tg(env, "sendPhoto", {
    chat_id: msg.chat.id,
    photo: env.BANNER_URL,
    caption,
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [{ text: "▶ Играть", web_app: { url: env.GAME_URL } }],
        [{ text: "👥 Позвать друга", url: share }],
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
  if (!r.ok) console.log(method, r.status, await r.text());
  return r;
}
