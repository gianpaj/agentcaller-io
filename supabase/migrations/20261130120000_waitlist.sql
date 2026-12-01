-- Landing-page waitlist. The platform writes through DATABASE_URL; RLS without
-- policies keeps the table closed to the PostgREST anon and authenticated roles.
CREATE TABLE waitlist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT waitlist_email_key UNIQUE (email),
  CONSTRAINT waitlist_email_check CHECK (
    email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254
  )
);
ALTER TABLE waitlist ENABLE ROW LEVEL SECURITY;
