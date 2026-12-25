// Run one ASL clip through IRIS 5 on your machine.
//
//   SIGN_SPEAK_API_KEY=... node scripts/try-clip.mjs path/to/clip.mp4 [iris.5.glance]
//
// Use a SECRET key (s8k_sk_...) from client.sign-speak.com, kept in your shell environment.
// Never paste it into chat, a file in the repo, or browser code.

import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { createClient } from "../src/signspeak.js";

const [, , clipPath, modelArg] = process.argv;
const apiKey = process.env.SIGN_SPEAK_API_KEY;

if (!apiKey || !clipPath) {
  console.error("Usage: SIGN_SPEAK_API_KEY=... node scripts/try-clip.mjs <clip.mp4|.webm> [model]");
  process.exit(1);
}

const mimeByExt = { ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime" };
const mimeType = mimeByExt[extname(clipPath).toLowerCase()];
if (!mimeType) {
  console.error("Unsupported clip type. Use .mp4, .webm or .mov.");
  process.exit(1);
}

const client = createClient({ apiKey, baseUrl: process.env.SIGN_SPEAK_BASE_URL });
const bytes = await readFile(clipPath);

try {
  const out = await client.recognizeClip({
    bytes,
    filename: basename(clipPath),
    mimeType,
    model: modelArg || "iris.5.glance",
  });
  console.log(JSON.stringify(
    {
      model: out.model,
      text: out.text,
      confidence: out.confidence,
      segments: out.segments,
      clipDeleted: out.clipDeleted,
      jobId: out.jobId,
    },
    null,
    2,
  ));
} catch (err) {
  console.error(`Failed: ${err.message}${err.code ? ` (code: ${err.code})` : ""}`);
  process.exit(2);
}
