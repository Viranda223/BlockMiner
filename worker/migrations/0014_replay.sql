-- Анти-чит (13.12.2026): повтор партии на сервере.
-- seed — «зерно» партии, выданное сервером (одно зерно = одна партия, повтор отправки не засчитывается дважды);
-- vr — проверка повтором: 1 сошлось, 0 не проверялась (старая версия игры, второй шанс, без зерна), -1 не сошлось (подделка).
-- flag: 0 честная, 1 неправдоподобная, 2 повтор не сошёлся, 3 без проверки при включённом REPLAY_ENFORCE.
ALTER TABLE games ADD COLUMN seed TEXT;
ALTER TABLE games ADD COLUMN vr INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS games_seed ON games(seed) WHERE seed IS NOT NULL;
