-- Единый профиль игрока (решение владельца 13.12.2026): приложение можно привязать к Telegram,
-- тогда рекорд, статистика (а позже и покупки) общие на всех устройствах.
-- Профиль = строка players. Главный профиль — Telegram-игрок; привязанный аккаунт приложения
-- становится «псевдонимом» этого профиля (его прежние партии и статистика переносятся).
CREATE TABLE IF NOT EXISTS aliases (
  uid     TEXT PRIMARY KEY,   -- uid аккаунта приложения
  profile TEXT NOT NULL,      -- uid профиля (Telegram-игрок), к которому он привязан
  ts      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_aliases_profile ON aliases(profile);

-- Одноразовые коды привязки «приложение → Telegram» (в базе только хэш, живут 15 минут).
CREATE TABLE IF NOT EXISTS link_tokens (
  h       TEXT PRIMARY KEY,
  uid     TEXT NOT NULL,      -- uid аккаунта приложения
  created INTEGER NOT NULL
);

-- Ники теперь у всех (решение владельца 13.12.2026): игрок Telegram тоже может поставить свой ник.
-- Уникальность — общая для всех, по ключу ника (нижний регистр + латинские «двойники»).
CREATE TABLE IF NOT EXISTS nicks (
  key TEXT PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE    -- один ник на профиль
);
INSERT OR IGNORE INTO nicks(key, uid) SELECT name_key, uid FROM app_accounts WHERE name_key IS NOT NULL;

-- 1 — ник задан вручную: имя из Telegram больше не перезаписывает его.
ALTER TABLE players ADD COLUMN custom_name INTEGER NOT NULL DEFAULT 0;
