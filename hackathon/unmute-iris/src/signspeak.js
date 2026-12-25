// Server-side Sign-Speak v1 client for the IRIS 5 hackathon build.
// Runs in Node 18+ (global fetch, FormData, Blob). No dependencies.
//
// Flow per clip: POST /files (purpose before file) -> GET /files/{id} until ready
//   -> POST /sign/translations (IRIS 5) -> GET /sign/translations/{id} until done
//   -> DELETE /files/{id} (always attempted, success or failure).
//
// The API key must stay on the server. Never pass it to browser code.

import { randomUUID } from "node:crypto";

export const DEFAULT_BASE_URL = "https://api.sign-speak.com/v1";
export const DEFAULT_MODEL = "iris.5.glance";
// Signing-avatar generation model. Taken from public examples; confirm in the docs.
export const DEFAULT_GENERATION_MODEL = "slg.3.md";
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const FAILED_JOB_STATES = new Set(["failed", "error", "cancelled", "canceled", "rejected"]);

export class SignSpeakError extends Error {
  constructor(message, { status, code, step } = {}) {
    super(message);
    this.name = "SignSpeakError";
    this.status = status;
    this.code = code;
    this.step = step;
  }
}

export function createClient({
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  pollIntervalMs = 1000,
  pollTimeoutMs = 120_000,
  maxRetries = 2,
} = {}) {
  if (!apiKey || typeof apiKey !== "string") {
    throw new SignSpeakError("Missing Sign-Speak API key.");
  }
  if (!baseUrl.startsWith("https://")) {
    throw new SignSpeakError("Sign-Speak base URL must start with https://.");
  }
  const base = baseUrl.replace(/\/+$/, "");

  async function request(method, path, { body, headers = {}, step } = {}) {
    const url = `${base}${path}`;
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(url, {
          method,
          headers: { Authorization: `Bearer ${apiKey}`, ...headers },
          body,
        });
      } catch (err) {
        if (attempt < maxRetries) {
          await sleep(backoffMs(attempt));
          continue;
        }
        throw new SignSpeakError(`Network error during ${step}.`, { step });
      }

      if (res.ok) {
        const text = await res.text();
        return text ? JSON.parse(text) : {};
      }

      if (RETRY_STATUSES.has(res.status) && attempt < maxRetries) {
        const retryAfter = Number(res.headers.get("retry-after"));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.max(retryAfter * 1000, backoffMs(attempt))
          : backoffMs(attempt);
        await sleep(wait);
        continue;
      }

      let code;
      try {
        const errBody = await res.json();
        code = errBody?.error?.code ?? errBody?.code;
      } catch {
        // Non-JSON error body: keep only the status.
      }
      throw new SignSpeakError(`Sign-Speak ${step} failed with HTTP ${res.status}.`, {
        status: res.status,
        code,
        step,
      });
    }
  }

  function backoffMs(attempt) {
    const base = 500 * 2 ** attempt;
    const jitter = Math.random() * 100;
    return Math.min(base + jitter, 10_000);
  }

  async function uploadFile({ bytes, filename, mimeType = "video/mp4" }) {
    const form = new FormData();
    // The API rejects a file sent before the purpose field.
    form.append("purpose", "input");
    form.append("file", new Blob([bytes], { type: mimeType }), filename);
    const file = await request("POST", "/files", { body: form, step: "upload" });
    return file.id;
  }

  async function waitForFile(fileId) {
    const deadline = Date.now() + pollTimeoutMs;
    for (;;) {
      const file = await request("GET", `/files/${encodeURIComponent(fileId)}`, {
        step: "file check",
      });
      if (file.status === "ready") return;
      if (file.status === "rejected" || file.status === "failed") {
        throw new SignSpeakError("The clip was rejected by Sign-Speak.", {
          code: "file_rejected",
          step: "file check",
        });
      }
      if (Date.now() > deadline) {
        throw new SignSpeakError("Timed out waiting for the clip to be processed.", {
          code: "timeout",
          step: "file check",
        });
      }
      await sleep(pollIntervalMs);
    }
  }

  async function startTranslation({ fileId, model = DEFAULT_MODEL, metadata = {} }) {
    const idempotencyKey = randomUUID();
    const body = JSON.stringify({
      model,
      input: { file_id: fileId },
      sign_language: "ase",
      language: "en",
      response_format: "json",
      metadata: { app: "unmute-iris", ...metadata },
    });
    // The same key is reused across retries inside request(), so a retry can't create a second job.
    const job = await request("POST", "/sign/translations", {
      body,
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      step: "translation",
    });
    return job.id;
  }

  async function waitForTranslation(jobId) {
    const deadline = Date.now() + pollTimeoutMs;
    for (;;) {
      const job = await request("GET", `/sign/translations/${encodeURIComponent(jobId)}`, {
        step: "translation check",
      });
      if (job.status === "completed") return job;
      if (FAILED_JOB_STATES.has(job.status)) {
        throw new SignSpeakError("Sign-Speak could not translate this clip.", {
          code: job.error?.code ?? "translation_failed",
          step: "translation check",
        });
      }
      if (Date.now() > deadline) {
        throw new SignSpeakError("Timed out waiting for the translation.", {
          code: "timeout",
          step: "translation check",
        });
      }
      await sleep(pollIntervalMs);
    }
  }

  async function deleteFile(fileId) {
    await request("DELETE", `/files/${encodeURIComponent(fileId)}`, { step: "delete" });
  }

  // Full ASL -> English path for one clip. Always attempts to delete the uploaded clip.
  async function recognizeClip({ bytes, filename, mimeType, model = DEFAULT_MODEL, metadata }) {
    const fileId = await uploadFile({ bytes, filename, mimeType });
    let result;
    let deleted = false;
    try {
      await waitForFile(fileId);
      const jobId = await startTranslation({ fileId, model, metadata });
      const job = await waitForTranslation(jobId);
      result = {
        jobId,
        model,
        text: job.text ?? job.result?.text ?? "",
        confidence: job.confidence ?? job.result?.confidence ?? null,
        segments: job.segments ?? job.result?.segments ?? [],
      };
    } finally {
      try {
        await deleteFile(fileId);
        deleted = true;
      } catch {
        deleted = false;
      }
    }
    return { ...result, clipDeleted: deleted };
  }

  // Text -> signing-avatar video (output side). Not IRIS: this is Sign-Speak's generation model.
  async function startGeneration({ text, model = DEFAULT_GENERATION_MODEL, metadata = {} }) {
    const body = JSON.stringify({
      model,
      input: { text },
      metadata: { app: "unmute-iris", ...metadata },
    });
    const job = await request("POST", "/sign/generations", {
      body,
      headers: { "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      step: "generation",
    });
    return job.id;
  }

  async function waitForGeneration(jobId) {
    const deadline = Date.now() + pollTimeoutMs;
    for (;;) {
      const job = await request("GET", `/sign/generations/${encodeURIComponent(jobId)}`, {
        step: "generation check",
      });
      if (job.status === "completed") return job;
      if (FAILED_JOB_STATES.has(job.status)) {
        throw new SignSpeakError("Sign-Speak could not generate this signing video.", {
          code: job.error?.code ?? "generation_failed",
          step: "generation check",
        });
      }
      if (Date.now() > deadline) {
        throw new SignSpeakError("Timed out waiting for the signing video.", {
          code: "timeout",
          step: "generation check",
        });
      }
      await sleep(pollIntervalMs);
    }
  }

  async function generateSign({ text, model, metadata }) {
    const jobId = await startGeneration({ text, model, metadata });
    const job = await waitForGeneration(jobId);
    // Output field names are not confirmed yet; return the raw job for inspection.
    return { jobId, model: model ?? DEFAULT_GENERATION_MODEL, videoUrl: job.video?.url ?? job.url ?? null, job };
  }

  return {
    uploadFile,
    waitForFile,
    startTranslation,
    waitForTranslation,
    deleteFile,
    recognizeClip,
    startGeneration,
    waitForGeneration,
    generateSign,
  };
}
