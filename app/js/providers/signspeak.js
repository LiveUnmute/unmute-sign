// Sign-Speak, IRIS 5 edition. The only engine for both directions.
//
//   Patient signs → text   POST {proxy}/recognize, then GET {proxy}/recognize?id=
//   Staff text → signs     POST {proxy}/produce,   then GET {proxy}/produce?id=
//
// The browser never holds a Sign-Speak key. The Netlify function in
// netlify/functions/sign.js does the vendor calls (IRIS 5 translation with
// iris.5.glance, and generation with slg.3.md) and deletes each uploaded clip
// once its job ends. See that file for the vendor endpoints.
//
// Every step is one short request. This module polls until a job finishes or
// times out, and a transient poll failure does not end the job.
//
// NOT VERIFIED until a live key runs: the generation model, the generated
// video field, and whether the video URL needs authorisation to download.

const DEFAULTS = {
  proxyBase: "/api/sign",
  pollMs: 1200,
  pollTimeoutMs: 60_000,
  requestTimeoutMs: 12_000,
};

export function createSignSpeakProvider(config = {}) {
  const cfg = { ...DEFAULTS, ...config };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function call(method, path, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), cfg.requestTimeoutMs);
    try {
      const res = await fetch(`${cfg.proxyBase}${path}`, {
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      if (res.status === 202 || res.ok) return json || {};
      throw new Error(json?.message || `Sign-Speak proxy ${res.status}`);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Start a job, then poll its status route until it completes, fails, or times out. */
  async function runJob({ startPath, startBody, pollPath, idOf }) {
    const started = await call("POST", startPath, startBody);
    let id = idOf(started);
    if (!id) throw new Error("Sign-Speak: the proxy returned no job id.");

    const deadline = Date.now() + cfg.pollTimeoutMs;
    for (;;) {
      await sleep(cfg.pollMs);
      if (Date.now() > deadline) throw new Error("Sign-Speak: the job did not finish in time.");

      let job;
      try {
        job = await call("GET", `${pollPath}?id=${encodeURIComponent(id)}`);
      } catch {
        continue; // a transient poll failure must not kill the job
      }

      if (job.status === "completed") return job;
      if (job.status === "failed") throw new Error(job.message || "Sign-Speak could not finish this job.");
      // Otherwise pending: the proxy may have moved on to the next id (fileId → fileId~jobId).
      if (job.id) id = job.id;
    }
  }

  return {
    name: "signspeak",
    vendor: "Sign-Speak",

    /**
     * Patient sign → English, IRIS 5.
     *
     * @param {{ blob?: Blob, base64?: string }} opts
     * @returns {Promise<{text:string, confidence:number|null, source:string, uncertain:boolean, words:Array}>}
     */
    async signToText({ blob, base64 } = {}) {
      let payload = base64;
      if (!payload) {
        if (!blob) throw new Error("Sign-Speak: no video supplied.");
        const { blobToBase64 } = await import("../capture.js");
        payload = await blobToBase64(blob);
      }

      const job = await runJob({
        startPath: "/recognize",
        startBody: { payload, mimeType: blob?.type || "video/webm" },
        pollPath: "/recognize",
        idOf: (j) => j.id,
      });

      const text = String(job.text || "").replace(/\s+/g, " ").trim();
      const confidence = typeof job.confidence === "number" ? job.confidence : null;

      return {
        text,
        confidence,
        source: "signspeak",
        // Without a confidence from the vendor we do not claim certainty.
        uncertain: confidence === null ? true : confidence < 0.8,
        words: [],
      };
    },

    /**
     * English → signing video, Sign-Speak generation.
     *
     * @returns {Promise<{videoUrl:string, durationMs:number, source:string}>}
     */
    async textToSign({ text } = {}) {
      if (!text) throw new Error("Sign-Speak: nothing to sign.");

      const job = await runJob({
        startPath: "/produce",
        startBody: { text },
        pollPath: "/produce",
        idOf: (j) => j.id,
      });

      if (!job.videoUrl) throw new Error("Sign-Speak: no video in the generation response.");
      return { videoUrl: job.videoUrl, durationMs: 0, source: "signspeak" };
    },

    /** Cheap readiness check. The proxy answers /status without spending credit. */
    async healthy() {
      try {
        const status = await call("GET", "/status");
        return Boolean(status?.configured);
      } catch {
        return false;
      }
    },

    get meta() {
      return { vendor: "Sign-Speak", model: "iris.5.glance", generationModel: "slg.3.md", mode: "proxy" };
    },
  };
}
