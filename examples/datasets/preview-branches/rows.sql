-- One row per pull request branch: an open branch gets a preview environment, a closed one is
-- cleaned up. lynqhub.yaml maps branch → uid, is_open → activate, build_image → image,
-- size → plan for the customer-web LynqForms. Loads into MySQL and SQLite.
CREATE TABLE branches (
  branch      VARCHAR(63) PRIMARY KEY,
  is_open     BOOLEAN NOT NULL DEFAULT TRUE,
  size        VARCHAR(32) NOT NULL DEFAULT 'basic',
  build_image VARCHAR(255) NOT NULL,
  author      VARCHAR(64)
);

INSERT INTO branches (branch, is_open, size, build_image, author) VALUES
  ('pr-101-login',    TRUE,  'basic', 'nginx:1.27', 'dana'),
  ('pr-102-billing',  TRUE,  'pro',   'nginx:1.28', 'lee'),
  ('pr-97-search',    FALSE, 'basic', 'nginx:1.27', 'sam'),
  ('pr-103-onboard',  TRUE,  'basic', 'nginx:1.27', NULL);
