import { initBotId } from "botid/client/core";

// Server actions POST to the page that renders them, so this covers the
// landing-page waitlist form. joinWaitlist calls checkBotId().
initBotId({ protect: [{ path: "/", method: "POST" }] });
