import { loadConfig, getJSON, postJSON, renderMessages, mountTabbar } from "/common.js";

const $ = (id) => document.getElementById(id);
const seen = new Map();
let sessionCode = null;
let pollingStarted = false;
let config = null;

function setReplyStatus(text) {
  $("reply-status").textContent = text;
}

function updateComposer() {
  $("send-reply").disabled = !sessionCode;
  for (const b of document.querySelectorAll(".preset")) b.disabled = !sessionCode;
}

async function pollMessages() {
  if (!sessionCode) return;
  const { ok, status, data } = await getJSON(`/api/sessions/${sessionCode}/messages?after=0`);
  if (!ok && status === 404) {
    setReplyStatus("This session has ended. Start a new one.");
    sessionCode = null;
    $("code").textContent = "No session";
    updateComposer();
    return;
  }
  if (ok) {
    renderMessages($("messages"), seen, data.messages, "staff");
    $("messages-empty").hidden = $("messages").children.length > 0;
  }
}

$("start").addEventListener("click", async () => {
  const { ok, data } = await postJSON("/api/sessions", {});
  if (!ok) {
    setReplyStatus(data.message || "Could not start a session. Please try again.");
    return;
  }
  sessionCode = data.code;
  $("code").textContent = data.code;
  $("start").textContent = "New session";
  $("session-help").textContent = "Give this code to the signer. It ends after two hours without activity.";
  updateComposer();
  setReplyStatus("Session started. Waiting for the signer.");
  if (!pollingStarted) {
    pollingStarted = true;
    pollMessages();
    setInterval(pollMessages, 1500);
  }
});

async function sendReply(text) {
  if (!sessionCode || !text) return;
  const { ok, data } = await postJSON(`/api/sessions/${sessionCode}/messages`, { from: "staff", text });
  if (!ok) {
    setReplyStatus(data.message || "Could not send. Please try again.");
    return;
  }
  setReplyStatus("Sent. Preparing the signing video...");
  $("reply").value = "";
  pollMessages();
}

$("send-reply").addEventListener("click", () => sendReply($("reply").value.trim()));

config = await loadConfig();
mountTabbar("staff");
for (const phrase of config.presets) {
  const b = document.createElement("button");
  b.className = "btn-quiet preset";
  b.textContent = phrase;
  b.addEventListener("click", () => sendReply(phrase));
  $("presets").append(b);
}
updateComposer();
