-- Оплата звёздами Telegram (13.12.2026): каждый платёж с номером Telegram — для возвратов и споров.
-- Записи о платежах не удаляются вместе с аккаунтом (финансовая история; uid — обезличенный хэш).
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  charge TEXT NOT NULL UNIQUE,      -- telegram_payment_charge_id
  uid TEXT NOT NULL,                -- профиль, которому выдан предмет
  item TEXT NOT NULL,               -- "avatar:golem"
  stars INTEGER NOT NULL,
  tg_user INTEGER NOT NULL,         -- кто платил (нужно для возврата refundStarPayment)
  ts INTEGER NOT NULL,
  refunded INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS payments_uid ON payments(uid);
