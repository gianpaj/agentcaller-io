import {
  AgentDispatchClient,
  RoomServiceClient,
  TwirpError,
} from "livekit-server-sdk";
import {
  connectDispatchSchema,
  taskDispatchSchema,
  questionCallDispatchSchema,
  type CreateCallInput,
} from "@agentcaller/contracts";
import { getLiveKitEnv } from "./env";

let dispatchClient: AgentDispatchClient | undefined;
let roomClient: RoomServiceClient | undefined;

export function liveKitCredentials() {
  const env = getLiveKitEnv();
  return [
    env.LIVEKIT_URL,
    env.LIVEKIT_API_KEY,
    env.LIVEKIT_API_SECRET,
  ] as const;
}

export function roomNameForCall(callId: string) {
  return `call_${callId}`;
}

export async function dispatchCall(
  call: { id: string; clientId: string; fundingSource: string },
  input: CreateCallInput,
) {
  const env = getLiveKitEnv();
  const region = input.destinationCountry === "ES" ? "eu" : "us";
  const agentName =
    region === "eu" ? env.LIVEKIT_AGENT_EU : env.LIVEKIT_AGENT_US;
  const roomName = roomNameForCall(call.id);
  const metadata = taskDispatchSchema.parse({
    callId: call.id,
    clientId: call.clientId,
    input,
    region,
    fundingSource: call.fundingSource,
  });
  if (!dispatchClient)
    dispatchClient = new AgentDispatchClient(...liveKitCredentials());
  await dispatchClient.createDispatch(roomName, agentName, {
    metadata: JSON.stringify(metadata),
  });
  return roomName;
}

/**
 * Tears down the room, which drops the SIP participant and ends the PSTN leg. Callers treat a
 * failure as non-fatal: the call row is already terminal and the room's maxCallDuration caps
 * any leg we fail to close here.
 */
export async function stopCall(roomName: string) {
  if (!roomClient) roomClient = new RoomServiceClient(...liveKitCredentials());
  try {
    await roomClient.deleteRoom(roomName);
  } catch (error) {
    if (
      error instanceof TwirpError &&
      error.status === 404 &&
      error.code === "not_found"
    )
      return;
    throw error;
  }
}

export async function dispatchConnectAttempt(
  callId: string,
  attemptId: string,
  room: string,
) {
  const { authorizeConnectFunding } = await import("./billing-authority");
  const { clientId, fundingSource } = await authorizeConnectFunding(callId);
  const metadata = connectDispatchSchema.parse({
    kind: "connect_me",
    callId,
    clientId,
    attemptId,
    fundingSource,
  });
  if (!dispatchClient)
    dispatchClient = new AgentDispatchClient(...liveKitCredentials());
  await dispatchClient.createDispatch(room, getLiveKitEnv().LIVEKIT_AGENT_EU, {
    metadata: JSON.stringify(metadata),
  });
}

export async function dispatchOperatorQuestion(
  callId: string,
  dialPermitId: string,
) {
  const metadata = questionCallDispatchSchema.parse({
    kind: "outbound_question",
    callId,
    dialPermitId,
  });
  dispatchClient ??= new AgentDispatchClient(...liveKitCredentials());
  await dispatchClient.createDispatch(
    roomNameForCall(callId),
    getLiveKitEnv().LIVEKIT_AGENT_EU,
    {
      metadata: JSON.stringify(metadata),
    },
  );
}
