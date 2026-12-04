# Agent Note: Operator recording links

Status: implemented — operator question traces point to AgentCaller playback

## Problem

Operators need to listen to consented question calls from a Langfuse trace.
The player needs to honor the call owner's access, withdrawal and expiry.

## Decision

LiveKit Egress writes audio to private R2 after the platform saves recipient
consent. Langfuse stores the signed-in call page URL. The page enables playback
once Egress confirms upload and the worker approves the recording at call end.

## Alternatives considered

- Upload a Langfuse media attachment. It would create another copy with its own
  expiry and withdrawal behavior.
- Put a signed R2 URL in the trace. Anyone with the URL could use it until
  expiry, and later trace visits would reach an expired link.
- Use Langfuse External Media Storage. Inline playback from private R2 requires
  a plan the project does not have.

## Consequences

The trace URL works across visits, including after audio expires. AgentCaller
issues a fresh playback URL only for the signed-in owner. Operators lose playback
after a worker failure if the platform never receives approval to publish.
See [operator question tests](../../../../docs/operations.md#operator-question-tests).
