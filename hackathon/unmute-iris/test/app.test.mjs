import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createApp, CONSENT_VERSION } from "../src/app.js";
import { checkScope, SCOPE_NOTICE } from "../src/guard.js";

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, "..", "public");
const video = Buffer.from("fake-video-bytes");
const consentHeaders = { "X-Consent": "yes", "X-Consent-Version": CONSENT_VERSION };

function fakeClient({ recognizeText = "Thank you", videoUrl = "https://cdn.example.test/v.mp4", fail = false } = {}) {
  const calls = [];
  return {
    calls,
    async recognizeClip(args) {
      calls.push({ fn: "recognizeClip", args });
      if (fail) throw new Error("boom");
      return { jobId: "j1", model: args.model, text: recognizeText, confidence: 0.9, segments: [], clipDeleted: true };
    },
    async generateSign(args) {
      calls.push({ fn: "generateSign", args });
      if (fail) throw new Error("boom");
      return { jobId: "g1", model: "slg.3.md", videoUrl, job: {} };
    },
  };
}

async function start(opts = {}) {
  const server = http.createServer(createApp({ publicDir, demoDelayMs: 0, ...opts }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

async function recordAndWait(base, bytes = video, type = "video/mp4") {
  const started = await fetch(`${base}/api/recognize`, {
    method: "POST",
    headers: { "Content-Type": type, ...consentHeaders },
    body: bytes,
  });
  assert.equal(started.status, 202);
  const { jobId } = await started.json();
  for (let i = 0; i < 50; i++) {
    const job = await (await fetch(`${base}/api/jobs/${jobId}`)).json();
    if (job.status === "done" || job.status === "failed") return job;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("job did not finish");
}

async function newSession(base) {
  const res = await fetch(`${base}/api/sessions`, { method: "POST" });
  assert.equal(res.status, 201);
  return (await res.json()).code;
}

async function post(base, path, body) {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function waitForMessage(base, code, pred) {
  for (let i = 0; i < 100; i++) {
    const { messages } = await (await fetch(`${base}/api/sessions/${code}/messages?after=0`)).json();
    const found = messages.find(pred);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("message not seen");
}

// ---- scope guard ----

test("scope guard allows reception text and blocks clinical text", () => {
  assert.equal(checkScope("Would you like a human interpreter?").ok, true);
  assert.equal(checkScope("I have chest pain").reason, "clinical");
  assert.equal(checkScope("What dose should I take?").reason, "clinical");
  assert.equal(checkScope("   ").reason, "empty");
  assert.equal(checkScope("a".repeat(161)).reason, "too_long");
});

// ---- config, health, static ----

test("config and health expose no secrets and carry the consent version and links", async () => {
  const { server, base } = await start({ mode: "demo" });
  try {
    const cfgText = await (await fetch(`${base}/api/config`)).text();
    const cfg = JSON.parse(cfgText);
    assert.equal(cfg.mode, "demo");
    assert.equal(cfg.notice, SCOPE_NOTICE);
    assert.equal(cfg.consentVersion, CONSENT_VERSION);
    assert.match(cfg.eulaUrl, /^https:\/\//);
    assert.ok(!/s8k_|secret|api[_-]?key/i.test(cfgText));

    const health = await (await fetch(`${base}/api/health`)).json();
    assert.deepEqual(health, { ok: true, mode: "demo" });
  } finally {
    server.close();
  }
});

test("static pages are served with security headers and traversal is blocked", async () => {
  const { server, base } = await start({ mode: "demo" });
  try {
    for (const path of ["/", "/patient.html", "/staff.html", "/common.js"]) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 200, path);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.match(res.headers.get("content-security-policy"), /default-src 'self'/);
    }
    const traversal = await fetch(`${base}/..%2Fpackage.json`);
    assert.equal(traversal.status, 404);
  } finally {
    server.close();
  }
});

// ---- signer: consent, type, size, jobs ----

test("recognize needs both consent values, a video type, and a size under the limit", async () => {
  const { server, base } = await start({ mode: "demo", maxVideoBytes: 100 });
  try {
    const noConsent = await fetch(`${base}/api/recognize`, { method: "POST", headers: { "Content-Type": "video/mp4" }, body: video });
    assert.equal(noConsent.status, 400);

    const oldVersion = await fetch(`${base}/api/recognize`, {
      method: "POST",
      headers: { "Content-Type": "video/mp4", "X-Consent": "yes", "X-Consent-Version": "old" },
      body: video,
    });
    assert.equal(oldVersion.status, 400);

    const wrongType = await fetch(`${base}/api/recognize`, { method: "POST", headers: { "Content-Type": "image/png", ...consentHeaders }, body: video });
    assert.equal(wrongType.status, 415);

    const tooBig = await fetch(`${base}/api/recognize`, { method: "POST", headers: { "Content-Type": "video/mp4", ...consentHeaders }, body: Buffer.alloc(200) });
    assert.equal(tooBig.status, 413);
  } finally {
    server.close();
  }
});

test("demo recognition returns sample output as a job, without calling Sign-Speak", async () => {
  const client = fakeClient();
  const { server, base } = await start({ mode: "demo", client });
  try {
    const job = await recordAndWait(base);
    assert.equal(job.status, "done");
    assert.equal(job.result.mode, "demo");
    assert.equal(job.result.forwardable, true);
    assert.equal(client.calls.length, 0);
  } finally {
    server.close();
  }
});

test("live recognition: the signer sees their words, but clinical words are not forwardable", async () => {
  const client = fakeClient({ recognizeText: "I have chest pain" });
  const { server, base } = await start({ mode: "live", client });
  try {
    const job = await recordAndWait(base, video, "video/webm");
    assert.equal(job.status, "done");
    assert.equal(job.result.text, "I have chest pain");
    assert.equal(job.result.forwardable, false);
    assert.equal(client.calls[0].args.model, "iris.5.glance");
    assert.equal(client.calls[0].args.mimeType, "video/webm");
  } finally {
    server.close();
  }
});

test("live recognition failure is reported as a plain message, with no internal detail", async () => {
  const client = fakeClient({ fail: true });
  const { server, base } = await start({ mode: "live", client });
  try {
    const job = await recordAndWait(base);
    assert.equal(job.status, "failed");
    assert.ok(!JSON.stringify(job).includes("boom"));
  } finally {
    server.close();
  }
});

test("unknown or expired job ids return 404", async () => {
  const { server, base } = await start({ mode: "demo" });
  try {
    const res = await fetch(`${base}/api/jobs/00000000-0000-4000-8000-000000000000`);
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

// ---- sessions: two devices ----

test("a session carries a patient message to staff, and a staff reply to the patient", async () => {
  const { server, base } = await start({ mode: "demo" });
  try {
    const code = await newSession(base);
    assert.match(code, /^[A-Z2-9]{8}$/);

    const fromPatient = await post(base, `/api/sessions/${code}/messages`, { from: "patient", text: "I have an appointment at ten" });
    assert.equal(fromPatient.status, 201);

    const staffView = await waitForMessage(base, code, (m) => m.from === "patient");
    assert.equal(staffView.text, "I have an appointment at ten");

    const fromStaff = await post(base, `/api/sessions/${code}/messages`, { from: "staff", text: "Please wait, someone will be with you shortly." });
    assert.equal(fromStaff.status, 201);
    const patientView = await waitForMessage(base, code, (m) => m.from === "staff" && m.videoStatus === "demo");
    assert.equal(patientView.videoStatus, "demo");
  } finally {
    server.close();
  }
});

test("clinical text is refused by the session route for both sides", async () => {
  const client = fakeClient();
  const { server, base } = await start({ mode: "live", client });
  try {
    const code = await newSession(base);
    const patientRes = await post(base, `/api/sessions/${code}/messages`, { from: "patient", text: "my chest hurts" });
    assert.equal(patientRes.status, 422);
    const staffRes = await post(base, `/api/sessions/${code}/messages`, { from: "staff", text: "Your test results show a diagnosis" });
    assert.equal(staffRes.status, 422);
    assert.equal(client.calls.length, 0, "no signing request for refused text");
  } finally {
    server.close();
  }
});

test("live staff reply: the signing video URL appears on the message once generated", async () => {
  const client = fakeClient();
  const { server, base } = await start({ mode: "live", client });
  try {
    const code = await newSession(base);
    const res = await post(base, `/api/sessions/${code}/messages`, { from: "staff", text: "Would you like a human interpreter?" });
    const { message } = await res.json();
    assert.equal(message.videoStatus, "pending");

    const done = await waitForMessage(base, code, (m) => m.seq === message.seq && m.videoUrl);
    assert.equal(done.videoUrl, "https://cdn.example.test/v.mp4");
    assert.equal(done.videoStatus, "ready");
    assert.equal(client.calls[0].fn, "generateSign");
  } finally {
    server.close();
  }
});

test("a failed signing request is reported on the message without internal detail", async () => {
  const client = fakeClient({ fail: true });
  const { server, base } = await start({ mode: "live", client });
  try {
    const code = await newSession(base);
    const res = await post(base, `/api/sessions/${code}/messages`, { from: "staff", text: "Thank you for waiting." });
    const { message } = await res.json();
    const done = await waitForMessage(base, code, (m) => m.seq === message.seq && m.videoStatus === "failed");
    assert.equal(done.videoUrl, null);
    assert.ok(!JSON.stringify(done).includes("boom"));
  } finally {
    server.close();
  }
});

test("unknown session codes return 404, and bad senders return 400", async () => {
  const { server, base } = await start({ mode: "demo" });
  try {
    const missing = await fetch(`${base}/api/sessions/ZZZZZZZZ/messages?after=0`);
    assert.equal(missing.status, 404);
    const code = await newSession(base);
    const badSender = await post(base, `/api/sessions/${code}/messages`, { from: "visitor", text: "Hello" });
    assert.equal(badSender.status, 400);
  } finally {
    server.close();
  }
});

// ---- rate limits ----

test("recognition is rate limited per client", async () => {
  const { server, base } = await start({ mode: "demo", limits: { recognizePerMinute: 2, messagesPerMinute: 60, sessionsPerMinute: 20 } });
  try {
    await recordAndWait(base);
    await recordAndWait(base);
    const third = await fetch(`${base}/api/recognize`, {
      method: "POST",
      headers: { "Content-Type": "video/mp4", ...consentHeaders },
      body: video,
    });
    assert.equal(third.status, 429);
    assert.ok(Number(third.headers.get("retry-after")) >= 1);
  } finally {
    server.close();
  }
});

test("creating sessions is rate limited", async () => {
  const { server, base } = await start({ mode: "demo", limits: { recognizePerMinute: 10, messagesPerMinute: 60, sessionsPerMinute: 1 } });
  try {
    assert.equal((await fetch(`${base}/api/sessions`, { method: "POST" })).status, 201);
    assert.equal((await fetch(`${base}/api/sessions`, { method: "POST" })).status, 429);
  } finally {
    server.close();
  }
});

test("createApp refuses live mode without a client", () => {
  assert.throws(() => createApp({ mode: "live", publicDir }), /needs a Sign-Speak client/);
});
