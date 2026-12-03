# Contributing — Agency Care Enterprise

## Local setup

```bash
pnpm install
cp .env.example .env                 # DATABASE_URL + JWT secrets (a local/Neon Postgres is fine for dev)
pnpm --filter ./api db:migrate       # or rely on inline migrations on boot
pnpm dev                             # api :3000 + web :5173
```

Monorepo: `api/` (NestJS) and `web/` (React/Vite). Node 20+, pnpm.

## Project conventions

- **Match the surrounding code** — comment density, naming, idioms. Comments in the codebase are often Thai; keep that where it already exists.
- **UI/reports are English-only.** i18n forces English as the base; Google Translate handles the rest. **Do not add hardcoded Thai to the UI.**
- **Auth guards**: `@Roles(...)` accepts only `UserRole` enum values. For position-based access use in-service `userGrants(...)`. Use `user.role` for permission checks, not `activeRole`.
- **Files**: use `StorageService` for GCS; never write to local disk in production.
- **Real-time**: after a mutation, call `RealtimeGateway.emitChange('<resource>')` so clients refetch. Subscribe on the client with `useRealtime`.

## Adding a database column (important)

Migrations are **inline SQL**, not `prisma migrate`. To add a field you MUST do both:
1. Add the field to `api/prisma/schema.prisma`.
2. Add `ALTER TABLE "<table>" ADD COLUMN IF NOT EXISTS "<col>" <type>` in `api/src/prisma/prisma.service.ts` → `applyPendingMigrations()`.

Enum values: `ALTER TYPE "<Enum>" ADD VALUE IF NOT EXISTS '<value>'`. Ship schema + migration together, then `npx prisma generate`.

## Build discipline (avoids the #1 recurring failure)

Local `nest build` uses a stale incremental cache and can miss errors (missing imports, invalid enums) that Docker's clean build catches. Before you trust a build:

```bash
rm -rf api/dist api/tsconfig.tsbuildinfo && (cd api && npx nest build)
rm -rf web/dist web/node_modules/.vite && (cd web && npx vite build)   # stale .vite ships old bundle
```

## Deploy

Batch changes, then deploy **once** (rapid deploys leak DB connections during the revision overlap).
Deploy as a 0% canary, check it, then switch traffic pinned to that revision:

```powershell
.\deploy.ps1
```

Never a bare `gcloud run deploy` or `update-traffic --to-latest` - both move live traffic with
nothing checked. See [DEPLOYMENT.md](DEPLOYMENT.md) for the canary checks, the switch and
`rollback.ps1`, env-var traps (comma-separated, no placeholder text) and instance config (`min=max=1`).

## Git

- Branch off the default branch; don't commit/push unless asked.
- Keep commit messages descriptive and scoped (see `git log` for the house style).
- Never commit secrets or `.env`.

## PR checklist

- [ ] Schema change? → matching inline migration added, both ship together
- [ ] New env var? → documented, comma-separated when set, no placeholder text committed
- [ ] Clean `nest build` + `vite build` (caches cleared) pass
- [ ] Mutation emits `emitChange(...)` if a live view depends on it
- [ ] `@Roles(...)` uses enum values only; record-level permission enforced
- [ ] No hardcoded Thai in UI/reports
