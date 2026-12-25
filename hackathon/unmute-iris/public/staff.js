import { loadConfig, getJSON, postJSON, renderMessages } from "/common.js";

const $ = (id) => document.getElementById(id);
const seen = new Map();
let sessionCode = null;
let pollingStarted = false;
let config = null;

async function pollMessages() {
  if (!sessionCode) return;
  const { ok, status, data } = await getJSON(`/api/sessions/${sessionCode}/messages?after=0`);
  if (!ok && status === 404) {
    $("reply-status").textContent = "This session has ended. Start a new one.";
    sessionCode = null;
    $("send-reply").disabled = true;
    return;
  }
  if (ok) renderMessages($("messages"), seen, data.messages, "staff");
}

$("start").addEventListener("click", async () => {
  const { ok, data } = await postJSON("/api/sessions", {});
  if (!ok) {
    $("reply-status").textContent = data.message || "Could not start a session. Please try again.";
    return;
  }
  sessionCode = data.code;
  $("code").textContent = data.code;
  $("send-reply").disabled = false;
  $("reply-status").textContent = "Session started. Waiting for the signer.";
  if (!pollingStarted) {
    pollingStarted = true;
    pollMessages();
    setInterval(pollMessages, 1500);
  }
});

async function sendReply(text) {
  if (!sessionCode) return;
  const { ok, data } = await postJSON(`/api/sessions/${sessionCode}/messages`, { from: "staff", text });
  if (!ok) {
    $("reply-status").textContent = data.message || "Could not send. Please try again.";
    return;
  }
  $("reply-status").textContent = "Sent. Preparing the signing video...";
  $("reply").value = "";
  pollMessages();
}

$("send-reply").addEventListener("click", () => sendReply($("reply").value.trim()));

config = await loadConfig();
for (const phrase of config.presets) {
  const b = document.createElement("button");
  b.className = "preset";
  b.textContent = phrase;
  b.addEventListener("click", () => sendReply(phrase));
  $("presets").append(b);
}
