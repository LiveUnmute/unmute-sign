// The sign screen opens the camera, and it never shows a photograph.
//
// This is a behavioural test of the rendered markup in every state the sign
// screen can be in. It checks the guarantees the product depends on:
//
//   · before consent          → a held card, never a photograph
//   · consent granted + armed → <video data-cam>, with or without an engine key
//   · consent declined        → the lens stays shut; the patient can ask again
//   · staff side              → never the patient's camera, never a static image
//   · Sign-Speak not connected → says so, and never shows sample or demo content

import { strict as assert } from "node:assert";
import { renderHome, renderSign, renderHistory, renderSettings } from "./js/screens.js";

let pass = 0;
const ok = (name, fn) => {
  try {
    fn();
    pass++;
    console.log(`PASS  ${name}`);
  } catch (e) {
    console.log(`FAIL  ${name}  — ${e.message}`);
    process.exitCode = 1;
  }
};

const hasCam = (html) => html.includes("data-cam");
const hasStandby = (html) => html.includes("cam-standby");
const hasImage = (html) => /<img\b/i.test(html);
const hasMediaPath = (html) => /media\/|\.jpg/i.test(html);

// Sign-Speak, connected in both directions.
const signSpeakLive = (patch = {}) => ({
  capabilities: {
    signToText: { live: true, provider: "signspeak", vendor: "Sign-Speak" },
    textToSign: { live: true, provider: "signspeak", vendor: "Sign-Speak" },
  },
  ...patch,
});

// Sign-Speak not connected: no key on the server.
const notConnected = (patch = {}) => ({
  capabilities: {
    signToText: { live: false, provider: "unavailable", vendor: null },
    textToSign: { live: false, provider: "unavailable", vendor: null },
  },
  ...patch,
});

ok("boot, no session yet: held card, no photograph", () => {
  const html = renderSign({ mode: "sign", live: null });
  assert.ok(hasStandby(html), "expected the standby card");
  assert.ok(!hasImage(html) && !hasMediaPath(html), "an image was rendered before the session existed");
});

ok("consent phase: held card, no photograph", () => {
  const html = renderSign({ mode: "sign", live: notConnected({ phase: "consent" }), ready: true });
  assert.ok(hasStandby(html));
  assert.ok(!hasImage(html) && !hasMediaPath(html));
});

ok("consent card is shown, and names the patient", () => {
  const html = renderSign({ mode: "sign", live: notConnected({ phase: "consent", consent: "unknown" }), ready: true });
  assert.match(html, /data-consent/);
  assert.match(html, /Patient agrees/);
  assert.match(html, /data-consent-no/);
});

ok("camera armed with Sign-Speak connected: live video element", () => {
  const html = renderSign({
    mode: "sign",
    live: signSpeakLive({ phase: "ready", consent: "granted" }),
    ready: true,
  });
  assert.ok(hasCam(html), "expected <video data-cam>");
  assert.ok(!hasImage(html) && !hasMediaPath(html));
});

ok("recording: live video element", () => {
  const html = renderSign({
    mode: "sign",
    live: signSpeakLive({ phase: "recording", consent: "granted" }),
    ready: true,
  });
  assert.ok(hasCam(html));
});

ok("camera works without a Sign-Speak key: the camera does not depend on the engine", () => {
  const html = renderSign({
    mode: "sign",
    live: notConnected({ phase: "ready", consent: "granted" }),
    ready: true,
  });
  assert.ok(hasCam(html), "the camera flow was gated on the recognition engine");
});

ok("consent declined: the lens stays shut and the patient can ask again", () => {
  const html = renderSign({
    mode: "sign",
    live: notConnected({ phase: "blocked", consent: "declined" }),
    ready: true,
  });
  assert.ok(!hasCam(html), "the camera opened after a decline");
  assert.ok(!hasImage(html) && !hasMediaPath(html), "a picture replaced the camera after a decline");
  assert.match(html, /Capture declined/);
  assert.match(html, /Tap the hand to ask again/);
});

ok("staff side never shows the patient camera or a static image", () => {
  const html = renderSign({
    mode: "speak",
    live: notConnected({ phase: "ready", consent: "granted" }),
    ready: true,
  });
  assert.ok(!hasCam(html), "the patient's camera was rendered on the staff side");
  assert.ok(!hasImage(html), "a static image was rendered on the staff side");
  assert.match(html, /data-avatar-status="unavailable"/);
  assert.match(html, /data-sign-output-mount/);
  assert.match(html, /Sign-Speak output not connected/);
});

ok("staff side with Sign-Speak ready: mount shows the ready state, no caption is invented", () => {
  const html = renderSign({
    mode: "speak",
    caption: "",
    live: signSpeakLive(),
  });
  assert.match(html, /data-avatar-status="ready"/);
  assert.match(html, /data-sign-output-mount/);
  assert.match(html, /Ready for a phrase/);
  assert.match(html, /Sign-Speak will sign staff replies in ASL/);
  assert.ok(!hasImage(html) && !hasMediaPath(html));
});

