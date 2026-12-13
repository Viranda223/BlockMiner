-- Магазин (13.12.2026, бесплатная пробная версия — пока только для владельца, SHOP_BETA в wrangler.toml).
-- Предметы профиля: «theme:gold», «fx:fire», «avatar:gnome» … Бесплатные стартовые (classic, std, miner) не записываются.
CREATE TABLE IF NOT EXISTS items (uid TEXT NOT NULL, item TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (uid, item));
-- Что надето (NULL = стартовое)
ALTER TABLE players ADD COLUMN theme TEXT;
ALTER TABLE players ADD COLUMN fx TEXT;
ALTER TABLE players ADD COLUMN avatar TEXT;
