// Shared browser code. Holds no API key. Uses only same-origin /api routes.
// Message text is set with textContent, never innerHTML.
import { ICONS } from "/icons.js";

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function getJSON(url) {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export async function postJSON(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

// The bottom tab bar, as in the main app. Only the three screens that exist
// in this build are listed; History and Settings are not built here.
export function tabbarMarkup(active) {
  const tabs = [
    ["home", "home", "Home", "/"],
    ["sign", "hand", "Sign", "/patient.html"],
    ["staff", "speech", "Staff", "/staff.html"],
  ];
  return `
  <nav class="tabbar" aria-label="Main">
    ${tabs
      .map(
        ([key, icon, label, href]) => `
      <a class="tab${key === active ? " is-active" : ""}" href="${href}"${key === active ? ' aria-current="page"' : ""}>
        ${ICONS[icon]}
        <span class="tab-label">${label}</span>
      </a>`
      )
      .join("")}
  </nav>`;
}

export function mountTabbar(active) {
  document.querySelectorAll("[data-tabbar]").forEach((el) => {
    el.innerHTML = tabbarMarkup(active);
  });
}

export async function loadConfig() {
  const { data: config } = await getJSON("/api/config");
  document.querySelectorAll("[data-notice]").forEach((el) => {
    el.textContent = config.notice;
  });
  const isLive = config.mode === "live";
  document.querySelectorAll("[data-mode]").forEach((el) => {
    el.textContent = isLive
      ? "Live: clips are read by Sign-Speak IRIS 5 and deleted after reading."
      : "Demo: sample output only. No video is sent to Sign-Speak.";
  });
  document.querySelectorAll("[data-mode-short], [data-chip]").forEach((el) => {
    el.textContent = isLive ? "Live" : "Demo";
  });
  document.querySelectorAll("[data-mode-dot], [data-chip]").forEach((el) => {
    el.classList.toggle("is-live", isLive);
  });
  return config;
}

const STATUS_TEXT = {
  pending: "Preparing the signing video...",
  demo: "Demo mode: a signing video would play here.",
  ready: null,
  unavailable: "No signing video was returned for this message.",
  failed: "The signing video could not be made. The text above is still valid.",
};

// Render a list of session messages. Existing items are updated in place, so videos are not reloaded.
// Returns the newest sequence number seen from the other side, so callers can show a notice.
export function renderMessages(list, seen, messages, me) {
  for (const m of messages) {
    let li = seen.get(m.seq);
    if (!li) {
      li = document.createElement("li");
      li.className = m.from === me ? "msg mine" : "msg theirs";
      const who = document.createElement("span");
      who.className = "who";
      who.textContent = m.from === me ? "You" : m.from === "staff" ? "Staff" : "Signer";
      const text = document.createElement("p");
      text.className = "msg-text";
      text.textContent = m.text;
      const note = document.createElement("p");
      note.className = "msg-note";
      li.append(who, text, note);
      list.append(li);
      seen.set(m.seq, li);
    }
    const note = li.querySelector(".msg-note");
    const hasVideo = li.querySelector("video");
    if (m.videoUrl && !hasVideo) {
      const video = document.createElement("video");
      video.controls = true;
      video.playsInline = true;
      video.src = m.videoUrl;
      li.append(video);
      note.textContent = "";
    } else if (!m.videoUrl && m.videoStatus && m.from === "staff") {
      note.textContent = STATUS_TEXT[m.videoStatus] ?? "";
    }
  }
  list.scrollTop = list.scrollHeight;
}
