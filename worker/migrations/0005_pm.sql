-- Можно ли боту писать игроку (Telegram: user.allows_write_to_pm): 1 — да, 0 — нет, NULL — ещё не знаем.
-- Нужно, чтобы просить разрешение писать только у тех, у кого его ещё нет.
ALTER TABLE players ADD COLUMN pm INTEGER;
