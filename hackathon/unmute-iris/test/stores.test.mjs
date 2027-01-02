import { test } from "node:test";
import assert from "node:assert/strict";
import { createJobStore } from "../src/jobs.js";
import { createRateLimiter } from "../src/ratelimit.js";
import { createSessionStore } from "../src/sessions.js";

test("job store: create, update, read, and expire", () => {
  let t = 0;
  const jobs = createJobStore({ now: () => t, ttlMs: 1000 });
  const id = jobs.create();
  assert.equal(jobs.get(id).status, "queued");
  jobs.update(id, { status: "done", result: { text: "Hello" } });
  assert.deepEqual(jobs.get(id).result, { text: "Hello" });
  t = 2000;
  assert.equal(jobs.get(id), null, "expired jobs are removed");
});

test("job store: caps the number of jobs", () => {
  const jobs = createJobStore({ maxJobs: 2 });
  assert.ok(jobs.create());
  assert.ok(jobs.create());
  assert.equal(jobs.create(), null);
});

test("rate limiter: allows up to the limit, then blocks until the window resets", () => {
  let t = 0;
  const rl = createRateLimiter({ now: () => t });
  assert.equal(rl.hit("k", 2, 60_000).allowed, true);
  assert.equal(rl.hit("k", 2, 60_000).allowed, true);
  const blocked = rl.hit("k", 2, 60_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);
  t = 60_001;
  assert.equal(rl.hit("k", 2, 60_000).allowed, true);
});

test("rate limiter: keys are independent", () => {
  const rl = createRateLimiter({ now: () => 0 });
  rl.hit("a", 1, 60_000);
  assert.equal(rl.hit("a", 1, 60_000).allowed, false);
  assert.equal(rl.hit("b", 1, 60_000).allowed, true);
});

test("session store: codes are 8 unambiguous characters and messages keep order", () => {
  const s = createSessionStore({});
  const code = s.create();
  assert.match(code, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
  const a = s.post(code, { from: "patient", text: "one" });
  const b = s.post(code, { from: "staff", text: "two" });
  assert.ok(b.seq > a.seq);
  assert.deepEqual(s.list(code, a.seq).map((m) => m.text), ["two"]);
});

test("session store: expires idle sessions and caps messages", () => {
  let t = 0;
  const s = createSessionStore({ now: () => t, ttlMs: 1000, maxMessages: 2 });
  const code = s.create();
  s.post(code, { from: "staff", text: "a" });
  s.post(code, { from: "staff", text: "b" });
  s.post(code, { from: "staff", text: "c" });
  assert.deepEqual(s.list(code).map((m) => m.text), ["b", "c"]);
  t = 5000;
  assert.equal(s.get(code), null);
});
