# Agent Note: Voice worker Langfuse tracing

Status: implemented — the worker exports traces when Langfuse is configured

## Problem

Voice timing, model usage, and tool behavior are difficult to inspect across
the sessions and attempts that belong to one call. Client call content must
stay out of Langfuse, while operator calls need conversation context for
debugging.

## Decision

The platform dispatches the stored funding source. The worker installs a
job-scoped tracer provider and uses the call ID as the Langfuse session ID.
LiveKit's redaction processor runs before export. Only operator funding
permits content, subject to LiveKit Cloud's project redaction setting.

## Alternatives considered

- An environment-wide PII switch would apply the same content policy to
  client and operator calls on a shared worker.
- A new logging path would duplicate the spans LiveKit already emits for
  voice turns, model usage, tools, and answering-machine detection.

## Consequences

The worker accepts older dispatches and unrecognized funding values with
redacted tracing. Shutdown flushes the batch. A process crash can lose
unflushed spans. Langfuse retention and session deletion are managed
separately from AgentCaller call deletion. See the
[operator runbook](../../../../docs/operations.md#langfuse-tracing).
