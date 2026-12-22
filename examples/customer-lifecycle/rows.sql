-- One row per customer. Your sign-up, billing and account pages write to this table.
CREATE DATABASE IF NOT EXISTS saas;

CREATE TABLE saas.customers (
  id      VARCHAR(63) PRIMARY KEY,
  plan    VARCHAR(16) NOT NULL DEFAULT 'free',
  active  BOOLEAN NOT NULL DEFAULT TRUE
);

-- Only the customers on Pro. A second LynqHub reads this view and adds the Pro worker.
CREATE VIEW saas.pro_customers AS
  SELECT id, active FROM saas.customers WHERE plan = 'pro';

INSERT INTO saas.customers (id, plan) VALUES
  ('beta',  'free'),
  ('gamma', 'pro');

-- Lynq only reads. The hook Jobs use an account of their own, limited to customer databases.
GRANT SELECT ON saas.* TO 'lynq_reader'@'%';
CREATE USER IF NOT EXISTS 'customer_admin'@'%' IDENTIFIED BY 'lynq-demo-password';
GRANT ALL ON `customer\_%`.* TO 'customer_admin'@'%';
