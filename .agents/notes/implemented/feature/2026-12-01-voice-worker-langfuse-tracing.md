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
Only operator funding permits content, subject to LiveKit Cloud's project
redaction setting. The Langfuse processor filters its own copy of each span.
Redacted copies keep an explicit set of diagnostic attributes and numeric
usage metrics. LiveKit Cloud keeps the session identifiers it adds.

## Alternatives considered

- An environment-wide PII switch would apply the same content policy to
  client and operator calls on a shared worker.
- A new logging path would duplicate the spans LiveKit already emits for
  voice turns, model usage, tools, and answering-machine detection.
- LiveKit's redaction filter alone leaves attributes without a PII marker,
  including the model's free-text reason for answering-machine detection.

## Consequences

The worker accepts older dispatches and unrecognized funding values with
redacted tracing. The connect worker flushes after closing both sessions.
The task worker flushes after reporting the terminal outcome. A process
crash can lose unflushed spans.

The EU Langfuse project uses Hobby, which keeps traces until manual deletion.
The 30-day access window limits session lookups. Langfuse trace deletion
is separate from AgentCaller call deletion.
See the [operator runbook](../../../../docs/operations.md#langfuse-tracing)
and [release checklist](../../../../docs/release-readiness.md#6-complete-personal-data-retention-and-deletion).
