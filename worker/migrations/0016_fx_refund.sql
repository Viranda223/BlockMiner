-- 18.12.2026 (решение владельца): эффект и фон стали частью темы, отдельные эффекты больше не продаются.
-- Купленные эффекты возвращаем монетами по их цене в монетах (звёзды × 5, округление до 50) и убираем из профиля.
-- (Без временных таблиц — Cloudflare D1 их не разрешает.)
INSERT INTO coin_log(ts, uid, amount, reason)
  SELECT CAST(strftime('%s','now') AS INTEGER), uid, CASE item WHEN 'fx:gold' THEN 500 WHEN 'fx:dia' THEN 600 WHEN 'fx:fire' THEN 600 WHEN 'fx:bolt' THEN 750 WHEN 'fx:confetti' THEN 200 WHEN 'fx:stars' THEN 350 WHEN 'fx:bubbles' THEN 300 WHEN 'fx:sakura' THEN 450 WHEN 'fx:pixel' THEN 450 WHEN 'fx:snow' THEN 350 ELSE 0 END, 'refund:' || item FROM items WHERE item LIKE 'fx:%';
UPDATE players SET coins = coalesce(coins, 0) + (SELECT coalesce(sum(CASE item WHEN 'fx:gold' THEN 500 WHEN 'fx:dia' THEN 600 WHEN 'fx:fire' THEN 600 WHEN 'fx:bolt' THEN 750 WHEN 'fx:confetti' THEN 200 WHEN 'fx:stars' THEN 350 WHEN 'fx:bubbles' THEN 300 WHEN 'fx:sakura' THEN 450 WHEN 'fx:pixel' THEN 450 WHEN 'fx:snow' THEN 350 ELSE 0 END), 0) FROM items WHERE items.uid = players.uid AND item LIKE 'fx:%')
  WHERE uid IN (SELECT uid FROM items WHERE item LIKE 'fx:%');
DELETE FROM items WHERE item LIKE 'fx:%';
UPDATE players SET fx = NULL WHERE fx IS NOT NULL;
