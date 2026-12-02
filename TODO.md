# TODO

## Now

- [ ] Delete unused Vercel env vars on `agentcaller` (production). Nothing
      reads them; the worker keeps the LiveKit values in its LiveKit secrets:
      `WEBHOOK_SIGNING_SECRET`, `LIVEKIT_CALLER_ID_EU`, `LIVEKIT_CALLER_ID_US`,
      `LIVEKIT_SIP_TRUNK_EU`, `LIVEKIT_SIP_TRUNK_US`.
      `vercel env rm <NAME> production --project agentcaller`
- [ ] Review and merge PR #25 (restore Spanish voice inference).
- [ ] Review and merge PR #17 (test Stripe calls without live providers).
      Run it before trying billing on Preview.

## Turn on billing

1. Get Stripe keys. Try the whole flow with **test** keys (`sk_test_…`) on
   **Preview** first. Preview also needs `API_KEY_PEPPER` and `CRON_SECRET`
   (it has only the Supabase, Postgres and waitlist email vars today).
   Enrollment with live keys is blocked unless `STRIPE_BILLING_ENABLED=true`.
2. Set these in Vercel:
   - `STRIPE_SECRET_KEY`
   - `STRIPE_WEBHOOK_SECRET`, from a Stripe webhook endpoint pointing at
     `/api/stripe/webhook`
   - `BILLING_SETUP_TOKEN_SECRET` (32+ characters, different from the other
     secrets)
   - `STRIPE_PRICING_VERSION`
   - optionally `STRIPE_PORTAL_CONFIGURATION_ID`
3. **Add approved rate cards in the database.** Card billing only uses
   `rate_cards` rows with `currency = 'USD'` and a matching
   `stripe_pricing_version`; none exist yet. The only ES row is the
   $0-connection-fee test card. Set a real connection fee, so unanswered calls
   cost something.
4. For agents, set `MCP_ENABLED=true` and, if browser clients connect,
   `MCP_ALLOWED_ORIGINS`. Configure the Supabase OAuth server as described in
   `docs/operations.md`.
5. Set `STRIPE_BILLING_ENABLED=true` last, after the checks in
   `docs/release-readiness.md`.

## Follow-ups

- [ ] OpenAPI response schemas: call object, call and payment states,
      `nextCursor`, error body (deferred from the PR #14 review).
- [ ] Make a missed callback free once the requesting human's number is
      verified.
- [ ] Old voice agent prompt (`apps/voice-agent/src/main.ts`) still asks for
      recording consent, but nothing records.
- [ ] Confirm that an x402 settlement of zero can be skipped (authorization
      left to lapse) with the facilitator. Drop this if x402 goes; paid
      `connect_me` then needs a Stripe path (`connect-policy.ts` blocks it on
      x402 variable capture).

## Payments

- Stripe with Stripe Intent (i have the previous plan to verify to codex for agentcaller)
- Stripe Link Agent Wallet for US customers
  - using Shared Payment Tokens (SPT) – i believe that's the simplest for the user / agent with an existing Link wallet and not very frequent us. Higher merchant fees but I can live with this for now.

how do I instruct Codex to do implement Link Agent Wallet (we'll hide/remove x402 to simplify our code base)

## Providers

### Twilio

Industry-leading cloud communications platform with global reach

### Vonage

High-quality voice with 16kHz audio and excellent international coverage

### Plivo

Cloud communications platform with programmable voice and global PSTN reach

### Telnyx

### Cloudonix

SIP-based telephony with flexible trunk configuration

### Vobiz

<https://www.vobiz.ai>

Cloud-based telephony with global reach and competitive pricing

### Asterisk ARI

Connect to your own Asterisk PBX via the Asterisk REST Interface

https://docs.dograh.com/integrations/telephony/overview

## see

<https://docs.dograh.com/sdks/outbound-calls>

---

<https://grok.com/share/bGVnYWN5LWNvcHk_7973c435-695c-4098-b388-54c73eb5739f>

**Yes — here’s a clear comparison of Twilio vs. the best alternatives for outbound voice calls to Spain (+34 numbers), focused on your agentic voice setup (restaurant bookings, etc.).** All of these work well with the open-source projects we discussed (Vocode, LiveKit Agents, Pipecat, Dograh, Intervo) via native API support or SIP trunks.

Pricing is **outbound termination rates only** (what you pay per minute of call duration to a Spanish number). Since you’re in Italy (EEA/EU), **origin-based pricing** applies — this is the key factor that makes calls from an EEA-hosted number or trunk much cheaper.

### Pricing comparison (as of May 2026, USD per minute)

| Provider    | To Spain Landline/Fixed (from EEA)      | To Spain Mobile (from EEA) | Billing Increment        | Notes / Volume Discounts                              | Phone Number Cost (example)              | Best For Open-Source Integration                            |
| ----------- | --------------------------------------- | -------------------------- | ------------------------ | ----------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------- |
| **Twilio**  | **$0.0178**                             | **$0.0486**                | Per second (most routes) | Automatic volume discounts at high usage              | ~$1.15/mo per local/international number | Native support in almost every framework (easiest)          |
| **Plivo**   | **$0.0071**                             | **$0.0314**                | Per second               | Volume discounts available                            | ~$1–2/mo (Spain or EU numbers)           | Excellent — full Voice API + SIP trunking                   |
| **Telnyx**  | Starting ~$0.005–$0.007 (international) | Same range                 | Per second               | Strong automatic volume discounts; global price sheet | Spain local from $1/mo                   | Great (SIP + Voice API) — very popular with LiveKit/Pipecat |
| **Vonage**  | ~$0.008–$0.015 (international PSTN)     | Similar                    | Per second               | Custom/volume deals common                            | Competitive EU numbers                   | Good native support in most frameworks                      |
| **Infobip** | Custom (portal calculator)              | Custom                     | Per second               | Enterprise volume pricing                             | Custom                                   | Solid for Europe, SIP-friendly                              |
