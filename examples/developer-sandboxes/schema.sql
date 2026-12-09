CREATE TABLE developer_accounts (
  account_id     VARCHAR(63)   PRIMARY KEY,   -- e.g. 'acct-1234abc'; must be a valid Kubernetes name (lowercase, digits, '-')
  plan_type      VARCHAR(20)   NOT NULL DEFAULT 'free',  -- free | starter | growth | enterprise
  region         VARCHAR(20)   NOT NULL DEFAULT 'us-east-1',
  is_active      BOOLEAN       DEFAULT TRUE,

  storage_gb     INT           DEFAULT 5,

  owner_email    VARCHAR(255),
  created_at     TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
  closed_at      TIMESTAMP     NULL
);

-- The view computes the per-plan limits, so templates need no conditionals.
CREATE VIEW developer_accounts_with_limits AS
SELECT *,
  CASE plan_type
    WHEN 'enterprise' THEN 4
    WHEN 'growth'     THEN 2
    ELSE 1
  END AS api_replicas,
  CASE plan_type
    WHEN 'enterprise' THEN 5000
    WHEN 'growth'     THEN 1000
    WHEN 'starter'    THEN 300
    ELSE 100
  END AS rate_limit_rps
FROM developer_accounts
WHERE is_active = TRUE AND closed_at IS NULL;
