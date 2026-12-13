-- Игровые монеты (13.12.2026, макет одобрен владельцем): зарабатываются игрой, тратятся в магазине.
-- Только игровые: не покупаются за деньги и не выводятся.
ALTER TABLE players ADD COLUMN coins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN coins_day TEXT;            -- день (UTC), за который считается дневной предел монет за партии
ALTER TABLE players ADD COLUMN coins_today INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN streak INTEGER NOT NULL DEFAULT 0;     -- день серии ежедневной награды (1..7)
ALTER TABLE players ADD COLUMN streak_day TEXT;           -- когда последний раз забрал ежедневную награду
CREATE TABLE IF NOT EXISTS ach (uid TEXT NOT NULL, id TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (uid, id));
-- журнал начислений/трат (для разбора жалоб); чистится вместе со старыми партиями
CREATE TABLE IF NOT EXISTS coin_log (ts INTEGER NOT NULL, uid TEXT NOT NULL, amount INTEGER NOT NULL, reason TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS coin_log_uid ON coin_log(uid);
