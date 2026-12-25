// Reception-only scope guard.
//
// Keeps the tool to non-clinical communication, as the API terms (§3.5) require.
// This is a basic keyword check, not a safety system. Staff and patients must still
// be told the scope on screen, and clinical questions still go to clinicians.

export const SCOPE_NOTICE =
  "Communication access only. Not for medical advice, diagnosis, or emergencies. " +
  "For medical questions, ask a clinician or request a human interpreter. " +
  "For emergencies, call your local emergency number.";

export const MAX_TEXT_LENGTH = 160;

// Words and phrases that signal a clinical or emergency topic.
const CLINICAL_PATTERNS = [
  /\bpain\b/i,
  /\bsymptom/i,
  /\bdiagnos/i,
  /\bmedic(al|ation|ine|ines)\b/i,
  /\bdos(e|es|age)\b/i,
  /\bprescri/i,
  /\bdrug/i,
  /\bemergenc/i,
  /\bchest\b/i,
  /\bbleed/i,
  /\bbreath/i,
  /\bunconscious/i,
  /\bstroke\b/i,
  /\bheart attack\b/i,
  /\bdizz/i,
  /\bnause/i,
  /\bfever\b/i,
  /\bpregnan/i,
  /\bsurgery\b/i,
  /\bconsent\b/i,
  /\btest results?\b/i,
  /\bdiagnosis\b/i,
];

/**
 * Check text before it is shown to staff or sent for signing.
 * @returns {{ok: true} | {ok: false, reason: "empty" | "too_long" | "clinical"}}
 */
export function checkScope(text) {
  const t = String(text ?? "").trim();
  if (!t) return { ok: false, reason: "empty" };
  if (t.length > MAX_TEXT_LENGTH) return { ok: false, reason: "too_long" };
  if (CLINICAL_PATTERNS.some((re) => re.test(t))) return { ok: false, reason: "clinical" };
  return { ok: true };
}
