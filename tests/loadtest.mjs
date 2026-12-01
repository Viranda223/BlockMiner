// Нагрузочный тест боевого сервера: N виртуальных игроков одновременно (с настоящими подписями Telegram).
// Каждый: открывает игру (предзагрузка рейтинга) → играет → отправляет партию → открывает рейтинг.
// Запуск (в GitHub Actions): BOT_TOKEN=... BASE=https://... STAGES=100,300,1000 node tests/loadtest.mjs
import { createHmac } from "node:crypto";

const BASE = process.env.BASE;
const TOKEN = process.env.BOT_TOKEN;
const STAGES = (process.env.STAGES || "100,300,1000").split(",").map(Number);
if (!BASE || !TOKEN) { console.error("нужны BASE и BOT_TOKEN"); process.exit(1); }

const secret = createHmac("sha256", "WebAppData").update(TOKEN).digest();
function initData(id) {
  const params = { auth_date: String(Math.floor(Date.now() / 1000)), query_id: "LT" + id, user: JSON.stringify({ id, first_name: "Нагрузка" }) };
  const dcs = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("\n");
  return new URLSearchParams({ ...params, hash: createHmac("sha256", secret).update(dcs).digest("hex") }).toString();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);

async function req(stats, name, path, body) {
  const t = performance.now();
  let status = 0;
  try {
    const r = await fetch(BASE + path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "text/plain" }, signal: AbortSignal.timeout(15000) });
    status = r.status; await r.text();
  } catch (e) { status = e.name === "TimeoutError" ? "timeout" : "network"; }
  const ms = performance.now() - t;
  (stats[name] ||= { lat: [], codes: {} }).lat.push(ms);
  stats[name].codes[status] = (stats[name].codes[status] || 0) + 1;
}

async function player(stats, id, rampMs) {
  await sleep(rnd(0, rampMs));                      // все стартуют в пределах rampMs — почти одновременно
  const init = initData(id);
  await req(stats, "открытие игры (рейтинг)", "/api/stats", { initData: init, period: "all" });
  await sleep(rnd(500, 2000));                      // «играет»
  const moves = 30 + Math.floor(rnd(0, 20));
  await req(stats, "запись партии", "/api/game", { initData: init, gid: "lt" + id.toString(36).slice(-8), score: moves * 4, moves, lines: 8, maxCombo: 2, dur: 90, reason: "no_moves", ver: "loadtest" });
  await sleep(rnd(200, 1000));
  await req(stats, "открытие рейтинга", "/api/stats", { initData: init, period: "all" });
}

const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };
const report = [];
let idBase = 9_900_000_000 + Math.floor(Math.random() * 1e6) * 1000;   // id, которых нет у реальных людей
for (const n of STAGES) {
  const stats = {};
  const t0 = performance.now();
  await Promise.all(Array.from({ length: n }, (_, i) => player(stats, idBase + i, Math.min(3000, n * 3))));
  const secs = (performance.now() - t0) / 1000;
  idBase += n + 10;
  const lines = Object.entries(stats).map(([name, s]) => ({
    запрос: name, всего: s.lat.length, коды: s.codes,
    p50_мс: Math.round(pct(s.lat, 0.5)), p95_мс: Math.round(pct(s.lat, 0.95)), p99_мс: Math.round(pct(s.lat, 0.99)), макс_мс: Math.round(Math.max(...s.lat)),
  }));
  const all = Object.values(stats).flatMap((s) => Object.entries(s.codes));
  const total = all.reduce((a, [, c]) => a + c, 0), ok = all.filter(([k]) => k === "200").reduce((a, [, c]) => a + c, 0);
  report.push({ игроков_одновременно: n, секунд: +secs.toFixed(1), запросов: total, успешных: ok, ошибок: total - ok, запросов_в_секунду_пик: Math.round(total / Math.max(1, secs)), детали: lines });
  await sleep(10000);
}
console.log("ИТОГИ_НАГРУЗКИ " + JSON.stringify(report));
