# Agent Note: Spoken AI disclosure and transcript collection

Status: implemented — the worker plays a fixed introduction and stops saving direct-call speech

## Problem

A model-written greeting can start the task before telling the recipient that
an AI is speaking. The direct-call worker saves session history and inherits
LiveKit's recording setting without a way to capture the recipient's consent.

## Decision

The worker plays one fixed AI disclosure in the selected language. It waits
for uninterruptible audio playout before enabling conversation or callback
acceptance. Connect me runs answer detection before speaking to the business
and checks again after each allowed menu digit. The callback keeps its
separate language and private DTMF acceptance.

The worker disables LiveKit session recording and SDK job logs. Direct calls
bind room audio without the session data stream. They send lifecycle events
without transcripts. The platform ignores transcript fields from older workers
and preserves saved transcripts for authorized readers.

The LiveKit audio simulation runs the same introduction and inference
configuration in a separate worker with no dialing or platform access. The
agent's chat history omits the fixed speech. The test checks the simulated
recipient's transcription of the audio and requires completed playout.

## Alternatives considered

- Ask the model to disclose itself. A prompt cannot guarantee the first
  sentence or prevent it from being interrupted.
- Play the disclosure as soon as the business leg connects. SIP answer can
  reach an IVR or voicemail. Existing Connect me detection gives the worker a
  chance to stay silent and navigate menus before it speaks.
- Keep LiveKit at its project recording default. A project setting cannot
  establish consent for an individual call.
- Run simulations through the outbound worker. A LiveKit simulated callee
  joins the room directly. A separate entry point keeps the simulation from
  reaching the code that places a call or reports to the platform.

## Consequences

Connect me uses LiveKit's standard session setup so answer detection can wait
for the business participant's audio track. That setup keeps LiveKit session
data messages enabled, including live transcript events for the linked
participant. Connect me business disclosure depends on answer detection.

Direct calls and Connect me callbacks have no answer detector. Their first
sentence can play to voicemail. Speech recognition still processes audio and
uses text in memory during the call. Direct calls return the call status and
end reason. Clients receive no new transcript or task result. The worker keeps
application status and failure logs. Real PSTN behavior and carrier-side
recording settings require controlled verification.

[Operator runbook](../../../../docs/operations.md#answer-detection-and-handoff)
