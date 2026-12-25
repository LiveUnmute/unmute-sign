# What is new in this entry

Project: Unmute reception communication, built on the Sign-Speak API (IRIS 5 Glance for ASL to English, and Sign-Speak's signing-avatar generation for English to sign).

## New work (built during the submission period, 16–31 December 2026)

- Server-side Sign-Speak v1 client: file upload, file check, IRIS 5 translation with idempotency keys, polling, retries, and clip deletion after each read.
- Signer flow: consent gate, recording or upload, background recognition job, and reception-only scope check before any text can be forwarded.
- Two-device session: a session code links a signer's device with a staff device. Messages are scope-checked on the server.
- Staff flow: presets and short replies, each turned into a signing video through the API. Videos arrive on the signer's device.
- Rate limits on recognition, messages and session creation. Demo mode, with live mode gated on written approval.
- Tests: 30 automated tests covering the API client, job and session flow, scope checks, consent, and rate limits.

## Earlier work (not counted)

The problem framing, the reception scope, and the design direction come from the earlier Unmute project and its research. No code from the earlier Unmute app is used in this entry. (If any is added later, list it here and say what was changed.)

## Scope and compliance

The entry is limited to non-clinical communication access, consistent with API terms §3.5. The tool does not diagnose, triage, give medical advice, or support emergencies.
