# Deployment — Agency Care Enterprise

Production runs on **Google Cloud Run** as a single Docker container that serves both the NestJS API and the built React bundle.

| | |
|---|---|
| Service | `agency-care` |
| Region | `asia-east2` |
| Project | `gtg-crm-499607` |
| DB | Cloud SQL `agency-care-db` (POSTGRES_16, db-g1-small, zonal) |
| Domain | `agency.chaithanin.com` |
| URLs | `https://agency-care-1027220843311.asia-east2.run.app` / `…-oohrdxzlwq-df.a.run.app` (same service) |

## Deploy

Deploy with **`deploy.ps1`**, run from the repo root on the merged commit. Do not run a bare
`gcloud run deploy`: it routes traffic to the new revision immediately, with nothing checked.

```powershell
.\deploy.ps1                    # build + deploy a canary revision at 0% traffic (tag "canary")
.\deploy.ps1 -RunMigrationJob   # same, with the database changes run as their own job first
```

What the script does, in order: checks every required secret has an enabled version (and stops if
one is missing), stamps the build with `COMMIT_SHA` (`-dirty` if build inputs differ from HEAD),
records the live traffic split, deploys with `--no-traffic --tag canary`, and puts the split back if
the deploy moved it.

Then, before any traffic moves:

1. Warm the canary - about 40 hits on `https://canary---agency-care-oohrdxzlwq-df.a.run.app/api/health`.
   The answer names the `commit` and `revision`; check both.
2. Check its logs: "tables ready" lines, and nothing at `severity>=ERROR` for that revision.
3. Check the change itself is there (a new route answers 401, not 404; new text is in the page's
   chunk under `/assets/` - pages are lazy-loaded, so it is not in the entry script).

Only then switch, **pinned to the revision** - never `--to-latest`:

```powershell
gcloud run services update-traffic agency-care --project gtg-crm-499607 --region asia-east2 --to-revisions <revision>=100 --remove-tags canary
```

To go back, use `.\rollback.ps1` (it reads the live state and asks before moving anything;
`-DryRun` shows what it would do). The Dockerfile installs with `--frozen-lockfile`; Docker builds are
always clean (no local cache).

**Deploy discipline:** batch changes and deploy **once**. Rapid successive deploys leak DB
connections during old/new revision overlap ("Too many database connections" - transient,
self-heals); each instance uses one connection (`startup.sh`).

## Instance configuration (required)

```bash
gcloud run services update agency-care --region asia-east2 --project gtg-crm-499607 \
  --min-instances=1 --max-instances=1
```

- **`max-instances=1`** — socket.io has no Redis adapter; with >1 instance an emit on A never reaches a client on B. Deploy also uses `--session-affinity`.
- **`min-instances=1`** — all scheduled work is in-process `@Cron` (broadcast/reports/reminders/compliance). With `min=0` the service scales to zero when idle and **scheduled LINE reports/broadcasts silently never fire**.
- Prisma pool is 1 + `enableShutdownHooks` (`startup.sh` adds `connection_limit=1`).

## Migrations

**No `prisma migrate` in production.** Migrations are idempotent inline SQL in `api/src/prisma/prisma.service.ts` → `applyPendingMigrations()`, run on every startup - or once, as their own Cloud Run job, with `.\deploy.ps1 -RunMigrationJob`.

To add a column:
1. Add the field to `api/prisma/schema.prisma`.
2. Add `ALTER TABLE "<table>" ADD COLUMN IF NOT EXISTS "<col>" <type>` in `applyPendingMigrations()`.
3. Enum values: `ALTER TYPE "<Enum>" ADD VALUE IF NOT EXISTS '<value>'`.

Both schema + migration must ship **together** (a `findMany` without `select` 500s if the column is missing from the DB).

## Build-cache gotcha (critical)

Local `nest build` uses a **stale incremental cache** and can MISS errors (missing imports, invalid enum values) that Docker's clean build will catch. Before a final local verify:

```bash
rm -rf api/dist api/tsconfig.tsbuildinfo && (cd api && npx nest build)   # API
rm -rf web/dist web/node_modules/.vite && (cd web && npx vite build)     # web (stale .vite ships old bundle)
```

## Environment variables

Set via `gcloud run services update … --update-env-vars` (secrets via Secret Manager where possible).

> ⚠️ **Two recurring env traps** (both have caused outages):
> 1. **Comma-separated, not space-separated** — `--update-env-vars A=1,B=2`. Spaces cram everything into the first var's value.
> 2. **No placeholder text** — never save the literal `<token>`/`<key>` from a template. Verify with `describe --format=json(...env)`.

Key vars: `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `GCS_BUCKET`, `CORS_ORIGIN`, `APP_URL`,
`LINE_CHANNEL_ACCESS_TOKEN`, `LINE_CHANNEL_SECRET`, `SUREMDM_BASE_URL`/`_API_KEY`/`_USERNAME`/`_PASSWORD`,
`MANGO_BASE_URL`/`MANGO_RE_BASE_URL`/`MANGO_API_TOKEN`/`MANGO_CLIENT_ID`, `ANALYTICS_PROVIDER=gemini`,
kill-switches `WORKFLOW_AUTOMATION_DISABLED`, `AGENCY_PROFILE_REQUIRED`, `SUREMDM_SYNC_DISABLED`.

## Verifying a deploy

```bash
# health
curl -s -o /dev/null -w "%{http_code}\n" https://agency-care-oohrdxzlwq-df.a.run.app/api/health
# clean startup / errors
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="agency-care" AND (severity>=ERROR OR textPayload:"Nest application successfully started")' --project gtg-crm-499607 --limit 5 --freshness=5m --format="value(textPayload)"
# frontend change shipped? (grep the live bundle)
JS=$(curl -s https://agency-care-oohrdxzlwq-df.a.run.app/ | grep -oE '/assets/index-[A-Za-z0-9_]+\.js' | head -1)
curl -s "https://agency-care-oohrdxzlwq-df.a.run.app$JS" | grep -oq 'SOME_NEW_STRING' && echo live
```

## Non-ASCII gotcha

Thai/non-ASCII filenames in the Docker build context cause Cloud Run `ContainerImageImportFailed`. Keep docs with Thai names in `.dockerignore`.
