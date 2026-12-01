import { describe, expect, it } from "vitest";
import { renderWaitlistConfirmation } from "./waitlist-confirmation";

describe("renderWaitlistConfirmation", () => {
  it("puts the confirm link in the HTML and plain-text versions", async () => {
    const confirmUrl =
      "https://agentcaller.io/waitlist/confirm?token=abc_DEF-123";
    const { html, text } = await renderWaitlistConfirmation({
      confirmUrl,
      siteUrl: "https://agentcaller.io",
    });

    expect(html).toContain(`href="${confirmUrl}"`);
    expect(html).toContain('src="https://agentcaller.io/email-logo.png"');
    expect(text).toContain(confirmUrl);
    expect(text).toMatch(/confirm your email/i);
    expect(text).not.toContain("One click and you’re on the list.");
  });
});
