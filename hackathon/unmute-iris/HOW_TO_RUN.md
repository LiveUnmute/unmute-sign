# How to run the reception tool

There are two modes:

- **Demo** (default). Sample output only. Nothing is sent to Sign-Speak. Use this to try the layout and the flow.
- **Live**. Real Sign-Speak IRIS 5 calls. Needs your secret key and written approval from Sign-Speak (API terms §3.4). Don't use live mode with anyone else until you have that approval.

## 1. Demo on your computer

In demo mode the signer always gets the same sample sentence back ("I have an appointment at ten"), and staff replies show the text with a note instead of a signing video. Use demo to check the layout and the flow, not the recognition.

From the `hackathon/unmute-iris` folder (Node 22 or newer):

```
npm test          # 30 checks, no network
npm start         # open http://127.0.0.1:8080
```

Open **http://127.0.0.1:8080** in two browser windows (or two devices on the same network if you set `HOST=0.0.0.0`). Use **Staff** in one and **Patient** in the other.

## 2. Where the key goes (live mode)

**Never paste the key into chat, a screenshot, a file in the repo, or the browser.** Put it in one of these places.

**Option A: a `.env` file (simplest).**

1. Copy the example: `cp .env.example .env`
2. Open `.env` in a text editor and fill in:
   - `UNMUTE_MODE=live`
   - `SIGN_SPEAK_API_KEY=` followed by your key (starts with `s8k_sk_`)
   - `SIGNSPEAK_APPROVAL_CONFIRMED=true`, **only** after Sign-Speak's written approval
3. Run: `npm run start:env`

`.env` is git-ignored. Keep it on your machine.

**Option B: shell variables (nothing saved to disk).**

```
export SIGN_SPEAK_API_KEY="s8k_sk_..."   # paste into your own terminal only
export SIGNSPEAK_APPROVAL_CONFIRMED=true
export UNMUTE_MODE=live
npm start
```

**Option C: a hosting service.** Add `SIGN_SPEAK_API_KEY`, `SIGNSPEAK_APPROVAL_CONFIRMED`, `UNMUTE_MODE` and `HOST=0.0.0.0` as secret environment variables in the host's dashboard. Don't put them in the repo.

The server refuses to start in live mode if the key or the approval flag is missing.

### Getting the key

1. Sign in at client.sign-speak.com with the **same email you registered with** (that is where the $100 credit sits).
2. Go to **API keys** and create a **secret** key (starts with `s8k_sk_`). Don't use a publishable key here.
3. Copy it once into your `.env` or shell. If you ever paste it somewhere public by accident, delete it in the portal and create a new one.

## 3. First check that the API contract matches

Before the live app, test one clip on its own:

```
SIGN_SPEAK_API_KEY="s8k_sk_..." npm run try -- path/to/clip.mp4
```

If that works, the app works. If it errors, copy the **error message** (never the key) and send it to me. The likely places to fix are the field names in `src/signspeak.js`.

## 4. Test your first sentences on both sides

Start live mode, then open **Staff** on one device and **Patient** on another (or two windows).

1. **Staff:** click *Start a session*. Note the code.
2. **Patient:** type the code and click *Join*.
3. **Patient:** tick both consent boxes, then *Record 8 seconds* and sign one sentence. Check the text it reads back.
4. **Patient:** if the text is right, click *Send to staff*. It should appear on the staff screen.
5. **Staff:** type a reply or click a preset. A signing video should appear on the patient's screen after a short wait.

**Suggested test sentences (reception only):**
- "I have an appointment at ten."
- "Where is the waiting room?"
- "Can I have an interpreter?"
- "My name is ..."

**Expected to be blocked (clinical, by design):**
- "I have chest pain." The signer sees their words, but they are not forwarded to staff.
- A staff reply such as "Your test results show a diagnosis." is refused on the staff side and never sent for signing.

Keep the scope in mind when you test: this tool is for reception and communication only.

## 5. Troubleshooting

- **"Invalid key" or HTTP 401:** the key is wrong, was deleted, or belongs to another account.
- **Quota or billing error:** check the credit balance and usage in the Sign-Speak portal.
- **"Too many requests" (429):** wait a minute. Per-client limits are on purpose.
- **"No session with that code":** sessions expire after two hours without activity.
- **Video won't play:** check the browser console for the URL and the response. Send me the error text.
