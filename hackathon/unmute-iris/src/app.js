// HTTP app for the reception communication tool.
//
// Modes:
//   demo (default): no calls to Sign-Speak. Output is fixed sample text, with no sign video.
//   live: calls Sign-Speak. Only allowed when the server starts with the API key and
//         SIGNSPEAK_APPROVAL_CONFIRMED=true (written approval under API terms §3.4).
//
// Flow:
//   Signer:  POST /api/recognize -> 202 {jobId} -> GET /api/jobs/:id until done
//   Both:    POST /api/sessions -> {code}; both sides join with that code
//   Message: POST /api/sessions/:code/messages (scope-checked on the server)
//            staff messages also get a signing video in the background

import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { checkScope, SCOPE_NOTICE, MAX_TEXT_LENGTH } from "./guard.js";
import { createJobStore } from "./jobs.js";
import { createRateLimiter } from "./ratelimit.js";
import { createSessionStore } from "./sessions.js";

export const CONSENT_VERSION = "2026-12-v1";
export const EULA_URL = "https://develop.sign-speak.com/eula";
export const PRIVACY_URL = "https://develop.sign-speak.com/privacy";

export const PRESET_REPLIES = [
  "Please wait, someone will be with you shortly.",
  "Please follow the signs to the waiting area.",
  "Can you tell me your name and appointment time?",
  "Would you like a human interpreter?",
  "Thank you for waiting.",
];

const SAMPLE_RECOGNITION = {
  text: "I have an appointment at ten",
  confidence: 0.9,
  segments: [{ id: "demo-1", start: 0, end: 3, text: "I have an appointment at ten" }],
};

const DEFAULT_LIMITS = { recognizePerMinute: 10, messagesPerMinute: 60, sessionsPerMinute: 20 };
const ALLOWED_VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);
const EXT_BY_TYPE = { "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov" };
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
};
const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; " +
    "style-src 'self' https://fonts.googleapis.com https://cdn.jsdelivr.net; " +
    "font-src 'self' https://fonts.gstatic.com https://cdn.jsdelivr.net data:; " +
    "media-src 'self' blob: https:; img-src 'self' data:; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

function scopeMessage(reason) {
  if (reason === "clinical") {
    return "This tool is for reception and everyday communication only. Please ask a clinician or request a human interpreter.";
  }
  if (reason === "too_long") return `Keep messages under ${MAX_TEXT_LENGTH} characters.`;
  return "Enter a message first.";
}

