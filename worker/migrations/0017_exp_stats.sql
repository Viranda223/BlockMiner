-- Статистика экспедиции (23.12.2026): одна строка на игрока и уровень (без имён), v — версия набора уровней (LV_VER в index.html).
-- tries — попыток, wins/stuck/out/quits — чем кончились, first_win — с какой попытки прошёл, left_sum — сумма оставшихся ходов в победах.
CREATE TABLE exp_stats(uid TEXT NOT NULL, v INTEGER NOT NULL, n INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0,
  stuck INTEGER NOT NULL DEFAULT 0, out INTEGER NOT NULL DEFAULT 0, quits INTEGER NOT NULL DEFAULT 0, first_win INTEGER, stars INTEGER NOT NULL DEFAULT 0,
  left_sum INTEGER NOT NULL DEFAULT 0, sec_sum INTEGER NOT NULL DEFAULT 0, first_ts INTEGER, last_ts INTEGER, PRIMARY KEY(uid,v,n)) WITHOUT ROWID;
