# Outbound questions and call recordings

## What the user can do

Enter a business phone number, choose a language, and type one question. For
example, "Is the restaurant pet friendly?" or "Is the hotel wheelchair
accessible?" The AI calls the business, introduces itself as an AI assistant,
asks the question, and follows up once if it needs to clarify the answer.

The call page shows what the business said or why the AI couldn't get an
answer. If the person agreed to recording and transcription, the same page
shows an audio player and a transcript with speaker names and timestamps.

Start with one approved operator calling a small list of authorized Spanish
test numbers. Use lines that reach a person directly and don't transfer the
call. Test Spanish and English separately. Each call gets one attempt and has
a time and spending limit. The AI introduction also applies to Connect me,
including its Italian calls. Expanding direct question calls to Italy or
Ireland requires separate carrier and calling-policy checks. Paid calling and
recording after a handoff between two people need separate rollout decisions.

## What we can reuse

AgentCaller already has an `information` task for questions and a phone agent
that can call a business directly. The new form sends a one-item `questions`
list using that task. The phone agent uses the text to ask the question. The
app sets the rules for what the agent can do and which numbers it can call.

The existing Call details page can show the answer, audio, and transcript.
The server already checks which account owns a call and can create temporary
R2 links. Connect me's purpose field is for a call that connects two people.
Using it here would add a callback to a call the AI can finish on its own.
[Question format](../packages/contracts/src/index.ts) ·
[Phone agent](../apps/voice-agent/src/main.ts) ·
[Call details page](../apps/platform/src/app/app/calls/[id]/page.tsx) ·
[R2 link code](../apps/platform/src/lib/r2.ts)

## Pull requests and order

| PR  | What it delivers                                                   | When it can start     | When it can merge     |
| --- | ------------------------------------------------------------------ | --------------------- | --------------------- |
| 1   | Agree on what the app sends to the phone agent and what comes back | Any time              | Any time              |
| 2   | Say "I'm an AI assistant" first                                    | Any time              | Any time              |
| 3   | Limit who can start a question call and make sure it dials once    | After PR 1            | After PR 1            |
| 4   | Ask the question, save the answer, and hang up                     | After PRs 2 and 3     | After PRs 2 and 3     |
| 5   | Save recordings privately in R2 and remove them on time            | After PR 1            | After PRs 1 and 3     |
| 6   | Ask for consent before recording or saving a transcript            | After PRs 4 and 5     | After PRs 4 and 5     |
| 7   | Add the question field, answer, and audio player to the portal     | After PR 1            | After PRs 3, 4, and 5 |
| 8   | Test the full flow and prepare the pilot                           | Plan tests after PR 1 | After PRs 6 and 7     |

PRs 1 and 2 can start at the same time. The opening sentence doesn't depend on
how the app sends questions or receives answers. After PR 1 merges, work on
call permissions, storage, and the portal can run in parallel using the same
test examples. The storage database changes go after the call permission
changes. The portal can merge with recording off while PR 6 is underway.
After PR 4, test a real call through the API while work on recording and
playback continues.

### PR 1. Agree on what the app and phone agent exchange

- Specify how the app sends one question in the existing `information` task and
  how it receives a short answer in the chosen language. Distinguish answered,
  unclear, declined, and unreachable. "No pets allowed" is an answer. Keep
  details that affect the answer, such as "pets are allowed on the terrace
  only." Keep the call's status separate from what the business said.
- Give question calls a new job type that older versions of the phone agent
  reject. Send identifiers for the call and its permission check. The phone
  agent fetches the approved question when it asks for permission to dial.
- Define how the phone agent reports consent and what the app reads to show a
  recording, its expiry, and transcript lines. Add test examples for an answer
  and for recordings that are processing, ready, unavailable, or expired.
  Check that existing requests still parse. PR 7 tests saved call playback and
  transcripts through the portal.

### PR 2. Say "I'm an AI assistant" first

