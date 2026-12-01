// Сервер бота Block Miner (Cloudflare Worker).
// Telegram присылает сюда сообщения (webhook). На /start бот отвечает приветствием с кнопками.
// BOT_TOKEN — секрет Cloudflare (кладётся автоматически из GitHub Secrets при деплое).

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/api/game") return saveGame(req, env);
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

/* ---------- Статистика партий ---------- */
// Игра шлёт сюда итог партии (text/plain JSON, без CORS-предзапроса).
// Защита места: дневной потолок записей STATS_DAILY_CAP, автоочистка в scheduled().
async function saveGame(req, env) {
  const cors = { "Access-Control-Allow-Origin": env.GAME_ORIGIN || "*" };
  if (req.method === "OPTIONS") return new Response(null, { headers: { ...cors, "Access-Control-Allow-Headers": "content-type" } });
  if (req.method !== "POST") return new Response("method", { status: 405, headers: cors });
  try {
    const raw = await req.text();
    if (raw.length > 4000) return new Response("too big", { status: 413, headers: cors });
    const d = JSON.parse(raw);

    const day = new Date().toISOString().slice(0, 10);
    const cap = parseInt(env.STATS_DAILY_CAP || "20000", 10);
    const row = await env.DB.prepare(
      "INSERT INTO daily_counter(day,n) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET n=n+1 RETURNING n"
    ).bind(day).first();
    if (row && row.n > cap) return new Response("cap", { headers: cors });

    const uid = await userHash(env, d.initData);
    const int = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
    const str = (v, max, re) => (typeof v === "string" && re.test(v) ? v.slice(0, max) : null);

    await env.DB.prepare(
      "INSERT INTO games(ts,gid,uid,score,moves,lines,max_combo,dur,revived,reason,board,tray,ver) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(
      Math.floor(Date.now() / 1000),
      str(d.gid, 16, /^[a-z0-9]+$/),
      uid,
      int(d.score, 1e9), int(d.moves, 1e6), int(d.lines, 1e6), int(d.maxCombo, 1e4), int(d.dur, 864000),
      d.revived ? 1 : 0,
      d.reason === "quit" ? "quit" : "no_moves",
      str(d.board, 64, /^[01]{64}$/),
      str(d.tray, 200, /^[01,;|]*$/),
      str(d.ver, 20, /^[\w.-]+$/)
    ).run();
    return new Response("ok", { headers: cors });
  } catch (e) {
    console.log("saveGame", e && e.message);
    return new Response("err", { status: 400, headers: cors });
  }
}

// Обезличенный id игрока: проверяем подпись Telegram initData и берём хэш от user.id.
// Если подписи нет или она неверна — NULL (партия всё равно записывается).
async function userHash(env, initData) {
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
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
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
  const share =
    "https://t.me/share/url?url=" +
    encodeURIComponent("https://t.me/" + env.BOT_USERNAME) +
    "&text=" +
    encodeURIComponent("Сможешь побить мой рекорд в Block Miner? ⛏");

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
