// Runtime configuration.
//
// ── The rule this file exists to enforce ─────────────────────────────────
// The app is static files on Netlify. A Sign-Speak key is a secret, so it lives
// only in the server environment (SIGNSPEAK_KEY, read by
// netlify/functions/sign.js). Nothing in this file may be a key.
//
// ── What this file is NOT ────────────────────────────────────────────────
// It does not switch the app to sample content. With no server key the app
// reports that Sign-Speak is not connected and does not pretend otherwise.

/**
 * Browser-side settings. Every value has a safe default.
 *
 * @returns {{
 *   proxyBase: string, useProxy: boolean, proxyProbeMs: number,
 *   maxClipMs: number, captureWidth: number, captureHeight: number,
 *   videoBitsPerSecond: number
 * }}
 */
export function readConfig() {
  const g = globalThis.UNMUTE_CONFIG || {};

  const meta = (name) => {
    if (typeof document === "undefined") return "";
    return document.querySelector?.(`meta[name="${name}"]`)?.getAttribute("content")?.trim() || "";
  };

  return {
    // The Netlify function that holds the Sign-Speak key.
    proxyBase: String(g.proxyBase || meta("proxy-base") || "/api/sign").replace(/\/+$/, ""),

    // Set false to stop the app even asking the proxy (e.g. a static preview
    // deploy where functions are not available).
    useProxy: g.useProxy !== false,

    // How long to wait for /api/sign/status before deciding there is no proxy.
    proxyProbeMs: Number(g.proxyProbeMs) || 2500,

    // 8s is one or two short phrases. Longer clips cost more per request.
    maxClipMs: Number(g.maxClipMs) || 8000,

    captureWidth: Number(g.captureWidth) || 1280,
    captureHeight: Number(g.captureHeight) || 720,

    // 1.2 Mbps at 720p for 8 s is about 1.2 MB of video, ~1.6 MB once base64.
    // A Netlify Function rejects anything over 6 MB, so an oversized clip would
    // fail as a confusing 413 rather than a clear error.
    videoBitsPerSecond: Number(g.videoBitsPerSecond) || 1_200_000,
  };
}

/**
 * Is the Sign-Speak proxy configured on this deployment?
 *
 * A static host with no functions answers 404, a preview deploy may answer
 * HTML, and a cold function may be slow. All of these mean "not connected",
 * not "broken app". The timeout keeps a dead endpoint from delaying first paint.
 */
export async function probeProxy(cfg = readConfig()) {
  if (!cfg.useProxy || !cfg.proxyBase) return { configured: false, reason: "proxy disabled" };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.proxyProbeMs);

  try {
    const res = await fetch(`${cfg.proxyBase}/status`, {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    });

    if (!res.ok) return { configured: false, reason: `status ${res.status}` };

    const type = res.headers.get("content-type") || "";
    if (!type.includes("json")) return { configured: false, reason: "not a function" };

    const json = await res.json();
    return {
      configured: Boolean(json?.configured),
      model: json?.model,
      vendor: json?.vendor,
      note: json?.note,
      reason: json?.configured ? "server key present" : "no server key",
    };
  } catch (err) {
    return { configured: false, reason: err?.name === "AbortError" ? "timed out" : "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}
