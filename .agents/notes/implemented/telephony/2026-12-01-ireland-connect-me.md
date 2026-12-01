# Agent Note: Irish business calls

Status: implemented — the contract, portal, worker and rate-card schema support Ireland. Live activation requires carrier verification and approved rates.

## Problem

Connect me needs to reach Irish businesses for callers with Spanish callback
mobiles. Irish service and mailbox numbers share the business country code.

## Decision

The shared contract checks Irish geographic area codes and subscriber lengths
and accepts seven-digit mobile subscribers in the ordinary mobile ranges.
The [ComReg numbering conditions](https://www.comreg.ie/media/2024/04/ComReg-15136R4.pdf#page=63)
define the ranges. The shared validator still applies the existing
[Spanish and Italian destination rules](2026-09-28-mobile-business-destinations.md).

The New call form suggests English for Ireland until the caller chooses a
business language. The callback remains a Spanish mobile with its own language.
The worker requires a caller ID configured for Irish business calls. Admission
requires an active Irish business rate and a separate Spanish callback rate.

## Alternatives considered

Leaving the business language independent of the country avoids a default but
adds a selection to each new Irish call. The English suggestion keeps the
choice editable and preserves an existing selection.

## Consequences

The migration allows Irish rates without activating one. One Irish business
tariff must cover both approved number classes. The
[controlled live test](../../../../docs/operations.md#controlled-live-validation)
checks Dublin scheduling, both languages, press-1 handoff, and teardown.
