#!/bin/sh
set -e

# DATABASE_URL is passed on as Cloud Run gives it. The pool size and the query time limit are set
# by the app, in one place: api/src/prisma/prisma.service.ts buildUrl().
#
# This script used to append `connection_limit=1&pool_timeout=15` here. buildUrl() keeps any URL
# that already names connection_limit, so that line overrode the owner's pool of 3 (3 Nov 2026)
# and it never reached production: every pool error logged since then says "connection limit: 1".
# On 30 Dec 2026 that one connection hung at 11:38 Thai time and nobody could sign in for an hour.
# Owner, 30 Dec 2026: "Yes, build the query time limit and pool of 3".
#
# To set the pool by hand again, put connection_limit in the agency-database-url secret, not here.

echo "[startup] Database pool and query time limit: set by the app (prisma.service.ts)"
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
