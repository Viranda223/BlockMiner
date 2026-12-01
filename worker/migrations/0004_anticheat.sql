-- Защита от накрутки: подозрительные партии помечаются и не попадают в рейтинг.
ALTER TABLE games ADD COLUMN flag INTEGER NOT NULL DEFAULT 0;
