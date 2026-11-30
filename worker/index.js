// Сервер бота Block Miner (Cloudflare Worker).
// Telegram присылает сюда сообщения (webhook). На /start бот отвечает приветствием с кнопками.
// BOT_TOKEN — секрет Cloudflare (кладётся автоматически из GitHub Secrets при деплое).

export default {
  async fetch(req, env) {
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
};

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
