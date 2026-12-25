// Browser code. Holds no API key. Talks only to this server via relative URLs.

const $ = (id) => document.getElementById(id);
let config = null;
let lastForwardable = null;

async function loadConfig() {
  const res = await fetch("/api/config");
  config = await res.json();
  $("notice").textContent = config.notice;
  $("mode").textContent = config.mode === "demo"
    ? "Demo mode: sample output only. No video is sent to Sign-Speak."
    : "Live mode: clips are read by Sign-Speak IRIS 5 and deleted after reading.";
  for (const phrase of config.presets) {
    const b = document.createElement("button");
    b.textContent = phrase;
    b.addEventListener("click", () => { $("reply").value = phrase; sendReply(); });
    $("presets").appendChild(b);
  }
}

function updateRecordButtons() {
  const ok = $("consent").checked;
  $("record").disabled = !ok;
  $("file").disabled = !ok;
}
$("consent").addEventListener("change", updateRecordButtons);

async function sendClip(blob, type) {
  $("status").textContent = "Reading your signing...";
  $("result").hidden = true;
  try {
    const res = await fetch("/api/recognize", {
      method: "POST",
      headers: { "Content-Type": type, "X-Consent": "yes" },
      body: blob,
    });
    const data = await res.json();
    if (!res.ok) {
      $("status").textContent = data.message || "Something went wrong.";
      return;
    }
    $("status").textContent = "";
    $("result").hidden = false;
    lastForwardable = data.forwardable ? data.text : null;
    $("text").textContent = data.text ?? "(not shown)";
    $("forward-note").textContent = data.forwardable
      ? "Check this is what you meant before sending."
      : data.notice;
    $("send-staff").disabled = !data.forwardable;
    $("send-staff").onclick = () => {
      $("reply-status").textContent = `Sent to staff: "${lastForwardable}"`;
    };
  } catch {
    $("status").textContent = "Could not reach the server. Please try again.";
  }
}

$("record").addEventListener("click", async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const type = recorder.mimeType.split(";")[0] || "video/webm";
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

async function sendReply() {
  const text = $("reply").value.trim();
  $("reply-status").textContent = "Preparing signed reply...";
  $("avatar").hidden = true;
  try {
    const res = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    const data = await res.json();
    if (!res.ok) {
      $("reply-status").textContent = data.message;
      return;
    }
    if (data.videoUrl) {
      $("avatar").src = data.videoUrl;
      $("avatar").hidden = false;
      $("reply-status").textContent = "Signed reply ready.";
    } else {
      $("reply-status").textContent = `Demo mode. Would sign: "${data.text}"`;
    }
  } catch {
    $("reply-status").textContent = "Could not reach the server. Please try again.";
  }
}
$("send-reply").addEventListener("click", sendReply);

loadConfig();
