# Agent Note: Outbound question formats

Status: implemented — Shared schemas define question calls before either app uses them.

## Problem

The app and phone agent need to agree on the question, permission to dial,
answer, and recording details. The legacy voice worker can ignore a new job
label and dial if the message includes the old call input and region.

## Decision

A question call uses the existing information task with exactly one question.
Existing clients can still submit up to five. An `outbound_question` job carries
the call ID and a one-time dial permit ID. The app checks that the permit
belongs to the call. The worker requests permission with its own ID and starts
dialing before the grant expires. The approved input arrives with the grant.
The answer and recording details have their own schemas.

## Alternatives considered

- Send the full input with a new job label. The old worker can ignore the label.
- Limit all information tasks to one question. That breaks existing requests.
- Use the legacy outcome and event format. The app copies those outcomes into
  event history and webhook deliveries, which would expose answer text there.

## Consequences

The job fails the legacy parser before it can dial, and a generic success
response fails the permission schema. The recording view excludes storage keys
and link credentials. The schemas alone leave the call and recording behavior
as it is. The app and phone agent still need to enforce permission and consent.
