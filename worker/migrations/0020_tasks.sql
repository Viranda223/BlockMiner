-- Задания на день и новые ступени достижений (решение владельца 23.12.2026, вариант Б).
-- v_* — личные рекорды ТОЛЬКО по партиям, которые сервер переиграл сам (vr=1): по ним выдаются дорогие ступени.
-- d_* — что сделано за сегодня (сутки UTC, только проверенные партии); d_done — какие из 3 заданий уже оплачены (биты).
ALTER TABLE players ADD COLUMN v_best INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN v_combo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN v_lines INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN d_day TEXT;
ALTER TABLE players ADD COLUMN d_games INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN d_lines INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN d_sum INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN d_best INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN d_combo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN d_ln INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN d_done INTEGER NOT NULL DEFAULT 0;
UPDATE players SET
  v_best=coalesce((SELECT max(score) FROM games g WHERE g.uid=players.uid AND g.vr=1 AND g.flag=0),0),
  v_combo=coalesce((SELECT max(max_combo) FROM games g WHERE g.uid=players.uid AND g.vr=1 AND g.flag=0),0),
  v_lines=coalesce((SELECT max(lines) FROM games g WHERE g.uid=players.uid AND g.vr=1 AND g.flag=0),0);
