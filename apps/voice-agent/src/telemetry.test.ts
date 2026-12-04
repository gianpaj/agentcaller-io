import { ATTRIBUTE_REDACTION_ENABLED, telemetry } from "@livekit/agents";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace-node";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { allowPiiFor, setupLangfuse } from "./telemetry.js";

const originalProvider = telemetry.tracer.getProvider();
const call = {
  callId: "9aa068f1-8c0f-40c3-8755-8af1977db0c7",
  clientId: "8d50d270-6998-4a14-9f62-356e5bae76de",
  fundingSource: "operator",
  kind: "connect_me",
  region: "eu",
  destination: "+34911234567",
  language: "es",
} as const;

const config = {
  LANGFUSE_PUBLIC_KEY: "test",
  LANGFUSE_SECRET_KEY: "test",
  LANGFUSE_BASE_URL: "https://offline.invalid",
};

beforeEach(() => {
  for (const [key, value] of Object.entries(config)) vi.stubEnv(key, value);
});

afterEach(() => {
  telemetry.tracer.setProvider(originalProvider);
  vi.unstubAllEnvs();
});

it("allows PII only for operator funding", () => {
  expect(allowPiiFor("operator")).toBe(true);
  for (const funding of [
    "x402",
    "stripe_postpaid",
    "unknown",
    null,
    undefined,
  ]) {
    expect(allowPiiFor(funding)).toBe(false);
  }
});

it.each(Object.keys(config))("leaves telemetry alone without %s", (key) => {
  vi.stubEnv(key, undefined);
  expect(setupLangfuse(call)).toBeUndefined();
  expect(telemetry.tracer.getProvider()).toBe(originalProvider);
});

it.each([
  { fundingSource: "operator", projectRedaction: false, retainsContent: true },
  {
    fundingSource: "stripe_postpaid",
    projectRedaction: false,
    retainsContent: false,
  },
  { fundingSource: "x402", projectRedaction: false, retainsContent: false },
  { fundingSource: undefined, projectRedaction: false, retainsContent: false },
  { fundingSource: "operator", projectRedaction: true, retainsContent: false },
] as const)(
  "exports the permitted attributes for $fundingSource with project redaction $projectRedaction",
  async ({ fundingSource, projectRedaction, retainsContent }) => {
    // Explicit funding policy takes precedence over this worker setting.
    vi.stubEnv("LIVEKIT_TELEMETRY_ALLOW_PII", String(!retainsContent));
    const exporter = new InMemorySpanExporter();
    const provider = setupLangfuse({ ...call, fundingSource }, exporter);
    expect(provider).toBeDefined();
    const content = {
      "lk.pii.user_transcript": "Test transcript",
      "gen_ai.system_instructions": "Test instructions",
      "gen_ai.tool.call.arguments": '{"test":true}',
    };
    const amdReason = "Test greeting quoted by AMD";
    const liveKitMetadata = {
      room_id: "test-room-id",
      job_id: "test-job-id",
      "lk.agent_name": "test-agent",
    };
    const span = telemetry.tracer.startSpan({
      name: "voice_turn",
      attributes: {
        ...content,
        ...liveKitMetadata,
        "lk.amd.reason": amdReason,
        "lk.new_model_text": "Unclassified test text",
        [ATTRIBUTE_REDACTION_ENABLED]: projectRedaction,
        "lk.pii.room_name": "test-room",
        "gen_ai.usage.input_tokens": 15,
        "lk.function_tool.name": "check_availability",
        "lk.function_tool.is_error": true,
        "lk.amd.category": "human",
      },
    });
    span.addEvent("model_event", { content: "Unclassified test text" });
    try {
      span.end();
      await provider?.forceFlush();
      const traces = exporter.getFinishedSpans();
      expect(traces).toHaveLength(1);
      const { attributes } = traces[0]!;
      expect(traces[0]!.spanContext()).toEqual(span.spanContext());
      expect(span).toMatchObject({
        attributes: { ...liveKitMetadata, "lk.amd.reason": amdReason },
      });
      expect(span).not.toHaveProperty(["attributes", "langfuse.user.id"]);
      expect(span).not.toHaveProperty([
        "attributes",
        "langfuse.trace.metadata.destination",
      ]);
      expect(attributes).toMatchObject({
        "langfuse.user.id": call.clientId,
        "langfuse.session.id": call.callId,
        "langfuse.trace.metadata.funding_source": fundingSource ?? "unknown",
        "langfuse.trace.metadata.task_type": call.kind,
        "langfuse.trace.metadata.region": call.region,
        "langfuse.trace.metadata.language": call.language,
        "gen_ai.usage.input_tokens": 15,
        "lk.function_tool.name": "check_availability",
        "lk.function_tool.is_error": true,
        "lk.amd.category": "human",
      });
      expect(attributes["langfuse.trace.metadata.destination"]).toBe(
        retainsContent ? call.destination : undefined,
      );
      expect(attributes["lk.pii.room_name"]).toBeUndefined();
      expect(attributes["lk.amd.reason"]).toBe(
        retainsContent ? amdReason : undefined,
      );
      if (!retainsContent) {
        expect(attributes["lk.new_model_text"]).toBeUndefined();
        for (const key of Object.keys(liveKitMetadata)) {
          expect(attributes[key]).toBeUndefined();
        }
        expect(traces[0]!.events).toEqual([]);
      }
      for (const [key, value] of Object.entries(content)) {
        expect(attributes[key]).toBe(retainsContent ? value : undefined);
      }
    } finally {
      await provider?.shutdown();
    }
  },
);

