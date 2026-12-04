import {
  businessDestinationError,
  questionCallInputSchema,
  type CreateCallInput,
} from "@agentcaller/contracts";
import { z } from "zod";
import { ApiError } from "./auth";

const testCases = z.array(
  z.strictObject({
    destination: z
      .string()
      .refine((number) => !businessDestinationError(number, "ES")),
    question: z.string().trim().min(1).max(300),
  }),
);

export function authorizeOperatorQuestion(
  input: CreateCallInput,
  env: Record<string, string | undefined> = process.env,
) {
  if (env.OPERATOR_QUESTION_CALLS_ENABLED !== "true")
    throw new ApiError(503, "Operator question calls are disabled");
  const parsed = questionCallInputSchema.safeParse(input);
  if (
    !parsed.success ||
    input.destinationCountry !== "ES" ||
    input.maxDurationSeconds > 120
  )
    throw new ApiError(
      422,
      "Operator question calls require one question, a Spanish number, and at most two minutes",
    );

  let approved: unknown;
  try {
    approved = JSON.parse(env.OPERATOR_QUESTION_TEST_CASES ?? "[]");
  } catch {
    throw new ApiError(503, "Operator question allowlist is invalid");
  }
  const cases = testCases.safeParse(approved);
  if (!cases.success)
    throw new ApiError(503, "Operator question allowlist is invalid");
  if (
    !cases.data.some(
      ({ destination, question }) =>
        destination === parsed.data.destination &&
        question === parsed.data.task.questions[0],
    )
  )
    throw new ApiError(
      403,
      "Destination and question are outside the operator pilot",
    );
  return parsed.data;
}
