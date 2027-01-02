# Sign-Speak integration

Sign-Speak is the only recognition and generation engine in this app.

| Direction | Engine | Route |
|---|---|---|
| Patient signs → English text | Sign-Speak IRIS 5 (`iris.5.glance`) | `POST /api/sign/recognize`, then poll `GET /api/sign/recognize?id=` |
| Staff text → ASL video | Sign-Speak generation (`slg.3.md`) | `POST /api/sign/produce`, then poll `GET /api/sign/produce?id=` |
| Is it connected? | — | `GET /api/sign/status` (never returns the key) |

## How a clip moves

1. The browser records a short clip (8 s maximum) after the patient agrees.
2. The browser sends it to the proxy as base64. The proxy uploads it to Sign-Speak.
3. The proxy starts the IRIS 5 job and returns a job id. The browser polls.
4. When the job ends, the proxy deletes the clip from Sign-Speak, whatever the outcome.
5. Staff see the transcript and confirm it. Only confirmed text is spoken.

## Limits

- Clips: 5 MB maximum, rejected before upload if larger.
- Staff text: 500 characters maximum.
- Requests: 120 per IP per minute.

## Not connected

If `SIGNSPEAK_KEY` is not set, `/api/sign/status` reports `configured: false`.
The app then shows "Sign-Speak is not connected" on both directions. It does not
show sample content, and it does not upload anything.

## Open items

- The generation model (`slg.3.md`) and its video field are not yet verified
  against a live key. See `test-sign-function.mjs` for the mocked contract.
- Sign-Speak's terms for this use are still being confirmed with the vendor.
