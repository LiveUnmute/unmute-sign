// Contract tests for the Sign-Speak proxy (IRIS 5 recognition, slg.3.md
// generation). The vendor is mocked, so no live key or network access is used.

import { strict as assert } from "node:assert";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { handler, _internal } = require("./netlify/functions/sign.js");

let pass = 0;
const ok = async (name, run) => {
  try {
    await run();
    pass += 1;
    console.log(`PASS  ${name}`);
  } catch (error) {
    console.error(`FAIL  ${name}  — ${error?.stack || error}`);
    process.exitCode = 1;
  }
};

const KEY = "test_key_not_real";
const previousFetch = globalThis.fetch;
const previousKey = process.env.SIGNSPEAK_KEY;

let calls = [];
let fileStates = [];   // successive statuses returned by GET /v1/files/{id}
let jobStates = [];    // successive statuses returned by GET /v1/sign/translations/{id}
let genStates = [];    // successive statuses returned by GET /v1/sign/generations/{id}
let deleteOk = true;

function mockVendor() {
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const method = (init.method || "GET").toUpperCase();
    calls.push({ url: u, method, headers: init.headers || {}, body: init.body });

    if (!u.startsWith("https://api.sign-speak.com/v1/")) throw new Error(`Unexpected URL ${u}`);
    const path = u.slice("https://api.sign-speak.com/v1".length);

    if (method === "POST" && path === "/files") return Response.json({ id: "file_1" });
    if (method === "GET" && path === "/files/file_1") {
      return Response.json({ id: "file_1", status: fileStates.shift() || "ready" });
    }
    if (method === "POST" && path === "/sign/translations") return Response.json({ id: "slrtx_1" }, { status: 202 });
    if (method === "GET" && path === "/sign/translations/slrtx_1") {
      const s = jobStates.shift() || "completed";
      return Response.json(s === "completed" ? { id: "slrtx_1", status: s, text: " I have an appointment at ten " } : { id: "slrtx_1", status: s });
    }
    if (method === "DELETE" && path === "/files/file_1") {
      return deleteOk ? Response.json({ deleted: true }) : new Response("nope", { status: 500 });
    }
    if (method === "POST" && path === "/sign/generations") return Response.json({ id: "gen_1" }, { status: 202 });
    if (method === "GET" && path === "/sign/generations/gen_1") {
      const s = genStates.shift() || "completed";
      return Response.json(s === "completed" ? { id: "gen_1", status: s, video: { url: "https://cdn.sign-speak.com/gen_1.mp4" } } : { id: "gen_1", status: s });
    }
    return new Response("not mocked", { status: 404 });
  };
}

const call = (event) => handler({ headers: { "x-nf-client-connection-ip": "192.0.2.50" }, ...event });
const parse = (res) => JSON.parse(res.body);
const b64 = (s) => Buffer.from(s).toString("base64");

