-- Оповещение «Рейтинг майнеров обновился» (решение владельца 08.12.2026).
-- tg_id хранится ТОЛЬКО у тех, кто разрешил боту писать (pm=1); при отзыве разрешения стирается.
ALTER TABLE players ADD COLUMN tg_id INTEGER;
-- когда игроку последний раз приходило оповещение (не чаще раза в сутки)
ALTER TABLE players ADD COLUMN notify_ts INTEGER;
CREATE INDEX IF NOT EXISTS idx_players_notify ON players(pm, notify_ts);
-- служебные значения: текущая рассылка (bc_score, bc_uid, bc_ts)
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
