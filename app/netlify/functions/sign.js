"use strict";

// Sign-Speak proxy, IRIS 5 edition.
//
// ── Why this exists ──────────────────────────────────────────────────────
// The app is static files. A vendor key shipped to the browser is a key anyone
// can read and spend, so the Sign-Speak key lives in this function's
// environment (SIGNSPEAK_KEY) and never reaches the client.
//
// ── Both directions, one engine ──────────────────────────────────────────
//   Patient signs → text   IRIS 5 translation (iris.5.glance)
//   Staff text → signs     Sign-Speak generation (slg.3.md)
//
// Endpoints follow the Sign-Speak v1 docs, the same ones the IRIS 5 hackathon
// client uses:
//   POST /v1/files                       upload a clip (purpose before file)
//   GET  /v1/files/{id}                  wait until ready
//   POST /v1/sign/translations           IRIS 5 job
//   GET  /v1/sign/translations/{id}      poll until completed
//   DELETE /v1/files/{id}                always attempted once the job ends
//   POST /v1/sign/generations            signing-video job
//   GET  /v1/sign/generations/{id}       poll until completed
//
// ── Netlify constraints ──────────────────────────────────────────────────
// Functions are AWS Lambda: 6 MB request payload, 10 s timeout. So every call
// here is one short step. The browser polls; nothing waits inside a request.
//
// Recognition ids are "fileId" until the translation starts, then
// "fileId~jobId". The browser just passes the id back.
//
// ── Unverified until a live key runs ─────────────────────────────────────
// - The generation model name (slg.3.md) and the generated video field
//   (video.url or url).
// - Whether the generated video URL needs the key to download.
// - Translation result fields (text, confidence). Fallbacks are read from
//   both top level and `result`.

const { randomUUID } = require("crypto");

const VENDOR = "https://api.sign-speak.com/v1";
const RECOGNITION_MODEL = "iris.5.glance"; // fixed: IRIS 5 is the only recognition engine
const GENERATION_MODEL = process.env.SIGNSPEAK_GENERATION_MODEL || "slg.3.md";
const VENDOR_TIMEOUT_MS = 8000; // under Lambda's 10 s
const MAX_TEXT_CHARS = 500;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,120}$/;
const ALLOWED_MIME = new Set(["video/webm", "video/mp4", "video/quicktime"]);

/** Route allowlist. Anything not here is refused before the key is touched. */
const RULES = {
  "POST /recognize": { maxBytes: 5_000_000 }, // base64 clip; Lambda caps at 6 MB
  "GET /recognize": { maxBytes: 0 }, // poll
  "POST /produce": { maxBytes: 4_000 }, // a sentence
  "GET /produce": { maxBytes: 0 }, // poll
  "GET /status": { maxBytes: 0 },
};

// ── crude burst guard ────────────────────────────────────────────────────
// A warm Lambda keeps this map; a cold start resets it. It stops one tab in a
// loop from draining the account. It is not a security control.
// Polling is part of every job, so the limit is set to cover a full poll run.

const WINDOW_MS = 60_000;
const PER_IP = 120;
const hits = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const entry = hits.get(ip);

  if (!entry || now - entry.start > WINDOW_MS) {
    hits.set(ip, { start: now, n: 1 });
    return false;
  }

  entry.n += 1;

  if (hits.size > 500) {
    for (const [k, v] of hits) if (now - v.start > WINDOW_MS) hits.delete(k);
  }

  return entry.n > PER_IP;
}

// ── helpers ──────────────────────────────────────────────────────────────

function clientIp(event) {
  return (
    event.headers?.["x-nf-client-connection-ip"] ||
    event.headers?.["x-forwarded-for"]?.split(",")[0]?.trim() ||
    "unknown"
  );
}

/**
 * Work out which route was asked for. Netlify rewrites /api/sign/x to
 * /.netlify/functions/sign/x, and which of the two arrives in event.path
 * depends on the redirect, so both are handled.
 */
function resolvePath(event) {
  let p = event.path || "";

  for (const prefix of ["/.netlify/functions/sign", "/api/sign", "/sign"]) {
    if (p === prefix) {
      p = "";
      break;
    }
    if (p.startsWith(`${prefix}/`)) {
      p = p.slice(prefix.length);
      break;
    }
  }

  const qs = event.queryStringParameters || {};
  if (qs.action) p = `/${qs.action}`;

  p = p.replace(/\/+$/, "");
  if (!p) p = "/status";
  return p.startsWith("/") ? p : `/${p}`;
}

function bodyBytes(event) {
  if (!event.body) return 0;
  return event.isBase64Encoded
    ? Math.floor((event.body.length * 3) / 4)
    : Buffer.byteLength(event.body, "utf8");
}

function bodyText(event) {
  if (!event.body) return "";
  return event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;
}

