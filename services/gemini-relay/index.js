/**
 * Gemini relay — Singapore.
 *
 * ## Why this exists
 *
 * Agency Care runs on Cloud Run in `asia-east2` (Hong Kong), next to its database. **Hong Kong is
 * not on the Gemini API's list of supported countries**, so every call from the application was
 * refused before it reached a model:
 *
 *     400 FAILED_PRECONDITION — "User location is not supported for the API use."
 *
 * That is why no Gemini feature in this project has ever produced a successful call, and why
 * thirty days of logs showed neither a success nor an error: the three older features log only on
 * failure and nobody had looked.
 *
 * The documented alternative is Vertex AI, which the code already supports and whose comment says
 * in as many words that it avoids the region block. It is not available here either: every Gemini
 * publisher model returns 404 "your project does not have access to it", in both asia-southeast1
 * and us-central1, and granting that access is a console action.
 *
 * So the call is made from somewhere the API accepts. This service does nothing else.
 *
 * ## What it is, and what it deliberately is not
 *
 * It is NOT an open proxy. It accepts one shape of request, passes it to one upstream, and returns
 * the text. It is deployed with `--no-allow-unauthenticated`, so Cloud Run rejects anything without
 * a Google-signed ID token for this service before a line of this file runs — there is no token
 * checking here because there is nothing left to check.
 *
 * No dependencies on purpose: `fetch` is built in, the image is small, and there is no lockfile to
 * drift against the main application's.
 */

const PORT = process.env.PORT || 8080;
const API_KEY = process.env.GEMINI_API_KEY;
const UPSTREAM = 'https://generativelanguage.googleapis.com/v1beta/models';

/** Model ids this relay will pass on. Anything else is refused rather than forwarded. */
const ALLOWED_MODEL = /^gemini-[0-9.]+-[a-z-]+$/;

const json = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

const server = (await import('node:http')).createServer(async (req, res) => {
  // Cloud Run's own health checks and anything curious get a flat answer with no detail.
  if (req.method === 'GET' && req.url === '/healthz') return json(res, 200, { ok: true, region: process.env.RELAY_REGION || 'unknown' });
  if (req.method !== 'POST' || req.url !== '/generate') return json(res, 404, { error: 'not found' });
  if (!API_KEY) return json(res, 500, { error: 'relay has no API key' });

  let raw = '';
  req.on('data', (c) => {
    raw += c;
    // A prompt is a few thousand tokens; anything far larger is not this service's business.
    if (raw.length > 200_000) { req.destroy(); }
  });
  req.on('end', async () => {
    let body;
    try { body = JSON.parse(raw); } catch { return json(res, 400, { error: 'bad json' }); }

    const model = String(body.model ?? '');
    if (!ALLOWED_MODEL.test(model)) return json(res, 400, { error: 'model not allowed' });
    if (typeof body.question !== 'string' || !body.question.trim()) return json(res, 400, { error: 'question required' });

    // `json: true` is the ONE generation setting this relay forwards, because the analytics
    // feature asks the model for structured output and parses the reply. It is a boolean rather
    // than a `generationConfig` passed through from the caller: forwarding arbitrary config would
    // make this a proxy for whatever the Gemini API grows next, which is the thing it is not.
    const payload = {
      contents: [{ role: 'user', parts: [{ text: body.question }] }],
      ...(body.system ? { systemInstruction: { parts: [{ text: String(body.system) }] } } : {}),
      ...(body.json === true ? { generationConfig: { responseMimeType: 'application/json' } } : {}),
    };

    const started = Date.now();
    try {
      const r = await fetch(`${UPSTREAM}/${model}:generateContent?key=${API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(55_000),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        // The upstream message is passed through on purpose: "User location is not supported" is
        // exactly the sentence somebody needs to see if this relay is ever moved to a region that
        // is not on the list either.
        const message = data?.error?.message ?? `upstream ${r.status}`;
        console.error(`relay upstream ${r.status} for ${model} after ${Date.now() - started}ms: ${message}`);
        return json(res, 502, { error: message, upstreamStatus: r.status });
      }
      const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
      console.log(`relay ok ${model} in ${Date.now() - started}ms, ${text.length} chars`);
      return json(res, 200, { text });
    } catch (e) {
      console.error(`relay failed for ${model} after ${Date.now() - started}ms: ${e?.message}`);
      return json(res, 502, { error: String(e?.message ?? e) });
    }
  });
});

server.listen(PORT, () => console.log(`gemini-relay listening on ${PORT}`));
