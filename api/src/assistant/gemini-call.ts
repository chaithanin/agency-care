/**
 * How the assistant reaches a model — and why it is not a direct call.
 *
 * Cloud Run runs this application in `asia-east2` (Hong Kong), next to its database. **Hong Kong is
 * not on the Gemini API's list of supported countries**, so a direct call is refused before it
 * reaches a model:
 *
 *     400 FAILED_PRECONDITION — "User location is not supported for the API use."
 *
 * That is not a theory. It is what production logged, four times, the first time anybody asked the
 * assistant a question — and it explains why no Gemini feature in this project has ever produced a
 * successful call. The three older ones log only on failure, so thirty days of silence looked the
 * same as thirty days of success.
 *
 * Vertex AI is the documented alternative and the code already supports it. It is not available to
 * this project: every Gemini publisher model returns 404 "your project does not have access to it",
 * in asia-southeast1 and us-central1 alike. Granting that is a console action nobody has taken.
 *
 * So the call goes through `services/gemini-relay`, a Cloud Run service in Singapore — which IS on
 * the supported list — that does nothing but pass the request on. It is deployed with
 * `--no-allow-unauthenticated`, so this is the only kind of caller it will answer.
 *
 * ## If the relay is not configured
 *
 * `GEMINI_RELAY_URL` unset means the direct path, which is right for a developer machine in
 * Thailand (also supported) and for any future deployment in a supported region. The relay is a
 * workaround for where this application happens to run, not an architecture.
 */

/** Cloud Run's metadata server mints the ID token that the relay's own IAM check accepts. */
async function identityToken(audience: string): Promise<string | null> {
  const url = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity'
    + `?audience=${encodeURIComponent(audience)}`;
  try {
    const r = await fetch(url, {
      headers: { 'Metadata-Flavor': 'Google' },
      signal: AbortSignal.timeout(5_000),
    });
    return r.ok ? (await r.text()).trim() : null;
  } catch {
    // Not on Cloud Run — a developer machine. The caller falls back to the direct path.
    return null;
  }
}

export interface GeminiCall {
  model: string;
  system: string;
  question: string;
  /** Ask the model for structured output. The analytics feature parses what comes back. */
  json?: boolean;
}

/**
 * Ask the relay. Returns the answer text, or throws with the upstream's own message.
 *
 * The upstream message is passed through rather than replaced with something tidy: "User location
 * is not supported" is the sentence that would have saved a day, and hiding it behind "the
 * assistant could not answer" is what hid it in the first place.
 */
export async function askViaRelay(relayUrl: string, call: GeminiCall): Promise<string> {
  const token = await identityToken(relayUrl);
  const r = await fetch(`${relayUrl.replace(/\/+$/, '')}/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(call),
    signal: AbortSignal.timeout(60_000),
  });
  const data = (await r.json().catch(() => ({}))) as { text?: string; error?: string };
  if (!r.ok) throw new Error(data.error ?? `relay ${r.status}`);
  return (data.text ?? '').trim();
}

/**
 * The one way this application talks to Gemini.
 *
 * Four features call a model: the assistant, analytics insights, conversation-log summaries and the
 * social content assistant. Each of the three older ones built its own `GoogleGenAI` client, with
 * its own copy of the Vertex-or-key branch — three copies of a decision, and all three were broken
 * in the same way for the same reason without anybody noticing.
 *
 * So the decision lives here. A caller says what it wants; where the call is made from is not its
 * business.
 *
 * `relayUrl` unset means the direct path, which is right on a developer machine in Thailand and in
 * any deployment in a region the Gemini API accepts.
 */
export async function generate(opts: {
  relayUrl?: string | null;
  apiKey?: string | null;
  model: string;
  system?: string;
  prompt: string;
  json?: boolean;
}): Promise<string> {
  const { relayUrl, apiKey, model, system = '', prompt, json } = opts;
  if (relayUrl) return askViaRelay(relayUrl, { model, system, question: prompt, json });

  if (!apiKey) throw new Error('no Gemini API key and no relay configured');
  const { GoogleGenAI } = await import('@google/genai');
  const ai = new GoogleGenAI({ apiKey });
  const res = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      ...(system ? { systemInstruction: system } : {}),
      ...(json ? { responseMimeType: 'application/json' } : {}),
    },
  });
  return (res.text ?? '').trim();
}
