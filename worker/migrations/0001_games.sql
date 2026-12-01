-- Статистика партий Block Miner. Одна строка = одна партия (или её продолжение после второго шанса).
CREATE TABLE IF NOT EXISTS games (
  id        INTEGER PRIMARY KEY,
  ts        INTEGER NOT NULL,      -- время записи, unix-секунды
  gid       TEXT,                  -- id партии (общий для партии и её второго шанса)
  uid       TEXT,                  -- обезличенный id игрока (хэш), NULL вне Telegram
  score     INTEGER,
  moves     INTEGER,
  lines     INTEGER,
  max_combo INTEGER,
  dur       INTEGER,               -- длительность, секунды
  revived   INTEGER,               -- 1, если это продолжение после второго шанса
  reason    TEXT,                  -- no_moves | quit
  board     TEXT,                  -- поле в конце: 64 символа 0/1
  tray      TEXT,                  -- оставшиеся фигуры, например "111|1,1;1,1"
  ver       TEXT                   -- версия игры
);
CREATE INDEX IF NOT EXISTS idx_games_ts ON games(ts);
CREATE TABLE IF NOT EXISTS daily_counter (day TEXT PRIMARY KEY, n INTEGER NOT NULL);