const ALLOWED_ORIGINS = (
  process.env.UNMUTE_ALLOWED_ORIGINS ||
  "https://liveunmute.netlify.app,https://app.liveunmute.com,http://localhost:8083"
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

function corsHeaders(event) {
  const origin = event.headers?.origin;
  if (!origin) return {};
  if (!ALLOWED_ORIGINS.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    vary: "Origin",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  };
}

function reply(statusCode, body, event, extra = {}) {
  return {
    statusCode,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-unmute-proxy": "1",
      ...corsHeaders(event),
      ...extra,
    },
    body: JSON.stringify(body),
  };
}

function apiKey() {
  return process.env.SIGNSPEAK_KEY || "";
}

/** One vendor call with a hard timeout. Throws an Error carrying .status. */
async function vendor(method, path, { json, form, idempotent = false } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), VENDOR_TIMEOUT_MS);
  const headers = { Authorization: `Bearer ${apiKey()}` };
  if (json !== undefined) headers["Content-Type"] = "application/json";
  if (idempotent) headers["Idempotency-Key"] = randomUUID();

  try {
    const res = await fetch(`${VENDOR}${path}`, {
      method,
      headers,
      body: form ?? (json !== undefined ? JSON.stringify(json) : undefined),
      signal: ac.signal,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const err = new Error(`Sign-Speak ${res.status}`);
      err.status = res.status;
      err.detail = (data?.error?.message || data?.message || "").slice(0, 200);
      throw err;
    }
    return { status: res.status, data: data || {} };
  } finally {
    clearTimeout(timer);
  }
}

/** Best-effort delete. Returns true only if the vendor confirmed it. */
async function deleteClip(fileId) {
  try {
    await vendor("DELETE", `/files/${encodeURIComponent(fileId)}`);
    return true;
  } catch {
    return false;
  }
}

function vendorFailure(event, err) {
  const aborted = err?.name === "AbortError";
  if (aborted) {
    return reply(504, { error: "upstream_timeout", message: "Sign-Speak did not answer in time. Try again." }, event);
  }
  if (err?.status) {
    return reply(
      502,
      { error: "upstream_error", message: `Sign-Speak returned ${err.status}.`, detail: err.detail || undefined },
      event
    );
  }
  return reply(502, { error: "upstream_unreachable", message: "Could not reach Sign-Speak." }, event);
}

// ── recognition: patient signs → text (IRIS 5) ───────────────────────────

async function startRecognition(event) {
  let body;
  try {
    body = JSON.parse(bodyText(event) || "{}");
  } catch {
    return reply(400, { error: "bad_json", message: "Request body must be JSON." }, event);
  }

  const payload = typeof body.payload === "string" ? body.payload.replace(/^data:[^,]*,/, "") : "";
  if (!payload) return reply(400, { error: "no_clip", message: "No clip was sent." }, event);

  const mimeType = ALLOWED_MIME.has(body.mimeType) ? body.mimeType : "video/webm";
  const bytes = Buffer.from(payload, "base64");
  if (!bytes.length) return reply(400, { error: "no_clip", message: "The clip is empty." }, event);

  // The API rejects a file sent before the purpose field.
  const form = new FormData();
  form.append("purpose", "input");
  form.append("file", new Blob([bytes], { type: mimeType }), "clip");

  const file = await vendor("POST", "/files", { form });
  if (!file.data.id) return reply(502, { error: "upstream_error", message: "Sign-Speak returned no file id." }, event);
  return reply(202, { id: file.data.id, status: "uploaded" }, event);
}

async function pollRecognition(event) {
  const raw = event.queryStringParameters?.id || "";
  if (!ID_PATTERN.test(raw.split("~")[0] || "") || raw.split("~").length > 2) {
    return reply(400, { error: "bad_id", message: "Unknown recognition id." }, event);
  }
  const [fileId, jobId] = raw.split("~");

  if (!jobId) {
    // Waiting for the upload to be ready before starting the translation.
    const file = await vendor("GET", `/files/${encodeURIComponent(fileId)}`);
    const state = file.data.status;

    if (state === "rejected" || state === "failed") {
      const deleted = await deleteClip(fileId);
      return reply(200, { status: "failed", code: "clip_rejected", message: "Sign-Speak rejected this clip.", clipDeleted: deleted }, event);
    }
    if (state !== "ready") return reply(202, { status: "pending", id: raw }, event);

    const job = await vendor("POST", "/sign/translations", {
      idempotent: true,
      json: {
        model: RECOGNITION_MODEL,
        input: { file_id: fileId },
        sign_language: "ase",
        language: "en",
        response_format: "json",
        metadata: { app: "unmute-app" },
      },
    });
    if (!job.data.id) return reply(502, { error: "upstream_error", message: "Sign-Speak returned no job id." }, event);
    return reply(202, { status: "pending", id: `${fileId}~${job.data.id}` }, event);
  }

  const job = await vendor("GET", `/sign/translations/${encodeURIComponent(jobId)}`);
  const state = job.data.status;

  if (state === "completed") {
    const deleted = await deleteClip(fileId);
    return reply(
      200,
      {
        status: "completed",
        model: RECOGNITION_MODEL,
        text: String(job.data.text ?? job.data.result?.text ?? "").trim(),
        confidence: job.data.confidence ?? job.data.result?.confidence ?? null,
        clipDeleted: deleted,
      },
      event
    );
  }

  if (["failed", "error", "cancelled", "canceled", "rejected"].includes(state)) {
    const deleted = await deleteClip(fileId);
    return reply(
      200,
      { status: "failed", code: job.data.error?.code || "translation_failed", message: "Sign-Speak could not read this clip.", clipDeleted: deleted },
      event
    );
  }

  return reply(202, { status: "pending", id: raw }, event);
}

