# Operations

How to configure, test and run an AgentCaller deployment. The public API
documentation for agents and humans lives in `apps/docs`; release gates live in
[release readiness](release-readiness.md).

## Function region

`apps/platform/vercel.json` pins Vercel Functions to `pdx1` (Oregon), next to
the production Supabase project in `us-west-2`. Every portal page calls
Supabase Auth and PostgreSQL, so a function in another region pays a
cross-region round trip on each call. Change both together if Supabase moves.

## Scheduled drains

`apps/platform/vercel.json` runs the connect, billing, webhooks, and questions
drains every minute. All four accept `GET` from Vercel Cron. The connect,
billing, and webhooks drains also accept `POST`.
All requests require `Authorization: Bearer $CRON_SECRET`, which Vercel Cron sends when
`CRON_SECRET` is set on the project. The connect drain is designed for a
30-second interval; one minute is the Vercel Cron minimum. Local development is
covered in the README.

The billing drain returns `{"skipped":"stripe_not_configured"}` while
`STRIPE_SECRET_KEY` is unset. A set but malformed key returns `503`.

## Connect-me deployment

Apply migrations in order and deploy the bundled voice worker before the
platform when shared contracts change. Both deployments must accept the requested
business country, language, and calling window.

### Telephony

Configure the worker's `.env.example` values server-side. Use an authenticated
LiveKit outbound trunk targeting Telnyx's documented European signaling endpoint
[`sip.telnyx.eu`](https://sip.telnyx.com/), with SIP credentials and authorized
caller IDs. Trunks are provisioned separately, never per attempt. Both legs use
E.164 destinations. Configure `CONNECT_CALLER_ID_ES`, `CONNECT_CALLER_ID_IT`,
and `CONNECT_CALLBACK_CALLER_ID` separately. Set `CONNECT_CALLER_ID_IE` when
enabling Irish business calls. Each caller ID must differ from both destinations.

Telnyx lists Spain and Italy for
[Local Calling](https://support.telnyx.com/en/articles/6622229-pstn-replacement-local-calling-with-telnyx).
Coverage does not establish account readiness. Associate the SIP connection with
an [outbound profile](https://support.telnyx.com/en/articles/4320411-more-about-outbound-voice-profiles)
permitting the business destination and Spain for the callback. Verify that
`IE` is permitted before activating an Irish rate card. The dated holaBrisa
US/Canada snapshot is not a current account check. Its inbound integration does
not implement this workflow.

Same-country routing needs a Telnyx caller-ID number with Local Calling enabled;
check the specific number's capability. Otherwise use authorized international
caller IDs under the [Telnyx caller-ID policy](https://support.telnyx.com/en/articles/3546251-caller-id-number-policy),
including valid EEA P-Asserted-Identity requirements. Verify SIP connection
header/override behavior with Telnyx. Never spoof the mobile or business number.
The callback mobile is a destination and needs no purchase or port to Telnyx.

Confirm the exact Irish route and caller ID with Telnyx before activation.
ComReg's [caller ID blocking rules](https://www.comreg.ie/industry/electronic-communications/nuisance-communications/)
cover international traffic that presents spoofed Irish caller IDs.

### Rate cards

Configure conservative all-in rate cards that cover the exact destination
classes, including mobile termination, provider surcharges and inference.
Before a live mobile-destination test, verify the rate card, outbound routing,
caller ID, recipient consent and disclosure requirements for that country.
Current country-level rates cannot prove an actual Telnyx invoice ceiling.
Missing connection/end observations leave measured cost null; worker loss never
becomes zero usage. Connect jobs cannot use the legacy single-leg settlement
helper.

Ireland uses an independent `IE` business rate card and the existing `ES`
callback rate card. Leave the Irish card inactive until the EU trunk's outbound
profile, caller ID, consent and disclosure requirements, and costs are verified.
Set the approved USD connection fee and started-minute fee in micros. Cover
both geographic and mobile termination with the country rate.

### Scheduler and logs

PostgreSQL locks and unique indexes serialize drain ticks and worker claims.
Dispatch timeouts are not retried; a 90-second stale lease stops the attempt.
Workers heartbeat every 10 seconds and fail closed when the platform cannot
confirm permission. The connect drain reports `paidCallingEnabled`, which is
`true` only when saved-card paid calling is enabled. Enabled operator jobs can
dispatch either way.

Platform dispatch and cleanup failures log the stage, call ID, attempt ID when
available, and HTTP status or timeout classification. Worker callback failures
also include the command and transport retry number. Logs omit credentials,
request/response bodies, task contents, and raw exception messages. A dispatch
failure never causes an immediate redispatch; lease expiry and cleanup retain
ownership of an uncertain attempt.

Callbacks taking at least one second log `Slow connect operation` with the action,
call and attempt IDs, total time, funding authorization time, command time, HTTP
status and permission result when available. A separate transaction timing splits
connection acquisition plus the `BEGIN` round trip (`transactionStartMs`) from
transaction execution and commit (`transactionMs`). These timings help distinguish
connection contention from slow database work without logging callback contents.

### Call bounds and cleanup

The worker uses the pinned SDK's `waitUntilAnswered`, `ringingTimeout` and
`maxCallDuration` on each SIP leg. These are **LiveKit SIP service limits**, not
Telnyx carrier-enforced guarantees. The upstream SIP service starts its duration
budget during dialing, so ringing can reduce remaining conversation time.
Application phase timers and repeated room deletion provide additional cleanup.
The [LiveKit SIP implementation](https://github.com/livekit/sip/blob/main/pkg/sip/outbound.go)
provides the duration timeout independently of the voice worker.

LiveKit's explicit room-not-found response counts as a successful deletion;
other deletion failures remain visible and retryable. Attempts ending in
`dial_unknown`, `worker_lost`, `cancelled` or `configuration_error` keep repeated
cleanup through the later of their cleanup deadline or 15 minutes after ending,
even when rooms are absent. Room absence does not prove an in-flight dial failed
or resolve provider reconciliation.

The website permits a fresh manual submission after worker loss, cancellation,
or configuration failure only when the call has ended and none of its attempts
has a recorded dial leg. A recorded leg preserves the reconciliation block even
after room cleanup. Monitor scheduler failures and its `cleanup.failedRooms`
count; reconcile provider call records before deleting these jobs. No API
idempotency key is documented for this dial method; persisted intent prevents
redial rather than pretending participant identity is idempotency.

### Answer detection and handoff

LiveKit answer detection runs on the Connect me business leg. If it reports
voicemail or an uncertain answer, the worker stays silent and stops. A clear
menu may get a DTMF digit within the job's limit. After a digit, the worker
stays silent and keeps listening through detection timeouts until the total
business wait expires. Once it detects a human, it plays the full disclosure
in the selected language before asking the person to wait. Short greetings,
hold music and multilingual menus can still cause classification errors. Test
each supported language with controlled human, menu and voicemail scenarios.

The callback uses its own language. Its press-1 prompt follows the disclosure.
Only DTMF 1 from the callback SIP participant after the disclosure can accept.
The response timer starts when the prompt finishes. The handoff and SIP leg
limits still apply while the worker is speaking and waiting.
The callback has no answer detector, so its prompt can reach a mailbox.
The private-room join follows
[LiveKit's warm transfer workflow](https://docs.livekit.io/telephony/features/transfers/warm/)
and requires working `moveParticipant` support in the deployed LiveKit project.

Direct calls play the disclosure after SIP answer in the selected language and
start the conversation after playout. They have no answer detector. SIP answer
can include voicemail or an IVR greeting.

### Voice privacy

The worker sets `record: false` for all sessions. Direct sessions use room audio
without publishing LiveKit conversation events or live transcripts. Speech
recognition and model context still process conversation text in memory. The
worker sends lifecycle events without transcripts, and the platform drops
transcripts submitted by older workers. Existing saved transcripts stay
readable. The worker disables LiveKit SDK job logging because the SDK can log
speech even with recording off. Application logs report call IDs, stages and
failure reasons.

## Langfuse tracing

Use the EU Langfuse project at `https://cloud.langfuse.com` for both voice
worker regions. On the Hobby plan, the 30-day access window limits how far
back you can view and query traces. Langfuse stores traces until you delete
them. See [Langfuse access and retention](https://langfuse.com/faq/all/data-access-vs-data-retention).

Add these LiveKit Cloud agent secrets to the EU and US workers. Run the
command once per deployed agent ID with a secrets file outside the repository.

- `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` from the EU project
- `LANGFUSE_BASE_URL=https://cloud.langfuse.com`

```bash
lk agent update-secrets --id "$agent_id" --secrets-file "$langfuse_secrets_file"
```

Changing secrets rolls the worker. Langfuse export is disabled if any of the
three values is missing. Leave `LANGFUSE_LOG_LEVEL` unset. Debug logging writes
full span attributes to worker logs. Leave `LIVEKIT_TELEMETRY_ALLOW_PII` unset.
Check the LiveKit Cloud project's Observability settings. Project PII redaction
overrides the worker's policy, so it must be off for operator content to
reach Langfuse.
See [LiveKit agent secrets](https://docs.livekit.io/deploy/agents/secrets/) and
[LiveKit PII redaction](https://docs.livekit.io/testing/observability/pii-redaction/).

Find a call by its Langfuse session ID, which matches the call ID across
attempts. In the Users view, find calls by the owning AgentCaller client profile
UUID. Jobs queued without a profile UUID still export traces and have no user ID.
Traces include the selected business `language`, funding source, task type,
region, timing, model usage, tool names and error status, and AMD outcomes.
Operator-funded calls with project redaction off include the business phone
number as `destination` metadata. They can also include instructions,
transcripts, and tool inputs and outputs, including speech from the business
and the callback recipient. Stripe, x402, and jobs with missing or unknown
funding metadata export only the allowed diagnostic attributes. The worker
omits room names and never adds callback numbers as trace metadata.

Delete Langfuse traces separately from the AgentCaller call. Within the
30-day access window, use the call ID as `sessionId` to find and delete the
traces. To delete traces later, capture their trace IDs before the window
closes and use the trace deletion API.
See [Langfuse session trace deletion](https://langfuse.com/docs/administration/data-deletion#delete-session-traces).

## Operator question tests

Deploy the worker and apply the operator question call migration before enabling
the platform switches. Enable the separate question-call switch on the platform
with `OPERATOR_QUESTION_CALLS_ENABLED=true`. Set `OPERATOR_QUESTION_TEST_CASES`
to a JSON array of approved `{"destination":"+34911000000","question":"What are your hours?"}`
pairs. Use only owned, non-transferring Spanish lines and questions approved
for the test. Use an enabled operator API key, the operator funding header
and an `information` task with the one exact approved question. Set a call
duration of 60 to 120 seconds and a spend cap that covers that duration.

For recording, configure a private R2 bucket with bucket-scoped credentials,
no public access, and a seven-day expiry rule for `recordings/`. Set
`R2_JURISDICTION=eu` for an EU bucket. Use the stable deployment HTTPS origin
for `NEXT_PUBLIC_APP_URL`. LiveKit sends signed completion events to
`/api/internal/questions/egress` on that origin. The authenticated question
drain reconciles missing completion events and retries cleanup. Keep native
LiveKit session and Telnyx auto-recording off.

Set `OPERATOR_QUESTION_RECORDING_ENABLED=true` only after the test line and
recording notice are approved. After the notice, the recipient presses 1 to
consent or 2 to decline or withdraw. Calls with no response continue with no
recording. Test English and Spanish independently. Confirm the player captures
only speech after opt-in, can seek, and becomes unavailable on withdrawal,
deletion, expiry, or access from a different owner. Already issued R2 links
can work for up to five minutes or until the file is deleted.

AgentCaller closes the call room if it cannot verify that the recorder has
stopped. If this happens before the question plays, the answer can be
`unreachable` even though the recipient picked up. Search the platform logs
by call ID for `Question recording start unconfirmed` or
`Question recorder stop unconfirmed`.

Find the Langfuse session using the call ID. The `recording_page` field opens
AgentCaller. The call page shows audio after the upload and checks the signed-in
owner before issuing a playback URL. Question-call traces include diagnostic
metadata and omit instructions, speech and tool payloads.

## Operator-funded testing

The platform pays Telnyx, LiveKit and inference charges. Calls with
`not_required` skip customer x402 settlement. The steps below cover
`connect_me`, including its destination, window, duration, retry and spend
controls. See [Operator question tests](#operator-question-tests) for the
separate one-question pilot.

1. Apply every migration in timestamp order. Commit
   `20260918200000_operator_payment_state.sql` before applying the following
   funding migration; PostgreSQL must commit an enum value before using it.
2. Enable the existing client profile associated with your verified Supabase UID
   as an operator using the database owner's connection:

   ```sql
   UPDATE client_profiles
   SET is_operator = true
   WHERE supabase_user_id = '<your verified Supabase auth UUID>';
   ```

   Check that exactly your intended profile was updated. `is_operator` is
   server-managed; browser metadata and request headers cannot grant it.
   Use an AgentCaller API key belonging to that profile. API keys use the
   manual provisioning path: prefix `ac_`, and `api_keys.hash` is the SHA-256 hex
   digest of `API_KEY_PEPPER + ':' + rawKey`. Do not put raw keys in the database.

3. Set these **platform** environment variables:

   ```dotenv
   CONNECT_OPERATOR_CALLS_ENABLED=true
   CONNECT_OPERATOR_MAX_USD=5
   ```

   The default switch is `false`; the default per-job cap is USD 5. Omit
   `CDP_API_KEY`, `X402_PAY_TO` and `X402_USDC_ASSET` for an operator-only deployment.
   Keep the platform and worker configuration described above, plus active
   rate cards for the business country and Spanish callback.

   Migration `20261018160000_personal_test_rate_card.sql` supplies an ES internal
   test quote when no active ES rate exists: USD 0 per connection and USD 0.10 per
   started minute on each leg. It preserves existing active rates and does not
   reactivate a retired version. With the default phase durations, one attempt
   reserves USD 2.50; use `maxAttempts: 1` with the default USD 5 cap.
   This quote is for personal testing and does not establish actual provider
   costs. Replace it with verified all-in rates before accepting paid calls or
   relying on it to cover provider charges. Italian and Irish business
   destinations need their own active rate cards.

4. Deploy the platform and voice worker. After authorizing a controlled test,
   save a `connect_me` request from the public
   [dispatch guide](../apps/docs/content/docs/dispatch.mdx) as
   `connect-test.json`, replacing destinations, expiry and scheduled hours (or
   use `callingWindow: "now"`). Start with `maxAttempts: 1` and a cap no greater
   than the deployment's cap. Submit it from your own terminal:

   ```bash
   curl --fail-with-body "$PLATFORM_URL/api/v1/calls" \
     -H "Authorization: Bearer $AGENTCALLER_API_KEY" \
     -H 'Idempotency-Key: owned-number-test-001' \
     -H 'X-AgentCaller-Funding: operator' \
     -H 'Content-Type: application/json' \
     --data-binary @connect-test.json
   ```

   A `202` response durably queues the job. Reuse the same idempotency key only
   for retries of that submission. No `PAYMENT-SIGNATURE` is needed.

5. The scheduled drain triggers dialing when the calling window permits it,
   including Call now before expiry. To run one scheduler tick manually
   **after authorizing the test**:

   ```bash
   curl --fail-with-body -X POST "$PLATFORM_URL/api/internal/connect/drain" \
     -H "Authorization: Bearer $CRON_SECRET"
   ```

   Keep the scheduler running for retries and crash cleanup. Poll
   `GET /api/v1/calls/{id}` and cancel with `POST /api/v1/calls/{id}/cancel`, using
   the same API key. `fundingSource`, `operatorAuthorizedBy` and the creation
   timestamp identify the recorded authorization; there is no x402 settlement row.

Worker permissions re-check the operator role, enabled profile, and cap.
Revoking the role or disabling the mode stops new dispatch and causes an active
worker to stop on its next heartbeat. Cancellation is the immediate per-job stop
action. Paid users cannot opt into this mode by sending the funding header.
Complete the controlled scenarios below before a post-office call.

## Simulated AI introductions

Use the [LiveKit CLI](https://docs.livekit.io/testing/simulations/) v2.19.0 or
later and an authorized LiveKit Cloud project. Start in the repository root.

```sh
pnpm --filter @agentcaller/voice-agent build:disclosure-simulation
cd apps/voice-agent
lk agent simulate audio --project TEST_PROJECT --concurrency 1 \
  --scenarios simulations/disclosure.yaml dist/simulate-disclosure.js
```

The simulation runs the worker's introduction and voice models against a
synthetic restaurant in English, Spanish, and Italian. It checks that playout
finishes and that the restaurant's speech recognition hears the introduction
first. A fixed follow-up question lets LiveKit grade a short conversation in
each language. The simulation worker only accepts audio simulations and has no
SIP or AgentCaller API access. Runs use metered cloud audio and generate
synthetic transcripts.

Use [controlled live validation](#controlled-live-validation) for carrier
routing, keypad acceptance, and call cleanup.

## Controlled live validation

For operator-funded testing, x402 is not required. Verify rate coverage,
scheduler, worker image, account verification, outbound permissions, caller IDs
and provider duration behavior before calling. Recording must also be disabled
in the Telnyx outbound profile; application `record: false` cannot override
provider recording.

The operator must obtain explicit authorization and exact owned test destinations,
Spanish callback mobile, caller IDs, business/callback languages, test window,
expiry and spend cap. First run a single attempt between owned numbers. Verify
that the business cannot hear callback prompts or DTMF, voicemail cannot accept,
press 2 stops, press 1 joins, the AI stays silent, and either hangup clears both
legs. Verify the first sentence finishes in each person's language even when
they speak over it. For Irish acceptance, schedule one attempt to an authorized
Irish number in `Europe/Dublin`. Select English for the business and the agreed
callback language for the Spanish mobile. Confirm the local dial time, English
speech, the callback language, press-1 handoff, and hangup of both legs.

Then test busy/no-answer, voicemail, menus in each supported language, uncertainty,
cancellation during each phase, worker termination, dial API timeout, and
provider-enforced duration limits. Compare both leg timings/costs with provider
records. Only after these pass should the owner authorize a post-office call.

## MCP and OAuth

Apply the Supabase migrations in timestamp order. Set `NEXT_PUBLIC_APP_URL` to
the exact application origin and configure the Supabase environment. The
canonical MCP resource is that origin plus `/mcp`.

Configure Supabase's OAuth server with authorization path `/oauth/consent`.
Use authorization code with PKCE and the target host's supported client
registration. The issuer owns registered redirects, code exchange and refresh
tokens. See
[Supabase OAuth setup](https://supabase.com/docs/guides/auth/oauth-server/getting-started).

The platform requires asymmetrically signed ES256/RS256 access tokens with the
configured Supabase issuer, a verified human subject, OAuth `client_id`, expiry,
issue time and the exact MCP resource audience. Generic browser tokens and
tokens with only `aud: authenticated` are rejected. Prove the deployed issuer
can honor resource binding before claiming host compatibility. No host has a
completed end-to-end acceptance test.

`MCP_ENABLED` defaults to `false`. Setting it to `true` enables discovery,
consent and the transport. It does not enable billing or dialing. HTTP is
allowed only on loopback for development. Browser requests must use the
configured application origin or an exact origin in `MCP_ALLOWED_ORIGINS`;
server clients may omit Origin.

Offline tests cover signed-token validation, ownership, constrained login
return, consent denial/replay, discovery and both transport eras. Native URL
elicitation is not implemented. `pnpm test:billing-db` uses a fresh local
PostgreSQL container to test concurrent first login and consent, foreign-owner
constraints, RLS and revocation. These tests do not prove Supabase project
configuration or compatibility with a particular MCP host.

## Stripe billing

Apply migrations in timestamp order, including the separate payment enum
migration. Set independent server-only `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET` and `BILLING_SETUP_TOKEN_SECRET`. Set
`STRIPE_PRICING_VERSION` to a reviewed tariff version and explicitly approve
matching active USD `rate_cards`; legacy rows are not automatically approved.
Keep `STRIPE_BILLING_ENABLED=false` until the release gates pass.

Signed raw webhooks enter `/api/stripe/webhook`; storage retains routing IDs and
safe processing codes, not payment payloads. The billing drain processes events,
usage, periods and invoices. Leases and stable keys recover API delivery
failures; they do not retry payments. Webhook ingestion and accounting remain
available when admission is disabled.

Setup completion verifies the retrieved Checkout Session, a succeeded
off-session SetupIntent, the attached card, customer, environment and consent
generations. Each closed positive month creates one held Stripe draft with one
explicitly attached usage item; unrelated pending items are excluded. The server
verifies ownership, lines, currency and total before finalizing. Provider
overruns block service for review, and unknown timing keeps a hold.

`STRIPE_PORTAL_CONFIGURATION_ID` is optional. AgentCaller refuses to open a
portal configuration that is inactive, belongs to the other Stripe mode, or
enables payment method updates. Invoices charge the card saved through consented
setup, so card replacement stays in that flow.

## Waitlist

The landing-page form writes each email to the `waitlist` table and sends a
confirmation link through Resend. A signup counts once `confirmed_at` is set.
Row-level security has no policies, so only the platform's `DATABASE_URL`
connection and the Supabase dashboard can read the table.

Set `RESEND_API_KEY` and `WAITLIST_EMAIL_FROM` for Production and Preview. The
sender must use a domain verified in Resend. Without both variables the form
shows an error and stores nothing. Preview deployments use the production
database, so a preview signup stores a real row and sends a real email. Only
people with a Vercel login can open a preview.

Each address gets at most one email a day, and confirmed addresses get none.
Links expire after 7 days and work once. Only a SHA-256 hash of each token is
stored. Request logs record the confirm URL with its token; the token can only
confirm that one address.

Vercel BotID checks each signup after validation and before anything is stored
or sent. It runs in Basic mode, which is free. Deep Analysis is stronger: enable
**Vercel BotID Deep Analysis** under the project's Firewall rules; on Pro it
costs $1 per 1,000 checks. BotID needs JavaScript in the browser, so form
posts without it are treated as bots. In local development it reports every
request as human.

To test locally, use a Resend test key and sign up with
`delivered@resend.dev`. Preview the template with
`pnpm --filter @agentcaller/platform email:dev`.

Export confirmed signups from the SQL editor:

```sql
select email, confirmed_at from waitlist
where confirmed_at is not null order by confirmed_at;
```

To delete one person's signup on request:

```sql
delete from waitlist where email = lower(btrim('person@example.com'));
```

Retention and a privacy notice are open items in
[release readiness](release-readiness.md#6-complete-personal-data-retention-and-deletion).

## Discovery

Add or remove entries in `apps/platform/src/app/sitemap.ts` when indexable public
platform pages change. Keep portal pages, login, password recovery, and tenant
data out of the sitemap. The docs host builds its own sitemap from every page in
`apps/docs/content/docs`, and its robots.txt points to it.

Keep `/openapi.json` aligned with the public route handlers and shared contracts.

Discovery describes production only. The catalog, `auth.md`, robots and sitemap
use absolute `https://agentcaller.io` URLs. Previews require Vercel login and
are not meant for agent discovery.

Check the deployed responses for HTTP 200 and their media types: `text/plain`
for robots, XML for the sitemap, `application/linkset+json` for the catalog,
JSON for OpenAPI, and `text/markdown` for authentication instructions. Then run
the public scanner:

```bash
curl --fail-with-body https://isitagentready.com/api/scan \
  -H 'Content-Type: application/json' \
  --data '{"url":"https://agentcaller.io"}'
```

Expect `pass` for `checks.discoverability.robotsTxt`,
`checks.discoverability.sitemap`, `checks.discoverability.linkHeaders`, and
`checks.discovery.apiCatalog`. Record the Auth.md result for the deployed
version. The discovery-only deployment, which offered only manual API-key
provisioning, reported `registrationMissing`. AgentCaller does not offer
autonomous agent registration, and the combined MCP and billing deployment has
not been scanned. See the
[Auth.md implementation guide](https://workos.com/auth-md/docs/apps). A passing
discovery check does not establish readiness to place or bill calls.
