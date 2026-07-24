ALTER TABLE fantasy_users ADD COLUMN stripe_customer_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS fantasy_users_stripe_customer
  ON fantasy_users (stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;
