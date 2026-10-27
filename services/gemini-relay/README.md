# gemini-relay

A private Cloud Run service in **Singapore** whose only job is to make the Gemini call that
Agency Care cannot make for itself.

## Why

Agency Care runs in `asia-east2` (Hong Kong), next to its database. **Hong Kong is not on the
[Gemini API's list of supported countries](https://ai.google.dev/gemini-api/docs/available-regions).**
Every direct call was refused before it reached a model:

```
400 FAILED_PRECONDITION — "User location is not supported for the API use."
```

That is why no Gemini feature in this project had ever produced a successful call, and why thirty
days of logs showed neither a success nor a failure: the three older features log only on failure,
and nobody had asked.

**Vertex AI is the documented alternative** and the application already supports it
(`GEMINI_VERTEX=true`); its own comment says it avoids the region block. It is not available here:
every Gemini publisher model returns `404 … your project does not have access to it`, in
`asia-southeast1` and `us-central1` alike. Granting that access is a console action.

Singapore **is** on the supported list. So is Thailand, which is why this never showed up on a
developer machine.

## What it is, and is not

- Accepts one request shape, calls one upstream, returns the text. **Not an open proxy.**
- Deployed `--no-allow-unauthenticated`: Cloud Run refuses anything without a Google-signed ID
  token for this service before `index.js` runs. There is no token checking in the code because
  there is nothing left to check.
- Model ids are matched against a pattern; anything else is refused rather than forwarded.
- **No dependencies.** `fetch` is built in, so there is no lockfile to drift against the
  application's and nothing to patch.
- The upstream's error message is passed through unchanged. "User location is not supported" is the
  sentence that would have saved a day; replacing it with something tidy is what hid it.

## Deploy

```bash
gcloud run deploy gemini-relay \
  --source services/gemini-relay \
  --region asia-southeast1 --project gtg-crm-499607 \
  --no-allow-unauthenticated \
  --set-secrets "GEMINI_API_KEY=agency-gemini-key:latest" \
  --set-env-vars "RELAY_REGION=asia-southeast1" \
  --min-instances 0 --max-instances 2 --memory 256Mi --timeout 60
```

`min-instances 0` on purpose: it is idle most of the time and a cold start costs a second on a
request that already takes several.

## Who may call it

Only the application's service account:

```bash
gcloud run services add-iam-policy-binding gemini-relay \
  --region asia-southeast1 --project gtg-crm-499607 \
  --member="serviceAccount:1027220843311-compute@developer.gserviceaccount.com" \
  --role="roles/run.invoker"
```

## How to retire it

This is a workaround for where the application happens to run, not an architecture. It becomes
unnecessary the moment either of these is true:

1. The project is granted access to Gemini models on Vertex AI — then set `GEMINI_VERTEX=true` and
   unset `GEMINI_RELAY_URL`.
2. The application moves to a region on the supported list — then unset `GEMINI_RELAY_URL`.

Unsetting `GEMINI_RELAY_URL` is all the application needs; it falls back to calling Gemini directly.
