import { loadConfig, getJSON, postJSON, renderMessages, sleep } from "/common.js";

const $ = (id) => document.getElementById(id);
const seen = new Map();
let config = null;
let sessionCode = null;
let pollingStarted = false;
let forwardText = null;

function updateConsentButtons() {
  const ok = $("consent-record").checked && $("consent-terms").checked;
  $("record").disabled = !ok;
  $("file").disabled = !ok;
}
$("consent-record").addEventListener("change", updateConsentButtons);
$("consent-terms").addEventListener("change", updateConsentButtons);

async function pollMessages() {
  if (!sessionCode) return;
  const { ok, status, data } = await getJSON(`/api/sessions/${sessionCode}/messages?after=0`);
  if (!ok && status === 404) {
    $("session-status").textContent = "This session has ended. Ask staff for a new code.";
    sessionCode = null;
    return;
  }
  if (ok) renderMessages($("messages"), seen, data.messages, "patient");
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
  $("session-status").textContent = `Joined session ${code}.`;
  updateSendButton();
  if (!pollingStarted) {
    pollingStarted = true;
    pollMessages();
    setInterval(pollMessages, 1500);
  }
}
$("join").addEventListener("click", join);

function updateSendButton() {
  $("send-staff").disabled = !(sessionCode && forwardText);
}

function showResult(result) {
  $("result").hidden = false;
  $("read-text").textContent = result.text ?? "";
  forwardText = result.forwardable ? result.text : null;
  $("forward-note").textContent = result.forwardable
    ? "Check this is what you meant before sending."
    : result.notice;
  updateSendButton();
}

async function sendClip(blob, type) {
  $("status").textContent = "Reading your signing...";
  $("result").hidden = true;
  forwardText = null;
  updateSendButton();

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
    $("status").textContent = data.message || "Something went wrong.";
    return;
  }

  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    const { data: job } = await getJSON(`/api/jobs/${data.jobId}`);
    if (job.status === "done") {
      $("status").textContent = "";
      showResult(job.result);
      return;
    }
    if (job.status === "failed") {
      $("status").textContent = job.error.message;
      return;
    }
  }
  $("status").textContent = "Still reading. Please try again.";
}

$("record").addEventListener("click", async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const type = (recorder.mimeType || "video/webm").split(";")[0];
      sendClip(new Blob(chunks, { type }), type);
    };
    recorder.start();
    $("status").textContent = "Recording...";
    setTimeout(() => recorder.state !== "inactive" && recorder.stop(), 8000);
  } catch {
    $("status").textContent = "Camera access was refused or is unavailable.";
  }
});

$("file").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (file) sendClip(file, file.type);
});

$("send-staff").addEventListener("click", async () => {
  if (!sessionCode || !forwardText) return;
  const { ok, data } = await postJSON(`/api/sessions/${sessionCode}/messages`, {
    from: "patient",
    text: forwardText,
  });
  $("forward-note").textContent = ok ? "Sent to staff." : data.message || "Could not send. Please try again.";
  if (ok) {
    forwardText = null;
    updateSendButton();
  }
});

config = await loadConfig();
$("eula").href = config.eulaUrl;
$("privacy").href = config.privacyUrl;
