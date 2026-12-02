# Agent Note: Spanish voice inference

Status: implemented — The voice worker uses a supported conversation model and an explicit Spanish synthesis locale.

## Problem

LiveKit Inference lists the worker's Grok 4.1 Fast model as retired. The
worker also passes `es` to synthesis, while xAI lists regional Spanish
codes for that model. A connected SIP leg alone cannot prove the assistant
spoke Spanish or secured agreement to wait.

## Decision

Both worker entry points use Grok Voice Transcribe 2.0 through
[LiveKit Inference's `xai/stt-2` model](https://docs.livekit.io/agents/models/stt/spacexai/)
and Grok 4.3 with reasoning effort `none` for conversation.
The worker maps public language `es` to `es-ES` for synthesis on all
destinations and passes `es` to recognition. The synthesis locale map
covers every contract language. The business and callback languages are
selected independently.

## Alternatives considered

- Keep the retired model slug and rely on xAI's redirect. The worker uses
  [LiveKit Inference](https://docs.livekit.io/agents/models/llm/spacexai/),
  which lists that slug as retired even though the direct xAI API redirects it.
- Use automatic language detection for synthesis. An explicit locale preserves
  the requested pronunciation for short Spanish prompts.
- Choose a Spanish locale from the destination country. A phone number's
  country says little about the speaker's preferred accent, especially for
  US calls. The request lets callers choose a language.
- Connect directly to Grok's transcription WebSocket. LiveKit Inference
  provides the model through the worker's existing client and credentials.

## Evidence

- The voice worker builds. Offline tests cover Spanish on both Connect me
  legs and English and Spanish on the single-leg US call path. The 98
  contract tests and six local scheduler tests pass.
- The Connect me integration suite passes on disposable PostgreSQL 14.
  Two billing integration failures also reproduce on base revision `e68f914`.

- On November 29, the configured LiveKit Inference project returned the
  expected classification tool call for a synthetic Spanish reply. It
  generated audio with `es-ES`, and `xai/stt-1` matched the synthetic
  Spanish phrase streamed back as PCM. The probe exercised inference only.
- On December 1, the pinned Node SDK streamed synthetic Irish English,
  Spanish, and Italian speech to `xai/stt-2` in the same project. All
  three produced the expected transcript and an end-of-speech event.
- The production audit found 20 consecutive successful minute-by-minute
  connect drains, an enabled operator, an active Spanish test rate, and an
  authenticated LiveKit trunk targeting `sip.telnyx.eu`. The October 23
  business leg connected and ended before callback dialing. An October 18
  attempt recorded `routing_denied`.

## Consequences

Adding a contract language requires a synthesis locale at build time. Callers
that need a different Spanish accent would need a locale choice in the contract.

## Open questions for the scheduled test

- Confirm the deployed worker revision, effective operator flag and spend cap.
  The portal uses the operator's sign-in. API submission needs a provisioned
  operator key. The production audit found zero active operator keys.
- Verify Telnyx's outbound profile for both Spanish destinations, authorized
  caller IDs, recording settings, and rate coverage. The available CLI returned
  HTTP 401 on profile inspection.
- Obtain authorization for two controlled destinations, a Madrid-local window,
  an expiry and a spend cap. Use one attempt. Confirm the business hears the
  disclosure, waits, and cannot hear the callback prompt. Press 1 on the mobile
  and confirm both legs join and clean up on hangup. Compare the ledger with
  provider records. See the
  [controlled live validation procedure](../../../../docs/operations.md#controlled-live-validation).
- Decide whether the operator's narrow calling window is sufficient. The
  scheduler checks the window each minute and worker startup can add delay.
- Measure the time from SIP answer to the first audible disclosure. If a
  LiveKit trace is available, check the time to the first model response too.
