-- Имя из Telegram в рейтинге — только первое слово, до 16 символов (решение 13.12.2026: «Александр Владимирович» → «Александр»).
-- Ники, заданные вручную (custom_name=1), и прозвища приложения не трогаем.
UPDATE players SET name = substr(trim(name), 1, instr(trim(name) || ' ', ' ') - 1)
  WHERE src = 'tg' AND custom_name = 0 AND name IS NOT NULL AND instr(trim(name), ' ') > 0;
UPDATE players SET name = substr(name, 1, 16) WHERE src = 'tg' AND custom_name = 0 AND length(name) > 16;