try {
  process.env.SIGNSPEAK_KEY = KEY;

  await ok("recognition: upload, wait for the file, start IRIS 5, poll, then delete the clip", async () => {
    calls = [];
    fileStates = ["processing", "ready"];
    jobStates = ["processing", "completed"];
    mockVendor();

    const start = await call({ httpMethod: "POST", path: "/api/sign/recognize", body: JSON.stringify({ payload: b64("fake-webm"), mimeType: "video/webm" }) });
    assert.equal(start.statusCode, 202);
    assert.equal(parse(start).id, "file_1");

    // Upload must carry purpose before file, and the key must be sent as a bearer token.
    const upload = calls.find((c) => c.method === "POST" && c.url.endsWith("/files"));
    assert.ok(upload.headers.Authorization === `Bearer ${KEY}`, "bearer key");
    const fields = [...upload.body.keys()];
    assert.deepEqual(fields, ["purpose", "file"]);

    const waiting = await call({ httpMethod: "GET", path: "/api/sign/recognize", queryStringParameters: { id: "file_1" } });
    assert.equal(waiting.statusCode, 202);
    assert.equal(parse(waiting).status, "pending");

    const started = await call({ httpMethod: "GET", path: "/api/sign/recognize", queryStringParameters: { id: "file_1" } });
    assert.equal(started.statusCode, 202);
    assert.equal(parse(started).id, "file_1~slrtx_1");

    const job = calls.find((c) => c.method === "POST" && c.url.endsWith("/sign/translations"));
    const sent = JSON.parse(job.body);
    assert.equal(sent.model, "iris.5.glance");
    assert.deepEqual(sent.input, { file_id: "file_1" });
    assert.ok(job.headers["Idempotency-Key"], "idempotency key on the job");

    const pending = await call({ httpMethod: "GET", path: "/api/sign/recognize", queryStringParameters: { id: "file_1~slrtx_1" } });
    assert.equal(pending.statusCode, 202);

    const done = await call({ httpMethod: "GET", path: "/api/sign/recognize", queryStringParameters: { id: "file_1~slrtx_1" } });
    assert.equal(done.statusCode, 200);
    const result = parse(done);
    assert.equal(result.status, "completed");
    assert.equal(result.text, "I have an appointment at ten");
    assert.equal(result.clipDeleted, true);
    assert.ok(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/files/file_1")), "clip deleted");
  });

  await ok("recognition: a rejected clip is deleted and reported as failed", async () => {
    calls = [];
    fileStates = ["rejected"];
    mockVendor();
    const res = await call({ httpMethod: "GET", path: "/api/sign/recognize", queryStringParameters: { id: "file_1" } });
    const body = parse(res);
    assert.equal(body.status, "failed");
    assert.equal(body.code, "clip_rejected");
    assert.ok(calls.some((c) => c.method === "DELETE"), "clip deleted after rejection");
  });

  await ok("recognition: a failed job still deletes the clip, and a failed delete is reported", async () => {
    calls = [];
    fileStates = ["ready"];
    jobStates = ["failed"];
    deleteOk = false;
    mockVendor();
    await call({ httpMethod: "GET", path: "/api/sign/recognize", queryStringParameters: { id: "file_1" } });
    const res = await call({ httpMethod: "GET", path: "/api/sign/recognize", queryStringParameters: { id: "file_1~slrtx_1" } });
    const body = parse(res);
    assert.equal(body.status, "failed");
    assert.equal(body.clipDeleted, false);
    deleteOk = true;
  });

  await ok("generation: staff text starts slg.3.md and returns a video URL when complete", async () => {
    calls = [];
    genStates = ["processing", "completed"];
    mockVendor();
    const start = await call({ httpMethod: "POST", path: "/api/sign/produce", body: JSON.stringify({ text: "Your appointment is at ten." }) });
    assert.equal(start.statusCode, 202);
    assert.equal(parse(start).id, "gen_1");
    const gen = calls.find((c) => c.method === "POST" && c.url.endsWith("/sign/generations"));
    assert.equal(JSON.parse(gen.body).model, "slg.3.md");
    assert.deepEqual(JSON.parse(gen.body).input, { text: "Your appointment is at ten." });

    const wait = await call({ httpMethod: "GET", path: "/api/sign/produce", queryStringParameters: { id: "gen_1" } });
    assert.equal(wait.statusCode, 202);
    const done = await call({ httpMethod: "GET", path: "/api/sign/produce", queryStringParameters: { id: "gen_1" } });
    assert.equal(parse(done).videoUrl, "https://cdn.sign-speak.com/gen_1.mp4");
  });

  await ok("refuses routes it does not forward, oversized text, bad ids and a missing key", async () => {
    mockVendor();
    const other = await call({ httpMethod: "POST", path: "/api/sign/translate", body: "{}" });
    assert.equal(other.statusCode, 403);

    const long = await call({ httpMethod: "POST", path: "/api/sign/produce", body: JSON.stringify({ text: "x".repeat(501) }) });
    assert.equal(long.statusCode, 400, "replies over 500 characters are refused before the vendor");
    assert.equal(parse(long).error, "text_too_long");

    const huge = await call({ httpMethod: "POST", path: "/api/sign/produce", body: JSON.stringify({ text: "x".repeat(5000) }) });
    assert.equal(huge.statusCode, 413, "bodies over the route limit are refused before parsing");

    const badId = await call({ httpMethod: "GET", path: "/api/sign/recognize", queryStringParameters: { id: "../../etc" } });
    assert.equal(badId.statusCode, 400);

    delete process.env.SIGNSPEAK_KEY;
    const nokey = await call({ httpMethod: "POST", path: "/api/sign/produce", body: JSON.stringify({ text: "Hello" }) });
    assert.equal(nokey.statusCode, 503);
    process.env.SIGNSPEAK_KEY = KEY;
  });

  await ok("status is answered locally, reports IRIS 5, and never reveals the key", async () => {
    calls = [];
    mockVendor();
    const res = await call({ httpMethod: "GET", path: "/api/sign/status" });
    const body = parse(res);
    assert.equal(body.configured, true);
    assert.equal(body.model, "iris.5.glance");
    assert.equal(calls.length, 0, "status makes no vendor call");
    assert.ok(!res.body.includes(KEY));
  });

  await ok("the recognition model is fixed to IRIS 5", async () => {
    assert.equal(_internal.RECOGNITION_MODEL, "iris.5.glance");
  });
} finally {
  globalThis.fetch = previousFetch;
  if (previousKey === undefined) delete process.env.SIGNSPEAK_KEY;
  else process.env.SIGNSPEAK_KEY = previousKey;
}

console.log(`\n${pass} passed`);