Use a script for the first sentence in each language. Let it play before the
agent answers or asks anything. Handle interruptions and test what happens
when the first person answers after a phone menu. Leave voicemail empty. Test
Connect me in the chosen language for each person and check that press 1 still
connects them.

| Language | First sentence                                                             |
| -------- | -------------------------------------------------------------------------- |
| English  | Hi, I'm an AI assistant from AgentCaller.                                  |
| Spanish  | Hola, soy un asistente de inteligencia artificial de AgentCaller.          |
| Italian  | Buongiorno, sono un assistente di intelligenza artificiale di AgentCaller. |

Turn off LiveKit's built-in session recording for direct calls. Stop saving
new direct-call transcripts until PR 6 adds consent, and remove the current
request for permission to record in the meantime. Test that saved transcripts
still load and update the retention docs. Check that Telnyx auto-recording is
off before making a live test call. Keep speech and transcripts out of logs
and tracing. [LiveKit session recording](https://docs.livekit.io/reference/agents/session-recording-options/)

The EU AI Act calls for disclosure at the first interaction. Before the pilot,
check the calling rules for each destination and whether Article 50 requires
machine-readable marking of the synthetic voice. [EU AI Act, Article 50](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50?full=1)

### PR 3. Check permission and dial once

- Reuse the existing call API. Keep question calls off by default. Before handing
  a call to the phone agent, check that the operator is enabled, the number and
  rate are approved, and the time and spending limits are valid. Reject requests
  outside the approved kinds of business questions. Save the call and its one-time
  dial permit before telling the phone agent to start.
- Operator funding currently allows Connect me only. Update the operator funding
  check and add a migration to allow approved question calls under their own
  switch. Match the database change in the Drizzle schema.
- Give the assigned phone agent explicit permission to dial once. The server
  can return HTTP success for a call event it ignored, so require a response
  that explicitly grants permission. Repeat submissions, duplicate messages,
  and two agents starting at once must produce at most one dial. If the carrier
  response is unclear, check what happened or end the call. A finished call
  stays finished.
- Test cancellation before and during dialing, expired or revoked permission,
  provider timeouts, and job rejection on an older phone agent. Use the phone
  provider's connection and hangup signals to measure duration. Clean up when
  the phone agent fails to start or drops out.

### PR 4. Ask the question and save the answer

- Wait for a person within the call's time limit. Play the introduction, ask
  the saved question, and clarify once if needed. End the call on voicemail,
  an unresolved menu, refusal, cancellation, or timeout. Keep the conversation
  to the requested business information. Booking, purchasing, and sharing
  contact or payment details are outside the allowed actions.
- Give the phone agent a way to send the answer in the format from PR 1 and
  end the call. Check the answer against what the person said. If the response
  was ambiguous, interrupted, or missing, return "unclear." The server checks
  the format and saves the short answer on the call. If the line connects
  but reaches voicemail or a menu the agent can't resolve, the worker reports
  "unreachable." Busy and no answer appear in the call's status and reason.
  Call events and webhook notifications carry status only. When the person
  declines a transcript, keep their speech in memory for the call only.
- Test pet policy and wheelchair access, answers with conditions, and attempts
  in the question or on the call to make the AI do something outside the task.
  Check that the call ends and the short answer is available with recording off.

### PR 5. Save recordings privately and delete them on time

- Save the person's recording decision and when they made it. Reject legacy call
  events that try to set a recording key or a yes/no consent field on a question
  call. Track recording progress separately from the call. Let the server start
  and stop recording through LiveKit Egress, LiveKit's recording service. Write
  audio to private R2 storage with credentials limited to that bucket. Mark the
  recording ready after LiveKit confirms the upload for the expected call, room,
  and file.
- Check that the browser can play and seek the audio. Verify LiveKit can run
  enough recordings for the pilot and use the correct R2 address if the bucket
  is in the EU. Verify the signature on LiveKit's completion notices. Handle
  duplicate, late, and missing notices. If a start request times out, try again
  only after confirming that LiveKit did not start recording. Finish uploads
  and cleanup independently of call completion.
- Apply the same account and expiry checks to all ways a user can get call data.
  That includes the portal, the call and media APIs, and retries of a call
  submission. Return only the fields each response needs. Issue short-lived
  audio links that expire by the recording's deletion deadline. Stop issuing
  links on withdrawal or deletion. A link already issued works until it expires
  or the file is deleted. Approve that window before enabling recording. If
  access must end immediately, stream the audio through the signed-in app and
  check permission on each request.
- Delete the audio from R2 and the transcript from PostgreSQL. Retry failed
  deletion and handle uploads that finish late. Set an R2 expiry rule to catch
  files left behind. The proposed period is seven days for audio and transcript,
  subject to approval. Decide how long to keep the question and short answer,
  including any copies at providers.
  [LiveKit recording options](https://docs.livekit.io/transport/media/ingress-egress/egress/outputs/) ·
  [LiveKit completion notices](https://docs.livekit.io/intro/basics/rooms-participants-tracks/webhooks-events/) ·
  [R2 temporary links](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)

### PR 6. Get permission before recording

- After the AI introduction, say why the agent is calling and ask if it can
  save the audio and transcript for the person who requested the call. Use a
  short script in the call's language that reflects the approved notice and
  retention period. Wait for a clear yes and save that decision before starting
  recording. If there's silence, an unclear reply, a no, or a storage failure,
  ask the question and save the short answer alone. Use the approved privacy
  notice and legal basis for processing speech and saving the answer either way.
- Give recording a short time to start before asking the question. Build the
  transcript from speech after recording starts, while the person still agrees.
  Include what the person said and what the AI actually played. Leave out
  system instructions, tool output, and unrelated personal details. Stop the
  recording and block access if the person withdraws consent or the agent
  detects a transfer. Cancel pending starts when the call ends. Test what happens
  if the agent crashes, the upload fails, or a completion notice arrives after
  consent was withdrawn.
  [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/) ·
  [ePrivacy Directive, Article 5](https://eur-lex.europa.eu/eli/dir/2002/58/oj/eng)

### PR 7. Add the question, answer, and player to the portal

- Add **Ask a question** to the existing New call screen. Show one required
  **Question to ask** field and reuse the phone number and language controls.
- Show the question and answer, or why the AI couldn't get one, on Call
  details. When audio is ready, show the browser's built-in audio player with
  the transcript below it. Show when the recording is processing, unavailable,
  or expired. Give the signed-in call owner a fresh link when they retry
  playback after a link expires. Test keyboard controls, seeking, and denial
  when another account tries to view the call. Run the portal lint checks.
- Use the new recording format only for calls sent as question-call jobs.
  Keep the existing format for saved legacy calls. Test that the portal still
  displays old transcript lines that mark the business speaker as `user`.

### PR 8. Test the call and recording before opening the pilot

1. After PR 4, deploy the matching app, phone agent, and database changes. Use
   the operator API for one authorized call between controlled numbers in each
   pilot language. Check the route, caller ID, spending and time limits, and
   provider recording settings. Hear the first sentence, compare the answer
   with what the person said, and verify hangup and logs. Keep recording off.
2. After recording and the portal are ready, test the real app and a temporary
   PostgreSQL database with simulated providers. Cover duplicate notifications,
   repeated submissions, failed uploads, cancellation, withdrawal, expiry,
   deletion, and access from another account. Then test two controlled calls
   on the deployed version. On yes, check that audio starts after consent.
   Play it, skip to another point, and compare it with the transcript. On no,
   check that the answer is present and neither the audio nor the transcript
   exists.
3. Open the pilot once the calling and privacy checks are approved and the
   deployed version passes. Keep separate switches for starting calls and
   recording. If we switch either off, active calls can still end and stored
   recordings can still be cleaned up. Record the evidence in
   [release readiness](../docs/release-readiness.md).
