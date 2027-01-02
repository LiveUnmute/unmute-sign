# Unmute — app

Two-way sign-language communication between patients and staff.

- **Patient → staff.** The patient signs to the camera. Sign-Speak IRIS 5 reads the
  clip and returns English text. Staff see the text and confirm it before it is
  spoken.
- **Staff → patient.** Staff speak or type. Sign-Speak renders the reply as an ASL
  video for the patient.

Nothing in the app is sample content. If Sign-Speak is not connected on a
deployment, the app says so and does not substitute a demo.

## Layout

```
index.html / app.html     the app shell (app.html forwards to /)
js/app.js                 screens, navigation, the two directions
js/live.js                camera, consent, recording, confirmation, signed output
js/capture.js             camera and recorder
js/speech-conversation.js staff speech (browser SpeechRecognition)
js/providers/signspeak.js browser side of the Sign-Speak proxy
js/providers/index.js     checks whether Sign-Speak is connected
netlify/functions/sign.js the Sign-Speak proxy; holds SIGNSPEAK_KEY server-side
server.mjs                local static server that also runs the proxy
```

## Configuration

Set `SIGNSPEAK_KEY` in the server environment only (Netlify → Site configuration →
Environment variables, then redeploy). Never put a key in the HTML, in
`js/config.js`, or in any file in this folder.

## Tests

Run each file by its path:

```
node test-routes.mjs
node test-sign-screen.mjs
node test-sign-function.mjs
node test-provider-composition.mjs
node test-speech-conversation.mjs
node test-speech-segmenter.mjs
```

## Run locally

```
PORT=8083 node server.mjs
```

Then open http://localhost:8083. The Sign-Speak status is at `/api/sign/status`.
