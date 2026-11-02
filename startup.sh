#!/bin/sh
set -e

# Add connection_limit=1 to DATABASE_URL. Each Cloud Run instance uses at most 1 DB connection.
#
# This said "for Neon free tier". It is not Neon: the database is Cloud SQL `agency-care-db`,
# POSTGRES_16, db-g1-small, ZONAL. See api/src/prisma/prisma.service.ts buildUrl() for the measured
# cost - 23 pool timeouts and 183 unreachable-server failures in thirty days, all in background jobs
# and all retried - and why the 1 is being left alone until the owner decides.
if echo "$DATABASE_URL" | grep -qF '?'; then
  export DATABASE_URL="${DATABASE_URL}&connection_limit=1&pool_timeout=15"
else
  export DATABASE_URL="${DATABASE_URL}?connection_limit=1&pool_timeout=15"
fi

echo "[startup] Database URL configured"
echo "[startup] NODE_ENV: $NODE_ENV"
echo "[startup] Starting server on port ${PORT:-3000}..."
echo "[startup] Migrations will run inside NestJS onModuleInit..."

# Keep stderr separate from stdout. This used to end `2>&1`, added 1 July 2026 under the comment
# "Run with better error handling", which is the opposite of what it does: for a plain-text log
# line the STREAM is the only thing Cloud Run has to classify severity by, and merging them throws
# that signal away.
#
# Measured 31 Oct – 2 Nov 2026, and stated no wider than the measurement:
#
#   textPayload:"SureMdmClient"     149 entries in 30 days, severity>=ERROR: 0
#   textPayload:"CtnOutboxService"   95 entries in 30 days, severity>=ERROR: 0
#
# Those are `logger.error()` calls. None is reachable by a severity query, so nothing that alerts
# on severity can ever see an application error.
#
# What this is NOT: a claim that severity is broken everywhere. It works for the REQUEST logs Cloud
# Run writes itself — a 48-hour window had 4 entries at severity>=ERROR, all of them 503s from the
# front end, and ~100 at WARNING, all 4xx. So a check on `severity>=ERROR` does catch an instance
# failing to serve a request; it just cannot see what the app says about itself.
#
# Removing the redirect restores the distinction. Whether Cloud Run then classifies this app's
# stderr as ERROR is not provable from here — it needs a deploy, and the check is ready-made: the
# SureMDM credential error fires once on each fresh instance, so a new revision will log one within
# the hour. If that line comes back from `severity>=ERROR`, this worked.
exec node dist/main.js
