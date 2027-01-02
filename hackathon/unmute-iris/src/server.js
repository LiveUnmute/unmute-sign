// Start the reception communication tool.
//
//   npm start                                   -> demo mode (no Sign-Speak calls)
//   npm run start:env                           -> same, but reads settings from .env if present
//
// Live mode needs SIGN_SPEAK_API_KEY and SIGNSPEAK_APPROVAL_CONFIRMED=true (API terms §3.4).
// It refuses to start without both. See HOW_TO_RUN.md.

import http from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createApp } from "./app.js";
import { createClient } from "./signspeak.js";

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, "..", "public");
const mode = process.env.UNMUTE_MODE || "demo";
const port = Number(process.env.PORT || 8080);
// Localhost by default. Set HOST=0.0.0.0 only when the server is meant to be reachable from other devices.
const host = process.env.HOST || "127.0.0.1";

if (mode !== "demo" && mode !== "live") {
  console.error("UNMUTE_MODE must be 'demo' or 'live'.");
  process.exit(1);
}

let client = null;
if (mode === "live") {
  if (!process.env.SIGN_SPEAK_API_KEY) {
    console.error("Live mode needs SIGN_SPEAK_API_KEY. See HOW_TO_RUN.md.");
    process.exit(1);
  }
  if (process.env.SIGNSPEAK_APPROVAL_CONFIRMED !== "true") {
    console.error("Live mode needs SIGNSPEAK_APPROVAL_CONFIRMED=true (written approval under API terms §3.4).");
    process.exit(1);
  }
  client = createClient({ apiKey: process.env.SIGN_SPEAK_API_KEY });
}

const handler = createApp({
  mode,
  client,
  publicDir,
  trustProxy: process.env.TRUST_PROXY === "true",
});
http.createServer(handler).listen(port, host, () => {
  console.log(`Reception communication tool running in ${mode} mode at http://${host}:${port}`);
});
