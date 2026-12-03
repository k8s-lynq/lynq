-- A SaaS tenant list with its own column names. lynqhub.yaml maps them to the variables the
-- customer-web LynqForms read: tenant_id → uid, enabled → activate, container_image → image,
-- tier → plan. Loads into MySQL (the quickstart's ConfigMap) and SQLite (the Playground).
CREATE TABLE tenants (
  tenant_id       VARCHAR(63) PRIMARY KEY,
  enabled         BOOLEAN NOT NULL DEFAULT FALSE,
  tier            VARCHAR(32) NOT NULL DEFAULT 'starter',
  container_image VARCHAR(255) NOT NULL DEFAULT 'nginx:1.27',
  region          VARCHAR(32)
);

INSERT INTO tenants (tenant_id, enabled, tier, container_image, region) VALUES
  ('northwind',  TRUE,  'enterprise', 'nginx:1.27', 'eu-west'),
  ('contoso',    TRUE,  'pro',        'nginx:1.27', 'us-east'),
  ('fabrikam',   FALSE, 'pro',        'nginx:1.27', 'us-east'),
  ('initech',    TRUE,  'starter',    'nginx:1.26', NULL),
  ('globex',     TRUE,  'pro',        'nginx:1.27', 'ap-south'),
  ('umbrella',   FALSE, 'starter',    'nginx:1.27', NULL),
  ('hooli',      TRUE,  'enterprise', 'nginx:1.28', 'us-west'),
  ('vandelay',   TRUE,  'starter',    'nginx:1.27', 'eu-west');
