# unmute-iris: reception communication (IRIS 5 hackathon build)

Status: built and tested with fake Sign-Speak responses (30 tests). **Not yet run against the live Sign-Speak API.** The request and response fields come from public examples and still need confirming with a live key.

- **Start here:** `HOW_TO_RUN.md` (how to run demo mode, where to put the key, how to test both sides).
- **Scope:** communication access in healthcare settings. Non-clinical only (API terms §3.5). See `NEW_WORK.md`.
- **Modes:** demo is the default and sends nothing to Sign-Speak. Live needs the key and written approval (§3.4).

## Files

- `src/signspeak.js`: server-side Sign-Speak v1 client (recognition and avatar generation).
- `src/app.js`: routes, consent and size checks, background jobs, shared sessions, rate limits.
- `src/guard.js`: reception-only keyword check. A basic guard, not a safety system.
- `src/jobs.js`, `src/sessions.js`, `src/ratelimit.js`: in-memory stores.
- `src/server.js`: startup, with live-mode gates. Localhost by default.
- `public/`: the landing page, the patient page, and the staff page. No keys, same-origin calls only.
- `scripts/try-clip.mjs`: one-off recognition test with your key.
- `Dockerfile`, `.dockerignore`, `.env.example`: for hosting. The Dockerfile is not built in the sandbox.

## Commands

```
npm test          # 30 checks, no network
npm start         # demo mode
npm run start:env  # reads .env (live mode needs the key and approval flag)
npm run try -- clip.mp4
```

## Open items

1. Confirm the request and response fields against the Sign-Speak docs using a live key.
2. Sign-Speak's written approval of the UI and consent flow (§3.4).
3. Written confirmation on ownership of the entry (API terms §3.2 and §5.1 conflict with the rules).
4. Confirm whether healthcare reception use is permitted, and under what agreement (§3.5 and §3.1).
