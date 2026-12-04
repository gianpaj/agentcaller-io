ALTER TABLE calls DROP CONSTRAINT calls_operator_authorization_check;
ALTER TABLE calls ADD CONSTRAINT calls_operator_authorization_check CHECK (
 (funding_source = 'operator' AND operator_authorized_by = client_id AND operator_authorized_by IS NOT NULL AND payment_state = 'not_required' AND coalesce(task->>'type','') in ('connect_me', 'information') AND stripe_billing_account_id IS NULL AND billing_authorization_id IS NULL)
 OR (funding_source = 'x402' AND operator_authorized_by IS NULL AND payment_state IN ('authorized','settling','settled','failed') AND stripe_billing_account_id IS NULL AND billing_authorization_id IS NULL)
 OR (funding_source = 'stripe_postpaid' AND operator_authorized_by IS NULL AND stripe_billing_account_id IS NOT NULL AND billing_authorization_id IS NOT NULL AND request_fingerprint IS NOT NULL AND payment_state IN ('accruing','accrued') AND task->>'type' = 'connect_me')
);

create table operator_question_calls (
  call_id uuid primary key references calls(id) on delete cascade,
  dial_permit_id uuid not null default gen_random_uuid(),
  dial_expires_at timestamptz not null,
  worker_id uuid,
  consent text check (consent in ('granted', 'declined', 'withdrawn')),
  consent_at timestamptz,
  recording_expires_at timestamptz,
  egress_id text,
  recording_ready_at timestamptz,
  recording_approved boolean not null default false,
  recording_deleted_at timestamptz
);

alter table operator_question_calls enable row level security;
