import { loadConfig, getJSON, postJSON, renderMessages, sleep, mountTabbar } from "/common.js";
import { ICONS } from "/icons.js";

const $ = (id) => document.getElementById(id);
const seen = new Map();

let config = null;
let sessionCode = null;
let pollingStarted = false;
let baselined = false;
let lastStaffSeq = 0;
let consented = false;     // the patient agreed on this page
let phase = "join";        // join | consent | declined | ready | recording | sending | confirm
let forwardText = null;
let recorder = null;
let stream = null;

// ---- one place that draws the screen for each state ------------------------

const STANDBY = {
  join: { icon: "camera", title: "Join a session", body: "Ask staff for a session code." },
  consent: { icon: "camera", title: "Camera off", body: "The patient agrees before the lens opens." },
  declined: { icon: "lock", title: "Capture declined", body: "No recording without consent. Tap the hand to try again." },
  ready: { icon: "camera", title: "Camera off", body: "Tap the hand to film the patient for 8 seconds." },
  sending: { icon: "lock", title: "Reading signs", body: "This takes a moment." },
  confirm: { icon: "camera", title: "Check the words", body: "Check what we read before it goes to staff." },
};

const KICKER = {
  join: "Join a session",
  consent: "Before we capture",
  declined: "Patient signs",
  ready: "Patient signs",
  recording: "Recording",
  sending: "Reading signs",
  confirm: "Patient confirms",
};

function show() {
  const p = phase;
  const recording = p === "recording";

  $("kicker").textContent = KICKER[p];
  $("join-block").hidden = p !== "join";
  $("consent").hidden = p !== "consent";
  $("confirm").hidden = p !== "confirm";
  $("caption").hidden = p === "confirm";

  const std = STANDBY[p] ?? STANDBY.ready;
  $("standby-icon").innerHTML = std.icon === "lock" ? ICONS.lock : ICONS.camera;
  $("standby-title").textContent = std.title;
  $("standby-body").textContent = std.body;
  // The consent and join sheets are tall; the standby text would sit under them, so the card steps aside.
  $("standby").hidden = recording || p === "consent" || p === "join" || p === "confirm";
  $("cam").hidden = !recording;
  document.querySelector(".screen").classList.toggle("is-recording", recording);
  document.querySelector(".stage").dataset.dim = p === "confirm" ? "on" : "";

  const rec = $("record");
  rec.innerHTML = ICONS.hand;
  rec.classList.toggle("is-live", recording);
  rec.setAttribute("aria-label", recording ? "Stop recording" : "Patient signs");
  $("record-label").textContent = recording ? "Stop" : "Sign";
  rec.disabled = !sessionCode || p === "sending" || p === "confirm" || p === "join";

  $("show-messages").innerHTML = ICONS.speech;
  $("show-messages").disabled = !sessionCode;
  $("file").disabled = !sessionCode || !consented || p === "sending" || p === "confirm" || recording;
  $("upload-label").hidden = p === "join" || p === "consent" || p === "confirm";

  updateSendButton();
}

function setStatus(text) {
  $("status").textContent = text;
}

// ---- session ----------------------------------------------------------------

async function pollMessages() {
  if (!sessionCode) return;
  const { ok, status, data } = await getJSON(`/api/sessions/${sessionCode}/messages?after=0`);
  if (!ok && status === 404) {
    $("session-status").textContent = "This session has ended. Ask staff for a new code.";
    sessionCode = null;
    phase = "join";
    show();
    return;
  }
  if (!ok) return;

  renderMessages($("messages"), seen, data.messages, "patient");
  $("messages-empty").hidden = $("messages").children.length > 0;

  const fresh = data.messages.filter((m) => m.from === "staff" && m.seq > lastStaffSeq);
  if (fresh.length) {
    lastStaffSeq = Math.max(...fresh.map((m) => m.seq));
    // The first poll after joining only sets the baseline, so old messages do not raise a notice.
    if (baselined && $("messages-panel").hidden) {
      setStatus("New message from staff. Tap Speak to read it.");
    }
  }
  baselined = true;
}

async function join() {
  const code = $("code").value.trim().toUpperCase();
  if (!code) return;
  const { ok } = await getJSON(`/api/sessions/${encodeURIComponent(code)}/messages?after=0`);
  if (!ok) {
    $("session-status").textContent = "No session with that code. Check the code and try again.";
    return;
  }
  sessionCode = code;
  $("session-status").textContent = "";
  phase = consented ? "ready" : "consent";
  show();
  if (!pollingStarted) {
    pollingStarted = true;
    pollMessages();
    setInterval(pollMessages, 1500);
  }
}

