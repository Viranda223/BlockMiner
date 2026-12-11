-- Игроки Android-приложения (решение владельца 11.12.2026): свой рейтинг, отдельно от Telegram.
-- src: 'tg' — игрок из Telegram, 'app' — из приложения.
ALTER TABLE players ADD COLUMN src TEXT NOT NULL DEFAULT 'tg';
CREATE INDEX IF NOT EXISTS idx_players_src_best ON players(src, best);
-- Аккаунт приложения: номер (для ника userN), uid игрока, хэш секретного ключа (сам ключ хранится только в телефоне),
-- name_key — ник в нижнем регистре (уникальность ников внутри приложения).
CREATE TABLE IF NOT EXISTS app_accounts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  uid        TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  name_key   TEXT UNIQUE,
  created    INTEGER NOT NULL
);
