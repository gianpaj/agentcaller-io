import type {
  CallTask,
  CreateCallInput,
  fundingSources,
} from "@agentcaller/contracts";
import {
  LangfuseSpanProcessor,
  type LangfuseSpanProcessorParams,
} from "@langfuse/otel";
import { ATTRIBUTE_REDACTION_ENABLED, telemetry } from "@livekit/agents";
import {
  NodeTracerProvider,
  NoopSpanProcessor,
  type ReadableSpan,
  type Span,
  type SpanExporter,
} from "@opentelemetry/sdk-trace-node";

export type TraceCall = Pick<CreateCallInput, "destination" | "language"> & {
  callId: string;
  clientId: string | undefined;
  fundingSource: (typeof fundingSources)[number] | undefined;
  kind: CallTask["type"];
  region: "eu" | "us";
  recordingPage?: string;
  diagnosticsOnly?: boolean;
};

const redactedAttributes = new Set([
  ATTRIBUTE_REDACTION_ENABLED,
  "langfuse.session.id",
  "langfuse.trace.metadata.funding_source",
  "langfuse.trace.metadata.task_type",
  "langfuse.trace.metadata.region",
  "lk.job_id",
  "lk.speech_id",
  "lk.generation_id",
  "lk.parent_generation_id",
  "lk.start_time",
  "lk.end_time",
  "lk.response.ttft",
  "lk.response.ttfb",
  "lk.transcription_delay",
  "lk.end_of_turn_delay",
  "lk.e2e_latency",
  "lk.function_tool.id",
  "lk.function_tool.name",
  "lk.function_tool.is_error",
  "lk.amd.category",
  "lk.amd.is_machine",
  "lk.amd.speech_duration",
  "lk.amd.delay",
  "gen_ai.operation.name",
  "gen_ai.provider.name",
  "gen_ai.request.model",
  "gen_ai.response.id",
  "gen_ai.response.model",
  "gen_ai.response.time_to_first_chunk",
  "gen_ai.tool.name",
  "gen_ai.tool.call.id",
]);

export function allowPiiFor(fundingSource: unknown) {
  return fundingSource === "operator";
}

class CallSpanProcessor extends LangfuseSpanProcessor {
  constructor(
    options: LangfuseSpanProcessorParams,
    private readonly allowPii: boolean,
    private readonly call: TraceCall,
  ) {
    super(options);
  }

  override onEnd(span: ReadableSpan) {
    const attributes = { ...span.attributes };
    delete attributes[telemetry.traceTypes.ATTR_ROOM_NAME];
    const redact = !this.allowPii || telemetry.redactionEnabled(attributes);
    if (redact) {
      for (const [key, value] of Object.entries(attributes)) {
        if (redactedAttributes.has(key)) continue;
        if (key.startsWith("gen_ai.usage.") && typeof value === "number")
          continue;
        delete attributes[key];
      }
    }
    if (this.call.clientId) attributes["langfuse.user.id"] = this.call.clientId;
    attributes["langfuse.trace.metadata.language"] = this.call.language;
    if (!redact) {
      attributes["langfuse.trace.metadata.destination"] = this.call.destination;
    }
    if (this.call.fundingSource === "operator" && this.call.recordingPage)
      attributes["langfuse.trace.metadata.recording_page"] =
        this.call.recordingPage;
    // LiveKit Cloud exports the original span independently.
    const langfuseSpan: ReadableSpan = Object.create(span, {
      attributes: { value: attributes },
      events: { value: redact ? [] : span.events },
      links: { value: redact ? [] : span.links },
      status: { value: redact ? { code: span.status.code } : span.status },
    });
    super.onEnd(langfuseSpan);
  }
}

export function setupLangfuse(call: TraceCall, exporter?: SpanExporter) {
  const { LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL } =
    process.env;
  if (!LANGFUSE_PUBLIC_KEY || !LANGFUSE_SECRET_KEY || !LANGFUSE_BASE_URL)
    return undefined;

  const allowPii = allowPiiFor(call.fundingSource) && !call.diagnosticsOnly;
  const liveKitProcessors = new telemetry.FanoutSpanProcessor();
  const callAttributes = Object.assign(new NoopSpanProcessor(), {
    onStart(span: Span) {
      span.setAttributes({
        "langfuse.session.id": call.callId,
        "langfuse.trace.metadata.funding_source":
          call.fundingSource ?? "unknown",
        "langfuse.trace.metadata.task_type": call.kind,
        "langfuse.trace.metadata.region": call.region,
      });
    },
  });

  let langfuse: LangfuseSpanProcessor;
  try {
    langfuse = new CallSpanProcessor(
      {
        baseUrl: LANGFUSE_BASE_URL,
        publicKey: LANGFUSE_PUBLIC_KEY,
        secretKey: LANGFUSE_SECRET_KEY,
        shouldExportSpan: () => true,
        exporter,
      },
      allowPii,
      call,
    );
  } catch {
    console.warn("Could not configure Langfuse tracing");
    return undefined;
  }

  const provider = new NodeTracerProvider({
    spanProcessors: [callAttributes, liveKitProcessors, langfuse],
  });
  telemetry.setTracerProvider(provider, {
    allowPii,
    registerSpanProcessor: (processor) => liveKitProcessors.add(processor),
  });
  provider.register();
  return provider;
}
