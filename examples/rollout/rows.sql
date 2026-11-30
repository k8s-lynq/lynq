-- Ten customers, all active. Each gets one Deployment from lynqform.yaml.
CREATE TABLE IF NOT EXISTS shops (
  id      VARCHAR(63) PRIMARY KEY,
  active  BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT INTO shops (id) VALUES
  ('shop-01'), ('shop-02'), ('shop-03'), ('shop-04'), ('shop-05'),
  ('shop-06'), ('shop-07'), ('shop-08'), ('shop-09'), ('shop-10');
