// Resolve the engine for both directions. Sign-Speak is the only engine:
//   patient sign → text   IRIS 5 (iris.5.glance), through the Netlify proxy
//   staff text → sign     Sign-Speak generation (slg.3.md), through the same proxy
//
// When the server has no SIGNSPEAK_KEY, the app says so. It does not fall back
// to sample content, and no other engine is selected.

import { readConfig, probeProxy } from "../config.js";

let cached = null;

function isLiveProvider(provider) {
  return Boolean(provider && provider.name === "signspeak");
}

function capability(provider) {
  return {
    live: isLiveProvider(provider),
    provider: provider?.name || "none",
    vendor: provider?.vendor || null,
  };
}

/** Combine the two directions without letting one look live because of the other. */
export function combineProviders(signToTextProvider, textToSignProvider) {
  const incoming = signToTextProvider;
  const outgoing = textToSignProvider;
  const same = incoming === outgoing;

  return {
    name: same ? incoming.name : "hybrid",
    vendor: same ? incoming.vendor || null : null,
    capabilities: {
      signToText: capability(incoming),
      textToSign: capability(outgoing),
    },
    signToText: (options) => incoming.signToText(options),
    textToSign: (options) => outgoing.textToSign(options),
    async healthy() {
      const providers = [...new Set([incoming, outgoing])].filter((p) => isLiveProvider(p));
      const results = await Promise.all(
        providers.map((p) => (typeof p.healthy === "function" ? p.healthy() : true))
      );
      return results.every(Boolean);
    },
  };
}

/** Placeholder used when Sign-Speak is not connected. Every call fails with the reason. */
function unavailableProvider(reason) {
  const fail = async () => {
    throw new Error(reason);
  };
  return {
    name: "unavailable",
    vendor: null,
    signToText: fail,
    textToSign: fail,
    healthy: async () => false,
  };
}

export async function resolveProvider(cfg = readConfig()) {
  const status = await probeProxy(cfg);

  let signSpeakProvider = null;
  if (status.configured) {
    const { createSignSpeakProvider } = await import("./signspeak.js");
    try {
      signSpeakProvider = createSignSpeakProvider({ proxyBase: cfg.proxyBase });
    } catch (error) {
      console.warn("[unmute] Sign-Speak provider failed to build:", error?.message);
    }
  }

  const reason = signSpeakProvider
    ? "sign→text: IRIS 5 (iris.5.glance); text→sign: Sign-Speak generation"
    : `Sign-Speak is not connected (${status.reason || "no server key"})`;

  const engine = signSpeakProvider || unavailableProvider(reason);
  const provider = combineProviders(engine, engine);
  const mode = signSpeakProvider ? "live" : "unavailable";

  return { provider, reason, mode, signSpeakStatus: status };
}

/** Resolve once per page load, then reuse. */
export function getProvider(cfg = readConfig()) {
  if (!cached) cached = resolveProvider(cfg);
  return cached;
}

export function resetProvider() {
  cached = null;
}
