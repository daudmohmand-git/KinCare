CREATE TABLE IF NOT EXISTS email_link_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_email_link_rate_limits_reset_at
  ON email_link_rate_limits (reset_at);