export function createApp({
  mode = "demo",
  client = null,
  publicDir,
  maxVideoBytes = 25 * 1024 * 1024,
  trustProxy = false,
  now = Date.now,
  demoDelayMs = 1500,
  limits = DEFAULT_LIMITS,
} = {}) {
  if (mode !== "demo" && mode !== "live") throw new Error("mode must be 'demo' or 'live'.");
  if (mode === "live" && !client) throw new Error("live mode needs a Sign-Speak client.");

  const jobs = createJobStore({ now });
  const sessions = createSessionStore({ now });
  const limiter = createRateLimiter({ now });
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function send(res, status, body, headers = {}) {
    res.writeHead(status, {
      ...SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    });
    res.end(JSON.stringify(body));
  }

  function clientIp(req) {
    if (trustProxy) {
      const forwarded = req.headers["x-forwarded-for"];
      if (forwarded) return String(forwarded).split(",")[0].trim();
    }
    return req.socket.remoteAddress ?? "unknown";
  }

  function overLimit(req, res, bucket, perMinute) {
    const r = limiter.hit(`${bucket}:${clientIp(req)}`, perMinute, 60_000);
    if (r.allowed) return false;
    send(res, 429, { error: "rate_limited", message: "Too many requests. Please wait a minute and try again." }, {
      "Retry-After": String(r.retryAfterSec),
    });
    return true;
  }

  async function readBody(req, limit) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) {
        const err = new Error("too large");
        err.code = "too_large";
        throw err;
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  // ---- signer side: recognition as a background job ----

  async function runRecognition(jobId, bytes, type) {
    jobs.update(jobId, { status: "processing" });
    try {
      let result;
      if (mode === "demo") {
        await delay(demoDelayMs);
        result = { ...SAMPLE_RECOGNITION, mode: "demo", model: null, clipDeleted: null };
      } else {
        const out = await client.recognizeClip({
          bytes,
          filename: `clip${EXT_BY_TYPE[type] ?? ".bin"}`,
          mimeType: type,
          model: "iris.5.glance",
        });
        result = {
          text: out.text,
          confidence: out.confidence,
          segments: out.segments,
          mode: "live",
          model: out.model,
          clipDeleted: out.clipDeleted,
        };
      }
      // The signer sees their own words. Only in-scope text can be forwarded to the other side.
      const scope = checkScope(result.text);
      jobs.update(jobId, {
        status: "done",
        result: { ...result, scope, forwardable: scope.ok, notice: SCOPE_NOTICE },
      });
    } catch {
      jobs.update(jobId, {
        status: "failed",
        error: { error: "recognition_failed", message: "The clip could not be read. Please try again." },
      });
    }
  }

  async function handleRecognize(req, res) {
    if (overLimit(req, res, "recognize", limits.recognizePerMinute)) return;
    if (req.headers["x-consent"] !== "yes" || req.headers["x-consent-version"] !== CONSENT_VERSION) {
      return send(res, 400, {
        error: "consent_required",
        message: "Please tick both consent boxes before recording.",
      });
    }
    const type = String(req.headers["content-type"] ?? "").split(";")[0].trim();
    if (!ALLOWED_VIDEO_TYPES.has(type)) {
      return send(res, 415, { error: "unsupported_type", message: "Send an mp4, webm or mov clip." });
    }
    let bytes;
    try {
      bytes = await readBody(req, maxVideoBytes);
    } catch (err) {
      if (err.code === "too_large") {
        return send(res, 413, { error: "too_large", message: "The clip is too large." });
      }
      throw err;
    }
    if (bytes.length === 0) return send(res, 400, { error: "empty", message: "No clip received." });

    const jobId = jobs.create();
    if (!jobId) {
      return send(res, 503, { error: "busy", message: "The service is busy. Please try again in a minute." });
    }
    runRecognition(jobId, bytes, type); // not awaited: the client polls the job
    send(res, 202, { jobId, status: "queued" });
  }

  function handleJob(req, res, id) {
    const job = jobs.get(id);
    if (!job) return send(res, 404, { error: "job_not_found", message: "This request has expired. Please record again." });
    send(res, 200, job);
  }

  // ---- sessions: shared between the two devices ----

  async function handleCreateSession(req, res) {
    if (overLimit(req, res, "sessions", limits.sessionsPerMinute)) return;
    const code = sessions.create();
    if (!code) return send(res, 503, { error: "busy", message: "The service is busy. Please try again later." });
    send(res, 201, { code });
  }

  function handleListMessages(req, res, code, url) {
    const after = Number(url.searchParams.get("after") ?? 0) || 0;
    const messages = sessions.list(code, after);
    if (!messages) {
      return send(res, 404, { error: "session_not_found", message: "No session with that code. Check the code and try again." });
    }
    send(res, 200, { messages });
  }

  // Signing video for a staff message. Runs in the background and updates the stored message.
  async function runGeneration(message, text) {
    try {
      if (mode === "demo") {
        await delay(demoDelayMs);
        message.videoStatus = "demo";
        return;
      }
      const out = await client.generateSign({ text, metadata: { app: "unmute-iris" } });
      message.videoUrl = out.videoUrl ?? null;
      message.videoStatus = out.videoUrl ? "ready" : "unavailable";
    } catch {
      message.videoStatus = "failed";
    }
  }

  async function handlePostMessage(req, res, code) {
    if (overLimit(req, res, "messages", limits.messagesPerMinute)) return;
    let payload;
    try {
      payload = JSON.parse((await readBody(req, 4096)).toString("utf8") || "{}");
    } catch (err) {
      if (err.code === "too_large") return send(res, 413, { error: "too_large", message: "Message is too long." });
      return send(res, 400, { error: "bad_json", message: "Send JSON with from and text fields." });
    }
    const from = payload.from;
    if (from !== "patient" && from !== "staff") {
      return send(res, 400, { error: "bad_sender", message: "from must be 'patient' or 'staff'." });
    }
    const text = typeof payload.text === "string" ? payload.text.trim() : "";
    const scope = checkScope(text);
    if (!scope.ok) {
      return send(res, 422, { error: scope.reason, message: scopeMessage(scope.reason), notice: SCOPE_NOTICE });
    }
    if (!sessions.get(code)) {
      return send(res, 404, { error: "session_not_found", message: "No session with that code. Check the code and try again." });
    }

    let message;
    if (from === "patient") {
      message = sessions.post(code, { from, text, videoStatus: null, videoUrl: null });
    } else {
      message = sessions.post(code, { from, text, videoStatus: "pending", videoUrl: null });
      if (message) runGeneration(message, text); // not awaited
    }
    if (!message) return send(res, 404, { error: "session_not_found", message: "This session has expired." });
    send(res, 201, { message });
  }

  // ---- config and static files ----

  function handleConfig(_req, res) {
    send(res, 200, {
      mode,
      notice: SCOPE_NOTICE,
      presets: PRESET_REPLIES,
      maxTextLength: MAX_TEXT_LENGTH,
      maxVideoMb: Math.round(maxVideoBytes / (1024 * 1024)),
      consentVersion: CONSENT_VERSION,
      eulaUrl: EULA_URL,
      privacyUrl: PRIVACY_URL,
      // Never include the API key or any server secret here.
    });
  }

  async function handleStatic(req, res, pathname) {
    const rel = pathname === "/" ? "index.html" : pathname.slice(1);
    const full = normalize(join(publicDir, rel));
    if (!full.startsWith(normalize(publicDir) + sep)) return send(res, 404, { error: "not_found" });
    try {
      const body = await readFile(full);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        "Content-Type": MIME_TYPES[extname(full)] ?? "application/octet-stream",
      });
      res.end(body);
    } catch {
      send(res, 404, { error: "not_found" });
    }
  }

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, "http://localhost");
      const path = url.pathname;
      const method = req.method;

      if (method === "GET" && path === "/api/health") return send(res, 200, { ok: true, mode });
      if (method === "GET" && path === "/api/config") return handleConfig(req, res);
      if (method === "POST" && path === "/api/recognize") return await handleRecognize(req, res);

      let m = path.match(/^\/api\/jobs\/([A-Za-z0-9-]{1,64})$/);
      if (method === "GET" && m) return handleJob(req, res, m[1]);

      if (method === "POST" && path === "/api/sessions") return await handleCreateSession(req, res);

      m = path.match(/^\/api\/sessions\/([A-Za-z0-9]{4,16})\/messages$/);
      if (m && method === "GET") return handleListMessages(req, res, m[1].toUpperCase(), url);
      if (m && method === "POST") return await handlePostMessage(req, res, m[1].toUpperCase());

      if (method === "GET" && !path.startsWith("/api/")) return await handleStatic(req, res, path);
      return send(res, 404, { error: "not_found" });
    } catch {
      return send(res, 500, { error: "server_error", message: "Something went wrong. Please try again." });
    }
  };
}
