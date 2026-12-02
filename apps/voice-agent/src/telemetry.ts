import type { CallTask, fundingSources } from "@agentcaller/contracts";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { telemetry } from "@livekit/agents";
import {
  NodeTracerProvider,
  NoopSpanProcessor,
  type Span,
  type SpanExporter,
} from "@opentelemetry/sdk-trace-node";

type TraceCall = {
  callId: string;
  fundingSource: (typeof fundingSources)[number] | undefined;
  kind: CallTask["type"];
  region: "eu" | "us";
};

export function allowPiiFor(fundingSource: unknown) {
  return fundingSource === "operator";
}

export function setupLangfuse(call: TraceCall, exporter?: SpanExporter) {
  const { LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL } =
    process.env;
  if (!LANGFUSE_PUBLIC_KEY || !LANGFUSE_SECRET_KEY || !LANGFUSE_BASE_URL)
    return undefined;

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
    onEnding(span: Span) {
      delete span.attributes[telemetry.traceTypes.ATTR_ROOM_NAME];
    },
  });

  let langfuse: LangfuseSpanProcessor;
  try {
    langfuse = new LangfuseSpanProcessor({
      baseUrl: LANGFUSE_BASE_URL,
      publicKey: LANGFUSE_PUBLIC_KEY,
      secretKey: LANGFUSE_SECRET_KEY,
      shouldExportSpan: () => true,
      exporter,
    });
  } catch {
    console.warn("Could not configure Langfuse tracing");
    return undefined;
  }

  const provider = new NodeTracerProvider({
    spanProcessors: [callAttributes, liveKitProcessors, langfuse],
  });
  telemetry.setTracerProvider(provider, {
    allowPii: allowPiiFor(call.fundingSource),
    registerSpanProcessor: (processor) => liveKitProcessors.add(processor),
  });
  provider.register();
  return provider;
}