ok("a pending render keeps the mount and says it is translating", () => {
  const html = renderSign({
    mode: "speak",
    live: signSpeakLive({ signing: { pending: true } }),
  });
  assert.match(html, /data-avatar-status="pending"/);
  assert.match(html, /Translating to ASL/);
  assert.match(html, /data-sign-output-mount/);
  assert.ok(!hasImage(html));
});

ok("a completed Sign-Speak translation displays its generated video", () => {
  const html = renderSign({
    mode: "speak",
    live: signSpeakLive(),
    lastSignedChunk: { id: 1, text: "Where is the lift?", videoUrl: "blob:signspeak-output" },
  });
  assert.match(html, /<video class="stage-media" src="blob:signspeak-output"/);
  assert.doesNotMatch(html, /data-avatar-status=/);
  assert.ok(!hasImage(html));
});

ok("camera blocked: says so, and does not pretend to be on", () => {
  const html = renderSign({
    mode: "sign",
    live: notConnected({ phase: "error", consent: "granted", error: "Camera blocked." }),
    ready: true,
  });
  assert.ok(hasStandby(html));
  assert.ok(!hasCam(html), "a dead camera was rendered as a live one");
  assert.match(html, /Camera blocked/);
});

ok("Sign-Speak not connected: the consent copy says the clip is not sent anywhere", () => {
  const html = renderSign({ mode: "sign", live: notConnected({ phase: "consent" }), ready: true });
  assert.match(html, /Not connected/);
  assert.match(html, /Sign-Speak is not connected, so this clip is not sent anywhere/);
  assert.doesNotMatch(html, /sent to <b>/);
});

ok("Sign-Speak connected: the consent copy names Sign-Speak as the recipient", () => {
  const html = renderSign({ mode: "sign", live: signSpeakLive({ phase: "consent" }), ready: true });
  assert.match(html, /sent to <b>Sign-Speak<\/b>/);
  assert.match(html, /Live/);
});

ok("staff direction labels Sign-Speak output live", () => {
  const html = renderSign({ mode: "speak", live: signSpeakLive() });
  assert.match(html, /<span class="status-chip is-live" title="Sign-Speak · English to ASL output">Live<\/span>/);
});

ok("not connected: the chip says so, not Demo", () => {
  const html = renderSign({ mode: "speak", live: notConnected() });
  assert.match(html, /<span class="status-chip" title="Sign-Speak is not connected[^"]*">Not connected<\/span>/);
  assert.doesNotMatch(html, />Demo</);
});

ok("staff screen shows the live transcript and start/stop control", () => {
  const html = renderSign({
    mode: "speak",
    caption: "Where does it hurt?",
    conversationActive: true,
  });
  assert.match(html, /aria-pressed="true" aria-label="End conversation"/);
  assert.match(html, />Stop<\/span>/);
  assert.match(html, /<p class="caption" data-caption>Where does it hurt\?<\/p>/);
});

ok("speech transcript is escaped before it enters the rendered HTML", () => {
  const html = renderSign({ mode: "speak", caption: '<img src=x onerror="alert(1)">' });
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.doesNotMatch(html, /<img src=x/);
});

ok("Repeat is disabled until a sign exists, then uses the most recent completed segment", () => {
  const disabled = renderSign({ mode: "speak" });
  assert.match(disabled, /data-repeat[^>]*disabled/);

  const html = renderSign({
    mode: "speak",
    live: signSpeakLive({ signing: { videoUrl: "blob:older" } }),
    lastSignedChunk: { id: 2, text: "For two days", videoUrl: "blob:latest" },
  });
  assert.match(html, /src="blob:latest"/);
  assert.doesNotMatch(html, /src="blob:older"/);
  assert.doesNotMatch(html, /data-repeat[^>]*disabled/);
});

ok("home: staff replies signed, patient signing not readable, says so", () => {
  const html = renderHome({
    live: {
      capabilities: {
        signToText: { live: false, provider: "unavailable", vendor: null },
        textToSign: { live: true, provider: "signspeak", vendor: "Sign-Speak" },
      },
    },
  });
  assert.match(html, /Staff replies can be signed in ASL/);
  assert.match(html, /Patient signing cannot be read until Sign-Speak is connected/);
});

ok("home: both directions connected says so", () => {
  const html = renderHome({ live: signSpeakLive() });
  assert.match(html, /Sign-Speak IRIS 5 reads what patients sign/);
});

ok("home: nothing connected says Sign-Speak is not connected, with no sample content", () => {
  const html = renderHome({ live: notConnected() });
  assert.match(html, /Sign-Speak is not connected on this deployment/);
  assert.doesNotMatch(html, /scripted|demo|sample|Sample|visitor|Visitor|Reception|pip--|\+9/i);
});

ok("no screen carries demo, scripted, mock, Signa or sample wording", () => {
  const pages = [
    renderSign({ mode: "sign", live: notConnected({ phase: "consent" }), ready: true }),
    renderSign({ mode: "speak", live: notConnected() }),
    renderHome({ live: notConnected() }),
    renderHistory(),
    renderSettings(),
  ];
  for (const html of pages) {
    assert.doesNotMatch(html, /scripted|mock|signa\b|talksign|demo-chip|Sample|clinic|hospital|ward\b/i);
    assert.doesNotMatch(html, /Visitor|visitor|Reception|Front desk/);
  }
});

console.log(`\n${pass} passed`);
