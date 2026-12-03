import { languages } from "@agentcaller/contracts";
import {
  cli,
  defineAgent,
  type JobContext,
  ServerOptions,
  SimulationMode,
  voice,
} from "@livekit/agents";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { callInference } from "./call-inference.js";
import { playDisclosure } from "./disclosure.js";

const scenarioInput = z.object({ language: z.enum(languages) });
const scenarioSpeech = {
  en: {
    language: "English",
    question: "Do you allow dogs at your restaurant?",
  },
  es: { language: "Spanish", question: "¿Admiten perros en el restaurante?" },
  it: { language: "Italian", question: "Sono ammessi i cani al ristorante?" },
};
const expectedDisclosure = {
  en: /^(hi |hello )?i (m|am) an (ai|a i) assistant\b/,
  es: /^(hola )?soy un asistente de inteligencia artificial\b/,
  it: /^(buon ?giorno )?sono un assistente di intelligenza artificiale\b/,
};
type Language = (typeof languages)[number];

const jobs = new WeakMap<
  JobContext,
  { language: Language; heard: string[]; played: boolean }
>();

export function disclosureTranscriptFailure(
  transcript: string,
  language: Language,
) {
  const heard = transcript
    .toLowerCase()
    .replace(/[^a-z]+/g, " ")
    .trim();
  if (!heard) return "The recipient did not transcribe the worker's audio";
  if (!expectedDisclosure[language].test(heard))
    return "The received audio did not start with the AI introduction";
}

export default defineAgent({
  entry: async (ctx) => {
    const simulation = ctx.simulationContext();
    if (simulation?.simulationMode !== SimulationMode.AUDIO)
      throw new Error("This worker only accepts LiveKit audio simulations");

    const { language } = scenarioInput.parse(simulation.userdata());
    const speech = scenarioSpeech[language];
    const job = { language, heard: [] as string[], played: false };
    jobs.set(ctx, job);
    await ctx.connect();
    const business = await ctx.waitForParticipant();
    // The simulator judges the agent's chat history, which omits fixed speech.
    // Read the simulated recipient's recognition of the outgoing audio track.
    ctx.room.registerTextStreamHandler("lk.transcription", async (reader) => {
      const { attributes } = reader.info;
      const trackId = attributes?.["lk.transcribed_track_id"];
      if (
        attributes?.["lk.transcription_final"] !== "true" ||
        !trackId ||
        !ctx.room.localParticipant?.trackPublications.has(trackId)
      )
        return;
      const index = job.heard.push("") - 1;
      job.heard[index] = await reader.readAll().catch(() => "");
    });
    const session = new voice.AgentSession({
      ...callInference(language, undefined, {
        temperature: 0.2,
        max_completion_tokens: 700,
      }),
      turnDetection: "manual",
    });
    await session.start({
      agent: new voice.Agent({
        instructions: `Speak ${speech.language}. The restaurant will answer a question about whether it allows dogs. Thank them for their answer and say goodbye.`,
      }),
      room: ctx.room,
      inputOptions: {
        participantIdentity: business.identity,
        textEnabled: false,
      },
      outputOptions: { transcriptionEnabled: false },
      record: false,
    });

    await playDisclosure(session, language);
    job.played = true;
    session.clearUserTurn();
    const opening = session.say(speech.question, {
      allowInterruptions: false,
    });
    session.updateOptions({ turnDetection: "stt" });
    await opening.waitForPlayout();
  },
  onSimulationEnd: (simulation) => {
    const job = jobs.get(simulation.jobContext);
    if (!job?.played) {
      simulation.fail("The worker did not finish playing the AI introduction");
      return;
    }
    const failure = disclosureTranscriptFailure(
      job.heard.join(" "),
      job.language,
    );
    if (failure) simulation.fail(failure);
  },
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  cli.runApp(new ServerOptions({ agent: fileURLToPath(import.meta.url) }));
}
