-- Игроки: личные показатели за всё время + имя для рейтинга + флаг «скрыть меня».
CREATE TABLE IF NOT EXISTS players (
  uid         TEXT PRIMARY KEY,     -- обезличенный id (хэш от Telegram user.id)
  name        TEXT,                 -- имя из Telegram (first_name, до 20 символов), для рейтинга
  hidden      INTEGER NOT NULL DEFAULT 0,
  best        INTEGER NOT NULL DEFAULT 0,
  games       INTEGER NOT NULL DEFAULT 0,
  total_score INTEGER NOT NULL DEFAULT 0,
  best_combo  INTEGER NOT NULL DEFAULT 0,
  best_lines  INTEGER NOT NULL DEFAULT 0,
  first_ts    INTEGER,
  last_ts     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_players_best ON players(best);

-- Перенос уже записанных партий
INSERT OR IGNORE INTO players(uid,best,games,total_score,best_combo,best_lines,first_ts,last_ts)
SELECT uid, max(score), count(*), sum(score), max(max_combo), max(lines), min(ts), max(ts)
FROM games WHERE uid IS NOT NULL GROUP BY uid;
