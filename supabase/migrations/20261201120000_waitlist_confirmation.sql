-- Double opt-in: a signup counts once its owner follows the emailed link.
-- Only a SHA-256 hash of each one-time token is stored.
ALTER TABLE waitlist
  ADD COLUMN confirmation_token_hash TEXT,
  ADD COLUMN confirmation_sent_at TIMESTAMPTZ,
  ADD COLUMN confirmed_at TIMESTAMPTZ,
  ADD CONSTRAINT waitlist_confirmation_token_hash_key UNIQUE (confirmation_token_hash),
  ADD CONSTRAINT waitlist_confirmed_token_check CHECK (
    confirmed_at IS NULL OR confirmation_token_hash IS NULL
  );
