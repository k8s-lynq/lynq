CREATE TABLE preview_environments (
  env_id       VARCHAR(63)   PRIMARY KEY,    -- e.g. 'pr-1234'
  repo         VARCHAR(255)  NOT NULL,
  branch       VARCHAR(255)  NOT NULL,
  commit_sha   VARCHAR(40)   NOT NULL,
  image_tag    VARCHAR(255)  NOT NULL,        -- fully-qualified Docker image
  base_domain  VARCHAR(255)  NOT NULL,        -- e.g. 'preview.company.com'
  ttl_hours    INT           DEFAULT 48,
  opened_by    VARCHAR(100),
  is_active    BOOLEAN       DEFAULT TRUE,
  created_at   TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP     DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