$("join").addEventListener("click", join);
$("code").addEventListener("keydown", (e) => e.key === "Enter" && join());

// ---- consent ------------------------------------------------------------------

$("consent-yes").addEventListener("click", () => {
  consented = true;
  phase = "ready";
  setStatus("");
  show();
});

$("consent-no").addEventListener("click", () => {
  consented = false;
  phase = "declined";
  show();
});

// ---- recording and reading ------------------------------------------------------

function updateSendButton() {
  $("send-staff").disabled = !(sessionCode && forwardText);
}

function showResult(result) {
  $("read-text").textContent = result.text ?? "";
  forwardText = result.forwardable ? result.text : null;
  $("forward-note").textContent = result.forwardable
    ? "Check this is what you meant before sending."
    : result.notice;
  phase = "confirm";
  show();
  updateSendButton();
}

async function sendClip(blob, type) {
  phase = "sending";
  forwardText = null;
  setStatus("");
  show();

  const res = await fetch("/api/recognize", {
    method: "POST",
    headers: {
      "Content-Type": type,
      "X-Consent": "yes",
      "X-Consent-Version": config.consentVersion,
    },
    body: blob,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    phase = "ready";
    setStatus(data.message || "Something went wrong.");
    show();
    return;
  }

  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    const { data: job } = await getJSON(`/api/jobs/${data.jobId}`);
    if (job.status === "done") {
      showResult(job.result);
      return;
    }
    if (job.status === "failed") {
      phase = "ready";
      setStatus(job.error.message);
      show();
      return;
    }
  }
  phase = "ready";
  setStatus("Still reading. Please try again.");
  show();
}

async function startRecording() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
  } catch {
    phase = "ready";
    setStatus("Camera access was refused or is unavailable.");
    show();
    return;
  }

  const cam = $("cam");
  cam.srcObject = stream;
  const chunks = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    cam.srcObject = null;
    stream = null;
    const type = (recorder.mimeType || "video/webm").split(";")[0];
    sendClip(new Blob(chunks, { type }), type);
  };

  phase = "recording";
  setStatus("Recording...");
  show();
  recorder.start();
  setTimeout(() => recorder && recorder.state !== "inactive" && recorder.stop(), 8000);
}

$("record").addEventListener("click", () => {
  if (phase === "recording") {
    if (recorder && recorder.state !== "inactive") recorder.stop();
    return;
  }
  if (!sessionCode) return;
  if (!consented) {
    phase = "consent";
    show();
    return;
  }
  startRecording();
});

$("file").addEventListener("change", (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (file && consented) sendClip(file, file.type);
});

$("again").addEventListener("click", () => {
  forwardText = null;
  setStatus("");
  phase = "ready";
  show();
});

$("send-staff").addEventListener("click", async () => {
  if (!sessionCode || !forwardText) return;
  const { ok, data } = await postJSON(`/api/sessions/${sessionCode}/messages`, {
    from: "patient",
    text: forwardText,
  });
  if (ok) {
    forwardText = null;
    phase = "ready";
    setStatus("Sent to staff.");
    show();
  } else {
    $("forward-note").textContent = data.message || "Could not send. Please try again.";
    updateSendButton();
  }
});

// ---- staff messages panel (the Speak control) -------------------------------

function syncPanelHeight() {
  // Keep the panel above the controls, whatever the sheet's height is.
  $("messages-panel").style.bottom = `${document.querySelector(".sheet").offsetHeight}px`;
}

$("show-messages").addEventListener("click", () => {
  const panel = $("messages-panel");
  const open = panel.hidden;
  panel.hidden = !open;
  if (open) syncPanelHeight();
  $("show-messages").setAttribute("aria-pressed", String(open));
  $("dir-speak").classList.toggle("is-on", open);
  if (open) setStatus("");
});

window.addEventListener("resize", () => {
  if (!$("messages-panel").hidden) syncPanelHeight();
});

// ---- start up -----------------------------------------------------------------

config = await loadConfig();
$("eula").href = config.eulaUrl;
$("privacy").href = config.privacyUrl;
mountTabbar("sign");
show();
