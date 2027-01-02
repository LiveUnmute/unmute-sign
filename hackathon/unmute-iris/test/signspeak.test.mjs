import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient, SignSpeakError } from "../src/signspeak.js";

const BASE = "https://api.example.test/v1";
const KEY = "s8k_sk_TEST_ONLY_not_real";
const noSleep = async () => {};

// Build a fake fetch that serves scripted responses per "METHOD path" key.
// Each script is an array; each call shifts the next response. Requests are recorded.
function fakeApi(script) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const path = url.replace(BASE, "");
    const key = `${init.method} ${path.split("?")[0].replace(/\/files\/[^/]+$/, "/files/:id").replace(/\/sign\/translations\/[^/]+$/, "/sign/translations/:id")}`;
    calls.push({ key, url, init });
    const queue = script[key];
    if (!queue || queue.length === 0) throw new Error(`Unexpected call: ${key}`);
    const next = queue.shift();
    if (next.networkError) throw new TypeError("fetch failed");
    return new Response(next.body === undefined ? "" : JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: next.headers ?? { "content-type": "application/json" },
    });
  };
  return { fetchImpl, calls };
}

const clipArgs = { bytes: new Uint8Array([1, 2, 3]), filename: "clip.mp4", mimeType: "video/mp4" };

test("rejects a non-https base URL", () => {
  assert.throws(() => createClient({ apiKey: KEY, baseUrl: "http://insecure.test/v1" }), SignSpeakError);
});

test("rejects a missing API key", () => {
  assert.throws(() => createClient({ apiKey: "" }), SignSpeakError);
});

test("upload sends purpose before file and uses Bearer auth", async () => {
  const { fetchImpl, calls } = fakeApi({
    "POST /files": [{ status: 201, body: { id: "file_1", status: "processing" } }],
  });
  const client = createClient({ apiKey: KEY, baseUrl: BASE, fetchImpl, sleep: noSleep });
  const id = await client.uploadFile(clipArgs);
  assert.equal(id, "file_1");
  const form = calls[0].init.body;
  const names = [...form.keys()];
  assert.deepEqual(names, ["purpose", "file"]);
  assert.equal(form.get("purpose"), "input");
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${KEY}`);
});

test("recognizeClip runs the full flow with IRIS 5 Glance and deletes the clip", async () => {
  const { fetchImpl, calls } = fakeApi({
    "POST /files": [{ status: 201, body: { id: "file_1", status: "processing" } }],
    "GET /files/:id": [{ body: { id: "file_1", status: "ready" } }],
    "POST /sign/translations": [{ status: 202, body: { id: "slrtx_1", status: "queued" } }],
    "GET /sign/translations/:id": [
      { body: { id: "slrtx_1", status: "in_progress" } },
      {
        body: {
          id: "slrtx_1",
          status: "completed",
          text: "I have a question",
          confidence: 0.91,
          segments: [{ id: "s1", start: 0, end: 2, text: "I have a question" }],
        },
      },
    ],
    "DELETE /files/:id": [{ status: 200, body: { deleted: true } }],
  });
  const client = createClient({ apiKey: KEY, baseUrl: BASE, fetchImpl, sleep: noSleep, pollIntervalMs: 0 });
  const out = await client.recognizeClip(clipArgs);

  assert.equal(out.text, "I have a question");
  assert.equal(out.confidence, 0.91);
  assert.equal(out.model, "iris.5.glance");
  assert.equal(out.clipDeleted, true);

  const createCall = calls.find((c) => c.key === "POST /sign/translations");
  const body = JSON.parse(createCall.init.body);
  assert.equal(body.model, "iris.5.glance");
  assert.equal(body.input.file_id, "file_1");
  assert.ok(createCall.init.headers["Idempotency-Key"], "create call must carry an Idempotency-Key");

  // The clip must be deleted after the translation has been read.
  const keys = calls.map((c) => c.key);
  assert.equal(keys.at(-1), "DELETE /files/:id");
});

test("retries a 429 with Retry-After, then succeeds", async () => {
  const waits = [];
  const { fetchImpl } = fakeApi({
    "GET /files/:id": [
      { status: 429, body: { error: { code: "rate_limited" } }, headers: { "content-type": "application/json", "retry-after": "2" } },
      { body: { id: "file_1", status: "ready" } },
    ],
  });
  const client = createClient({
    apiKey: KEY,
    baseUrl: BASE,
    fetchImpl,
    sleep: async (ms) => waits.push(ms),
  });
  await client.waitForFile("file_1");
  assert.ok(waits.some((ms) => ms >= 2000), "should wait at least Retry-After seconds");
});

test("an Idempotency-Key is reused across retries of the same create call", async () => {
  const keys = [];
  const fetchImpl = async (url, init) => {
    keys.push(init.headers["Idempotency-Key"]);
    if (keys.length === 1) {
      return new Response(JSON.stringify({ error: { code: "server" } }), { status: 503 });
    }
    return new Response(JSON.stringify({ id: "slrtx_9", status: "queued" }), { status: 202 });
  };
  const client = createClient({ apiKey: KEY, baseUrl: BASE, fetchImpl, sleep: noSleep });
  const id = await client.startTranslation({ fileId: "file_1" });
  assert.equal(id, "slrtx_9");
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});

test("deletes the clip even when the translation fails, and reports the failure", async () => {
  const { fetchImpl, calls } = fakeApi({
    "POST /files": [{ status: 201, body: { id: "file_2", status: "processing" } }],
    "GET /files/:id": [{ body: { id: "file_2", status: "ready" } }],
    "POST /sign/translations": [{ status: 202, body: { id: "slrtx_2", status: "queued" } }],
    "GET /sign/translations/:id": [{ body: { id: "slrtx_2", status: "failed", error: { code: "unreadable_video" } } }],
    "DELETE /files/:id": [{ status: 200, body: { deleted: true } }],
  });
  const client = createClient({ apiKey: KEY, baseUrl: BASE, fetchImpl, sleep: noSleep, pollIntervalMs: 0 });
  await assert.rejects(client.recognizeClip(clipArgs), (err) => {
    assert.ok(err instanceof SignSpeakError);
    assert.equal(err.code, "unreadable_video");
    return true;
  });
  assert.equal(calls.at(-1).key, "DELETE /files/:id");
});

test("error messages never contain the API key", async () => {
  const { fetchImpl } = fakeApi({
    "GET /files/:id": [{ status: 401, body: { error: { code: "unauthorized" } } }],
  });
  const client = createClient({ apiKey: KEY, baseUrl: BASE, fetchImpl, sleep: noSleep });
  await assert.rejects(client.waitForFile("file_x"), (err) => {
    assert.equal(err.status, 401);
    assert.equal(err.code, "unauthorized");
    assert.ok(!err.message.includes(KEY));
    return true;
  });
});
