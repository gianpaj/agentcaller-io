# Agent Note: Voice worker Langfuse tracing

Status: implemented — the worker exports traces when Langfuse is configured

## Problem

Inspecting voice timing, model usage, and tools requires grouping sessions and
attempts by call. Operator debugging needs conversation context. Client-funded
call content stays out of Langfuse.

## Decision

The platform dispatches the stored funding source and client profile UUID.
The worker uses the call ID as the Langfuse session ID and the profile UUID,
when present, as the user ID. Its Langfuse copy of each span includes the
selected business language. Only operator funding permits call content and the
business destination number, subject to LiveKit Cloud's project redaction.
Redacted spans keep allowed diagnostics and numeric usage metrics.

## Alternatives considered

- An environment-wide PII switch would apply the same content policy to
  client and operator calls on a shared worker.
- A new logging path would duplicate the spans LiveKit already emits for
  voice turns, model usage, tools, and answering-machine detection.
- LiveKit's redaction filter alone leaves attributes without a PII marker,
  including the model's free-text reason for answering-machine detection.

## Consequences

Missing or unrecognized funding values get redacted traces. The connect worker
flushes after closing both sessions. The task worker flushes after reporting
the terminal outcome. A process crash can lose unflushed spans.

The EU Langfuse Hobby project keeps traces until manual deletion. The 30-day
access window limits session lookups. Langfuse trace deletion is separate from
AgentCaller call deletion.
See the [operator runbook](../../../../docs/operations.md#langfuse-tracing)
and [release checklist](../../../../docs/release-readiness.md#6-complete-personal-data-retention-and-deletion).
