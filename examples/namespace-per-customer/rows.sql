-- One row per customer. Each active row gets a namespace named after its id.
CREATE TABLE IF NOT EXISTS tenants (
  id      VARCHAR(63) PRIMARY KEY,
  plan    VARCHAR(16) NOT NULL DEFAULT 'free',
  active  BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT INTO tenants (id, plan) VALUES
  ('acme',  'pro'),
  ('beta',  'free'),
  ('gamma', 'pro');