it.each([call.clientId, undefined])(
  "exports the call and its child observations with client ID %s",
  async (clientId) => {
    const exporter = new InMemorySpanExporter();
    const provider = setupLangfuse({ ...call, clientId }, exporter)!;
    try {
      telemetry.tracer.startActiveSpanSync(
        () => telemetry.tracer.startSpan({ name: "voice_turn" }).end(),
        { name: "agent_session" },
      );
      await provider.forceFlush();
      const spans = exporter.getFinishedSpans();
      const [child, root] = spans;
      expect(child?.parentSpanContext).toEqual(root?.spanContext());
      expect(spans.map((span) => span.attributes["langfuse.user.id"])).toEqual([
        clientId,
        clientId,
      ]);
      for (const { attributes } of spans) {
        expect(attributes).toMatchObject({
          "langfuse.trace.metadata.destination": call.destination,
          "langfuse.trace.metadata.language": call.language,
        });
      }
    } finally {
      await provider.shutdown();
    }
  },
);

it.each(["operator", "x402"] as const)(
  "limits a %s question trace to diagnostic data",
  async (fundingSource) => {
    const exporter = new InMemorySpanExporter();
    const recordingPage = "https://offline.invalid/app/calls/test#recording";
    const provider = setupLangfuse(
      {
        ...call,
        kind: "information",
        fundingSource,
        diagnosticsOnly: true,
        recordingPage,
      },
      exporter,
    )!;
    try {
      telemetry.tracer
        .startSpan({
          name: "voice_turn",
          attributes: {
            "lk.pii.user_transcript": "Test answer",
            "gen_ai.tool.call.arguments": "Test tool arguments",
          },
        })
        .end();
      await provider.forceFlush();
      const [finished] = exporter.getFinishedSpans();
      expect(finished.attributes["lk.pii.user_transcript"]).toBeUndefined();
      expect(finished.attributes["gen_ai.tool.call.arguments"]).toBeUndefined();
      expect(
        finished.attributes["langfuse.trace.metadata.recording_page"],
      ).toBe(fundingSource === "operator" ? recordingPage : undefined);
    } finally {
      await provider.shutdown();
    }
  },
);
