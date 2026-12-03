import { languages } from "@agentcaller/contracts";
import { expect, it } from "vitest";
import { disclosure } from "./disclosure.js";
import { disclosureTranscriptFailure } from "./simulate-disclosure.js";

it.each(languages)("recognizes the worker's %s disclosure", (language) => {
  expect(
    disclosureTranscriptFailure(disclosure[language], language),
  ).toBeUndefined();
});

it("accepts a transcript with the AI initials written separately", () => {
  expect(
    disclosureTranscriptFailure("Hello, I am an A.I. assistant.", "en"),
  ).toBeUndefined();
});

it("fails when the question precedes the disclosure", () => {
  expect(
    disclosureTranscriptFailure(`Do you allow dogs? ${disclosure.en}`, "en"),
  ).toBe("The received audio did not start with the AI introduction");
});
