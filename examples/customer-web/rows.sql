-- One row per customer. Every active row gets its own stack.
CREATE TABLE customers (
  id      VARCHAR(63) PRIMARY KEY,
  active  BOOLEAN NOT NULL DEFAULT TRUE,
  image   VARCHAR(255) NOT NULL DEFAULT 'nginx:1.27',
  plan    VARCHAR(32) NOT NULL DEFAULT 'basic'
);

INSERT INTO customers (id, active, image, plan) VALUES
  ('acme',  TRUE,  'nginx:1.27', 'pro'),
  ('beta',  FALSE, 'nginx:1.27', 'basic'),
  ('gamma', TRUE,  'nginx:1.27', 'basic');
