# AGENTS.md

## Mission

AgentCaller should let an AI agent place a bounded call to a phone-only business,
complete an allowed task, and return a trustworthy result. Optimize for the
smallest system that makes this behavior unsurprising.

This repository is a pre-production prototype. Do not describe unfinished paths
as production-ready or preserve accidental complexity merely because it exists.

## Start here

Before making a material change, read:

1. `README.md` for current status, architecture, and release blockers.
2. `.agents/notes/2026-08-18-architecture-review.md` for review evidence and
   decisions.
3. `docs/specs/2026-07-10-agentcaller-mvp-design.md` for the original product
   intent. Treat it as historical design, not proof of implementation.

For outstanding work and release status, consult the relevant sections of
[Release readiness](docs/release-readiness.md). It is the canonical checklist;
decision records provide the supporting rationale and verification evidence.

## Source of truth

The active product is the pnpm/Turborepo workspace:

- `apps/platform` owns the API, portal, authentication, durable call state,
  payment state, and webhook delivery.
- `apps/voice-agent` owns the realtime voice session and should own the complete
  SIP lifecycle.
- `apps/docs` documents the public API for agents and humans who call it.
- `docs/operations.md` is the operator runbook: configuration, provider setup,
  scheduled drains, testing and discovery checks.
- `packages/contracts` owns schemas shared across process boundaries.
- `packages/database` owns the active Drizzle model.
- `supabase/migrations` is the append-only database history.

## Architectural direction

Keep one owner for each hard problem:

- The platform authorizes, records, settles, and notifies.
- The voice worker dials, detects answer, converses, measures, and hangs up.
- Contracts define requests, lifecycle events, and terminal results.
- PostgreSQL enforces durable uniqueness and state.

Prefer explicit state transitions and small functions over extra services,
queues, or abstraction layers. Add machinery only when a measured failure mode
requires it.

## Non-negotiable invariants

### Calls and billing

- Never dial before a verified authorization and its call record are committed.
- One client and idempotency key maps to one call.
- One call has at most one settlement.
- Terminal call states never reopen.
- Keep call state separate from payment state.
- Measure chargeable duration from telephony connection signals, not worker or
  request wall-clock time.
- Bound every PSTN leg with a provider-enforced maximum duration and a reliable
  hangup path.
- Treat provider callbacks and retries as replayable. State transitions must be
  idempotent under races.

### Tasks and agent behavior

- Validate task type, fields, destination, and policy before dispatch.
- Treat client task text as untrusted data. Prompt fencing helps model behavior;
  it is not an authorization or policy boundary.
- Return a schema-validated result for the requested task. A transcript or verbal
  recap is not a structured result.
- Reject purchases, payment-card handling, regulated services, emergencies, and
  automatic redialing except for the bounded `connect_me` task described in
  README.md. Other tasks must never redial automatically.
- Test English and Spanish behavior independently.

### Tenancy, privacy, and outbound requests

- Derive tenant identity from verified credentials or the Supabase auth UID,
  never client-submitted identifiers or mutable profile metadata.
- Scope every client-facing query by tenant.
- Never log secrets, payment payloads, full task data, transcripts, or recording
  URLs.
- The voice worker may export instructions, transcripts, and tool inputs and
  outputs to the EU Langfuse project for operator-funded calls only. All other
  Langfuse traces omit call content.
- Do not record before consent is captured in application state. If recording is
  absent, remove recording claims from product documentation.
- Make retention and deletion deterministic, observable, and retryable across
  PostgreSQL, R2, LiveKit, Langfuse, and telephony providers.
- Preserve per-client webhook secrets, raw-body signatures, replay protection,
  HTTPS-only delivery, redirect blocking, and private-network rejection.
- Revisit destination, consent, disclosure, recording, and caller-ID rules before
  enabling a country or use case. A dialing prefix alone is not a compliance
  check.

### Data and contracts

- Change shared wire formats in `packages/contracts` before changing producers
  and consumers independently.
- Add migrations; never rewrite an applied migration.
- Keep `packages/database/src/schema.ts` aligned with Supabase migrations.
- Preserve database constraints for idempotency, tenant ownership, and unique
  settlement.

## Working method

- Confirm the real constraint before proposing architecture.
- Make the smallest coherent change that completes the requested behavior.
- Avoid unrelated refactors and speculative extensibility.
- Preserve user changes in a dirty worktree.
- Add or update tests for state transitions, retries, provider failures, and
  security boundaries affected by a change.
- Update the README and `apps/docs` when implementation changes make them false.
  Keep environment variables, internal routes, migrations, provider setup and
  implementation mechanics out of `apps/docs`; put them in `docs/operations.md`.
- Record significant review findings and durable decisions in a dated file under
  `.agents/notes`. Separate evidence, decisions, and open questions. Do not add
  notes for routine edits.
- Save plans and specifications under `plans` with a `YYYY-MM-DD-` filename.
  Do not create `brainstorm/spec` directories.

## Debug calls with Langfuse

Use the official `@langfuse/cli` for the AgentCaller EU project. On the
configured machine, pass `~/.config/langfuse/agentcaller.env` to `--env`.
If the file is missing, create a project Viewer key pair and keep it in a
private env file outside the repository with mode `0600`.

An AgentCaller call ID is the Langfuse session ID. Set `call_id` to the call
you are debugging and run the observation query.

```bash
langfuse --env "$HOME/.config/langfuse/agentcaller.env" \
  api observations list --session-id "$call_id" \
  --fields core,basic,metadata --all --json
```

If you have a Langfuse trace ID, use `--trace-id` in place of `--session-id`.
Add `io` to `--fields` when the investigation needs captured inputs and outputs.
See the [Langfuse CLI docs](https://langfuse.com/docs/api-and-data-platform/features/cli.md)
and the [tracing runbook](docs/operations.md#langfuse-tracing).

## Setup and validation

Use the repository-pinned package manager:

```bash
corepack enable
pnpm install --frozen-lockfile
```

Run the full checks when the change warrants them:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm format:check
pnpm build
```

Use package-scoped checks while iterating:

```bash
pnpm --filter @agentcaller/platform typecheck
pnpm --filter @agentcaller/platform test
pnpm --filter @agentcaller/voice-agent typecheck
pnpm --filter @agentcaller/voice-agent test
pnpm --filter @agentcaller/contracts test
```

After modifying any `.tsx` file in `apps/platform` or `apps/docs`, run that
package's lint script and fix every finding before finishing:

```bash
pnpm --filter @agentcaller/platform lint
pnpm --filter @agentcaller/docs lint
```

The lint script runs Oxlint with the
[`@shadcn/lint`](https://github.com/shadcn-ui/lint) design-system plugin,
configured in each app's `.oxlintrc.json`. Its errors name the theme token or
component variant to use instead. Follow that guidance rather than disabling
the rule.

The repository has known pre-existing voice-agent build failures. Report them
accurately. Do not hide them, broaden a scoped task to fix them, or attribute
them to an unrelated change.

Never commit `.env`, `.env.local`, provider credentials, wallet material, API
keys, transcripts, recordings, or populated payload fixtures.

## Commits

Use short commitlint-style messages in the imperative mood:

- Capitalize the subject.
- Keep the subject near 50 characters.
- Do not end it with punctuation.
- Add a body only when it explains useful context.
- Separate the body with a blank line and wrap it at 72 characters.
- Do not include raw diff output.