// ── generation: staff text → signing video ───────────────────────────────

async function startProduction(event) {
  let body;
  try {
    body = JSON.parse(bodyText(event) || "{}");
  } catch {
    return reply(400, { error: "bad_json", message: "Request body must be JSON." }, event);
  }

  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return reply(400, { error: "no_text", message: "Nothing to sign." }, event);
  if (text.length > MAX_TEXT_CHARS) {
    return reply(400, { error: "text_too_long", message: `Keep replies under ${MAX_TEXT_CHARS} characters.` }, event);
  }

  const job = await vendor("POST", "/sign/generations", {
    idempotent: true,
    json: { model: GENERATION_MODEL, input: { text }, metadata: { app: "unmute-app" } },
  });
  if (!job.data.id) return reply(502, { error: "upstream_error", message: "Sign-Speak returned no job id." }, event);
  return reply(202, { status: "pending", id: job.data.id, model: GENERATION_MODEL }, event);
}

async function pollProduction(event) {
  const id = event.queryStringParameters?.id || "";
  if (!ID_PATTERN.test(id)) return reply(400, { error: "bad_id", message: "Unknown generation id." }, event);

  const job = await vendor("GET", `/sign/generations/${encodeURIComponent(id)}`);
  const state = job.data.status;

  if (state === "completed") {
    const videoUrl = job.data.video?.url ?? job.data.url ?? null;
    if (!videoUrl) {
      return reply(200, { status: "failed", code: "no_video", message: "Sign-Speak returned no video." }, event);
    }
    return reply(200, { status: "completed", videoUrl, model: GENERATION_MODEL }, event);
  }

  if (["failed", "error", "cancelled", "canceled", "rejected"].includes(state)) {
    return reply(200, { status: "failed", code: job.data.error?.code || "generation_failed", message: "Sign-Speak could not make the signing video." }, event);
  }

  return reply(202, { status: "pending", id }, event);
}

// ── the handler ──────────────────────────────────────────────────────────

exports.handler = async (event) => {
  const method = (event.httpMethod || "GET").toUpperCase();
  const path = resolvePath(event);

  if (method === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(event), body: "" };
  }

  // /status is answered locally and never contacts the vendor.
  if (path === "/status") {
    const configured = Boolean(apiKey());
    return reply(
      200,
      {
        configured,
        vendor: "Sign-Speak",
        model: RECOGNITION_MODEL,
        generationModel: GENERATION_MODEL,
        mode: "proxy",
        note: configured
          ? "Server-side key present. Requests are forwarded from Netlify, never from the browser."
          : "No server-side key set. Set SIGNSPEAK_KEY in Netlify's environment variables.",
      },
      event
    );
  }

  const rule = RULES[`${method} ${path}`];
  if (!rule) {
    return reply(
      403,
      { error: "route_not_allowed", message: `The proxy does not forward ${method} ${path}.`, allowed: Object.keys(RULES) },
      event
    );
  }

  if (rateLimited(clientIp(event))) {
    return reply(429, { error: "rate_limited", message: "Too many requests from this address in the last minute." }, event);
  }

  if (!apiKey()) {
    return reply(
      503,
      {
        error: "not_configured",
        message: "SIGNSPEAK_KEY is not set on this deployment. Set it in Netlify → Site configuration → Environment variables, then redeploy.",
      },
      event
    );
  }

  const size = bodyBytes(event);
  if (rule.maxBytes && size > rule.maxBytes) {
    return reply(
      413,
      {
        error: "payload_too_large",
        message: `${Math.round(size / 1024)} KB exceeds the ${Math.round(rule.maxBytes / 1024)} KB limit for this route. Shorten the clip.`,
      },
      event
    );
  }

  try {
    if (path === "/recognize" && method === "POST") return await startRecognition(event);
    if (path === "/recognize" && method === "GET") return await pollRecognition(event);
    if (path === "/produce" && method === "POST") return await startProduction(event);
    if (path === "/produce" && method === "GET") return await pollProduction(event);
    return reply(404, { error: "not_found" }, event);
  } catch (err) {
    return vendorFailure(event, err);
  }
};

// Exported for the local tests only. Netlify ignores extra exports.
exports._internal = { resolvePath, RULES, RECOGNITION_MODEL };
