// Sign-Speak is the only engine, in both directions.
//
// The app is live only when the server reports a Sign-Speak key. With no key,
// or with the proxy unreachable, the app says so and never substitutes sample
// content.

import { strict as assert } from "node:assert";
import { readConfig } from "./js/config.js";
import { resolveProvider, resetProvider } from "./js/providers/index.js";

let pass = 0;
const ok = async (name, run) => {
  try {
    resetProvider();
    await run();
    pass += 1;
    console.log(`PASS  ${name}`);
  } catch (error) {
    console.error(`FAIL  ${name}  — ${error?.stack || error}`);
    process.exitCode = 1;
  }
};

const previousFetch = globalThis.fetch;
const baseCfg = () => ({
  ...readConfig(),
  useProxy: true,
  proxyBase: "/api/sign",
  proxyProbeMs: 500,
});

try {
  await ok("Sign-Speak with a server key is live in both directions", async () => {
    globalThis.fetch = async (url) => {
      if (String(url) === "/api/sign/status") {
        return new Response(JSON.stringify({ configured: true, vendor: "Sign-Speak", model: "iris.5.glance" }), {
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected URL ${url}`);
    };

    const { provider, mode } = await resolveProvider(baseCfg());
    assert.equal(mode, "live");
    assert.equal(provider.capabilities.signToText.live, true);
    assert.equal(provider.capabilities.signToText.provider, "signspeak");
    assert.equal(provider.capabilities.textToSign.live, true);
    assert.equal(provider.capabilities.textToSign.provider, "signspeak");
  });

  await ok("no server key: not live, and calls fail with a clear reason", async () => {
    globalThis.fetch = async (url) => {
      if (String(url) === "/api/sign/status") {
        return new Response(JSON.stringify({ configured: false, vendor: "Sign-Speak" }), {
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected URL ${url}`);
    };

    const { provider, mode, reason } = await resolveProvider(baseCfg());
    assert.equal(mode, "unavailable");
    assert.equal(provider.capabilities.signToText.live, false);
    assert.equal(provider.capabilities.textToSign.live, false);
    assert.match(reason, /not connected/);
    await assert.rejects(provider.signToText({}), /not connected/);
    await assert.rejects(provider.textToSign({ text: "hello" }), /not connected/);
  });

  await ok("proxy unreachable: unavailable, not a crash", async () => {
    globalThis.fetch = async () => {
      throw new TypeError("network down");
    };

    const { provider, mode } = await resolveProvider(baseCfg());
    assert.equal(mode, "unavailable");
    assert.equal(provider.capabilities.signToText.live, false);
    assert.equal(provider.capabilities.textToSign.live, false);
  });

  await ok("a page that is not the function (HTML) counts as not connected", async () => {
    globalThis.fetch = async () =>
      new Response("<!doctype html><title>app</title>", { headers: { "content-type": "text/html" } });

    const { mode } = await resolveProvider(baseCfg());
    assert.equal(mode, "unavailable");
  });

  await ok("the app never probes any other vendor", async () => {
    const probed = [];
    globalThis.fetch = async (url) => {
      probed.push(String(url));
      return new Response(JSON.stringify({ configured: false }), {
        headers: { "content-type": "application/json" },
      });
    };

    await resolveProvider(baseCfg());
    assert.deepEqual(probed, ["/api/sign/status"]);
  });
} finally {
  globalThis.fetch = previousFetch;
  resetProvider();
}

console.log(`\n${pass} passed`);
