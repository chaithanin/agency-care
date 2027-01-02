# deploy.ps1 - deploy Agency Care to Google Cloud Run (DB = Cloud SQL)
# Migrations run at app boot via PrismaService (CREATE TABLE IF NOT EXISTS), not here.
#
# NOTE ON ENCODING: keep this file ASCII-only. Windows PowerShell 5.1 reads a .ps1
# without a BOM as ANSI, so non-ASCII characters (Thai text, arrows, long dashes)
# corrupt the parse and the script dies before running a single command.
#
# =====================================================================
#  Two things that have already broken production once. Do not undo them.
#
#  1) --set-env-vars and --set-secrets REPLACE the entire set. Anything not on
#     those lines is dropped from the new revision. This is how GCS_PRIVATE_BUCKET
#     was lost once before: uploads then went to container disk and were destroyed
#     for good on the next revision. The preflight below checks every secret exists
#     and stops before deploying rather than shipping a half-configured revision.
#
#  2) This script does NOT switch traffic. It deploys a canary at 0%.
#     Never use `update-traffic --to-latest` - that is what let the wrong build
#     take production. Verify the canary, then switch to a pinned revision using
#     the command printed at the end.
# =====================================================================
# -RunMigrationJob (#13.2): run the database changes as their own step - a Cloud Run job
# ("agency-care-migrate", same image, `node dist/migrate.js`) - and deploy the revision with
# MIGRATIONS_ON_BOOT=false so its instances skip them at startup. Without the switch nothing
# changes: every instance keeps running them at startup, as before. A later deploy without the
# switch drops MIGRATIONS_ON_BOOT again (--set-env-vars replaces the set), so going back is just
# leaving the switch off.
param([switch]$RunMigrationJob)

$ErrorActionPreference = "Stop"

# ===== Constants =====
$PROJECT  = "gtg-crm-499607"
$REGION   = "asia-east2"
$SERVICE  = "agency-care"
$BUCKET   = "agency-care-uploads-$PROJECT"        # public bucket (save -> public URL)
$PRIVATE_BUCKET = "agency-care-private-$PROJECT"  # private bucket (savePrivate -> auth-gated proxy)
$SQL_CONN = "${PROJECT}:${REGION}:agency-care-db" # Cloud SQL instance connection name
$TAG      = "canary"

# ===== Run only from this folder =====
# `--source .` uploads the CURRENT folder, not this script's folder. Run from anywhere else it
# ships the wrong tree - from D:\github it once uploaded every project there to Cloud Build.
$here = (Get-Location).ProviderPath.TrimEnd('\')
$home_ = $PSScriptRoot.TrimEnd('\')
if ($here -ne $home_) {
  Write-Host "Run this from its own folder - nothing was deployed." -ForegroundColor Red
  Write-Host "    cd $home_"
  Write-Host "    .\deploy.ps1"
  exit 1
}
if (-not (Test-Path (Join-Path $home_ "Dockerfile")) -or -not (Test-Path (Join-Path $home_ "api"))) {
  Write-Host "No Dockerfile + api/ next to this script - this is not the Agency Care repo. Nothing was deployed." -ForegroundColor Red
  exit 1
}

# ===== Secrets that must exist =====
# If any is missing the deploy stops, so a revision can never come up with pieces gone.
$REQUIRED_SECRETS = [ordered]@{
  "DATABASE_URL"              = "agency-database-url"
  "JWT_ACCESS_SECRET"         = "agency-jwt-access"
  "JWT_REFRESH_SECRET"        = "agency-jwt-refresh"
  "GOOGLE_MAPS_API_KEY"       = "agency-maps-key"
  "CTN_SSO_PRIVATE_KEY"       = "ctn-sso-private-key"
  "CTN_WEBHOOK_SECRET"        = "ctn-webhook-secret"
  "SUREMDM_API_KEY"           = "agency-suremdm-apikey"
  "SUREMDM_USERNAME"          = "agency-suremdm-username"
  "SUREMDM_PASSWORD"          = "agency-suremdm-password"
  # These two were missing from the list before. Losing them silently kills the
  # respond.io sync and every LINE send.
  "RESPONDIO_API_TOKEN"       = "respondio-api-token"
  "LINE_CHANNEL_ACCESS_TOKEN" = "agency-line-token"
  # Events (CEMS) QR tickets are encrypted with this key; with EVENTS_ENABLED=1 the module refuses to
  # make a ticket without it in production (api/src/events/events.util.ts). Its own key, never a JWT one.
  "EVENTS_TICKET_ENC_KEY"     = "agency-events-ticket-key"
}

# ===== Optional secrets: attached if they exist, skipped if not =====
# Several candidate names are accepted, first match wins.
# LINE_CHANNEL_SECRET verifies the LINE webhook signature. Without it the webhook
# is fail-open and accepts unsigned requests. Create the secret and this picks it up.
$OPTIONAL_SECRETS = [ordered]@{
  "LINE_CHANNEL_SECRET" = @("agency-line-channel-secret", "agency-line-secret", "line-channel-secret")
  "GEMINI_API_KEY"      = @("agency-gemini-key")
  # Booking integration: without it /api/integrations/booking answers 503 (closed)
  "BOOKING_WEBHOOK_SECRET" = @("agency-booking-webhook-secret")
  # Booking's read-only integration API key (bk_live_..., Booking -> Integrations, key "Agency Care")
  # for the CRM 360 quotation report (2026-11-26). It is the SAME key Booking's agency-care-sync job
  # already uses, read straight from Booking's project (owner chose one copy, so one rotation): this
  # service's account was given secretAccessor on that one secret only. A local copy, if one is ever
  # made, wins. Optional: without either, the report says "not connected".
  "BOOKING_API_KEY" = @("agency-booking-api-key", "projects/817810537198/secrets/booking-integration-key")
  # Mango RE, read only (2026-10-17). The SAME two secrets CollectPro logs in with - there is one
  # Mango account and one password, and a second copy would be a second thing to rotate.
  # Optional on purpose: without them the Mango section says "not connected" instead of failing the
  # deploy, which is how this service has run until now.
  "MANGO_USER" = @("mango-user")
  "MANGO_PASS" = @("mango-pass")
  # Venio CRM (2026-10-19). These three were NEVER on the service, so every Venio page has
  # been answering an error since the integration was written - we asked Venio for a token
  # with an empty client id and it refused us as "invalid_client". Optional, like Mango:
  # without them the Venio pages say "not connected" instead of failing the deploy.
  # Meta Marketing API (2026-10-30) - live figures for the Marketing Report. Optional like the
  # rest: until the secret exists the report falls back to its committed snapshot and the page
  # says so, so this costs nothing while it is unset.
  "META_ADS_TOKEN" = @("agency-meta-ads-token")
  # The Meta app's secret (2026-11-26, Meta Ads Management Center). Optional: with it every Graph
  # call carries appsecret_proof, and phase 2's webhooks can check Meta's signature. Without it
  # phase 1 still reads; the Settings page says it is not set.
  "META_APP_SECRET" = @("agency-meta-app-secret")
  # The word Meta's webhook setup sends back to prove the callback URL is ours (phase 2, Lead Ads).
  # Optional: without it the webhook refuses to subscribe and leads still arrive by the 15-minute read.
  "META_WEBHOOK_VERIFY_TOKEN" = @("agency-meta-webhook-verify-token")
  # Zoho CRM connection (2026-11-26). The client of the "Agency Care" app in Zoho API Console, and
  # the key the refresh token is encrypted with. Optional: until all three exist, Settings -> Zoho
  # CRM says which is missing and nothing can connect. Read-only scopes; nothing is imported yet.
  "ZOHO_CLIENT_ID"          = @("agency-zoho-client-id")
  "ZOHO_CLIENT_SECRET"      = @("agency-zoho-client-secret")
  "INTEGRATION_TOKEN_KEY"   = @("agency-integration-token-key")
  # Zoho webhook (2026-12-03): the word a Zoho Workflow Rule sends so a new lead arrives in seconds.
  # Optional: until it exists /api/integrations/zoho/webhook answers 503 (closed) and leads still
  # arrive by the 30-minute sync.
  "ZOHO_WEBHOOK_SECRET"     = @("agency-zoho-webhook-secret")
  # Web Push (2026-12-08): what makes a phone ring for a follow-up or a chat while the app is CLOSED.
  # Never on the service before, so push was off. Optional: without both, they ring only while the app
  # is open. Make the pair once with `npx web-push generate-vapid-keys`; a new pair later means every
  # phone has to allow notifications again.
  "VAPID_PUBLIC_KEY"        = @("agency-vapid-public-key")
  "VAPID_PRIVATE_KEY"       = @("agency-vapid-private-key")
  # respond.io's webhook signing keys, separated by commas. Optional: without them the webhook takes
  # nothing and messages still arrive by the 15-minute read.
  "RESPONDIO_WEBHOOK_KEYS"  = @("agency-respondio-webhook-keys")
  "VENIO_CLIENT_ID"         = @("venio-client-id")
  "VENIO_CLIENT_SECRET"     = @("venio-client-secret")
  "VENIO_SUBSCRIPTION_KEY"  = @("venio-subscription-key")
  # The Marketing AI chat (2027-01-02): ChatGPT and Claude beside Gemini, picked as chips in the chat.
  # Optional: until a key exists its chip says "Not connected yet - add the key" and cannot be picked;
  # Gemini keeps working. Models are named in api/src/marketing-chat/marketing-chat.providers.ts.
  # ChatGPT: an OpenAI API key (platform.openai.com -> API keys).
  "OPENAI_API_KEY"          = @("agency-openai-api-key")
  # Claude: an Anthropic API key (Claude Console -> API keys). Opus 5.6 needs the organisation on
  # 30-day data retention (not zero data retention).
  "ANTHROPIC_API_KEY"       = @("agency-anthropic-api-key")
}

# A secret counts as usable only when it HAS an enabled version.
#
# `gcloud secrets describe` succeeds for a secret with no versions at all, and this used to be the
# whole check - so a secret somebody created now and intended to fill in later read as "ok", went
# into the deploy as `name:latest`, and Cloud Run then could not resolve `latest`. The revision
# fails to START, which is the worst kind of failure here: the preflight said ok, the build
# succeeded, and the service is down.
#
# Found 2026-10-30 before creating `agency-meta-ads-token` exactly that way.
function Test-SecretExists([string]$name) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  gcloud secrets describe $name --project $PROJECT --format="value(name)" | Out-Null
  $exists = ($LASTEXITCODE -eq 0)
  $usable = $false
  if ($exists) {
    $ver = gcloud secrets versions list $name --project $PROJECT --filter="state=ENABLED" --limit=1 --format="value(name)" 2>$null
    $usable = -not [string]::IsNullOrWhiteSpace($ver)
    if (-not $usable) {
      Write-Host ("    note    {0} exists but has no enabled version - treated as not created yet" -f $name) -ForegroundColor Yellow
    }
  }
  $ErrorActionPreference = $old
  return $usable
}

Write-Host "==> preflight: checking secrets before deploying ..." -ForegroundColor Cyan
$pairs   = @()
$missing = @()
foreach ($envName in $REQUIRED_SECRETS.Keys) {
  $secret = $REQUIRED_SECRETS[$envName]
  if (Test-SecretExists $secret) {
    $pairs += "$envName=${secret}:latest"
    Write-Host ("    ok      {0,-26} -> {1}" -f $envName, $secret) -ForegroundColor DarkGray
  } else {
    $missing += "$envName ($secret)"
    Write-Host ("    MISSING {0,-26} -> {1}" -f $envName, $secret) -ForegroundColor Red
  }
}
foreach ($envName in $OPTIONAL_SECRETS.Keys) {
  $found = $null
  foreach ($cand in $OPTIONAL_SECRETS[$envName]) {
    if (Test-SecretExists $cand) { $found = $cand; break }
  }
  if ($found) {
    $pairs += "$envName=${found}:latest"
    Write-Host ("    ok      {0,-26} -> {1}" -f $envName, $found) -ForegroundColor DarkGray
  } else {
    Write-Host ("    skip    {0,-26} (secret not created yet)" -f $envName) -ForegroundColor Yellow
  }
}

if ($missing.Count -gt 0) {
  Write-Host ""
  Write-Host "Stopping before deploy - $($missing.Count) required secret(s) missing:" -ForegroundColor Red
  $missing | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
  Write-Host "Deploying now would produce a revision without them (these flags replace the whole set)." -ForegroundColor Red
  exit 1
}
$SECRETS = ($pairs -join ",")

# ===== Environment (this flag REPLACES the whole set - see note 1 at the top) =====
$ENV_VARS = "GCS_BUCKET=$BUCKET,GCS_PRIVATE_BUCKET=$PRIVATE_BUCKET,ANALYTICS_PROVIDER=gemini,CORS_ORIGIN=*,JWT_ACCESS_TTL=15m,JWT_REFRESH_TTL=7d,CTN_WEBHOOK_URL=https://ctn-booking-mzapico4uq-as.a.run.app/api/v1/webhooks/agency-care,CTN_SSO_ISSUER=https://agency-care.chaithanin.com,CTN_SSO_AUDIENCE=ctn-bookingnow,CTN_APP_URL=https://booking.chaithanin.com,SUREMDM_BASE_URL=https://chaithanin.in.suremdm.io"
# respond.io is shown again since 2026-12-08, at the user's request ("sync https://app.respond.io/").
# It was hidden from 2026-10-26 by RESPONDIO_HIDDEN=true in this place. To hide it again, add
# ",RESPONDIO_HIDDEN=true" to ENV_VARS here and deploy: every page, route and the sync itself stop, and
# nothing is deleted. It belongs in THIS list and not in a one-off `gcloud run services update`,
# because --set-env-vars replaces the whole set: a var set by hand is silently dropped by the next
# deploy, which is how GCS_PRIVATE_BUCKET went missing once.
#
# RESPONDIO_CREATE_LEADS=true: every 15 minutes a respond.io contact that no customer matches becomes
# a new online lead, if it has a phone or an e-mail, is in a customer stage there (New Lead, Following
# Up, Qualified, Appointment, Booking / Deposit, Sold) and its messages have been read. Mail without a
# phone number that is still in New Lead, where every sender starts, is not taken. Nobody is
# notified about conversations that began before the first such run. To turn it off, delete the line
# and deploy: messages are still read and joined to the customers who exist, and the leads already made
# stay (customer_leads with data_source = 'respondio'). RESPONDIO_SYNC_DISABLED=true stops all reading.
$ENV_VARS += ",RESPONDIO_CREATE_LEADS=true"

# How long a deal may sit incomplete before its seller is reminded.
#
# Raised to 14 on 2026-10-27 at the owner's request, and back to 3 on 2026-10-30. What 14 did in
# practice: the backlog was stamped on 26 October, extending the grace did NOT restart that clock,
# so 14 days put the next reminder on 9 November - the deadline itself. The log tells the story:
# one send ever (26 Oct, 14 sellers), then 39 runs with 0 sent, 0 completed, and open deals growing
# 541 -> 562. Nobody was being chased at all. At 3 the existing backlog is due at once, so sellers
# are reminded with ten days left rather than on the day.
#
# It lives HERE for the same reason RESPONDIO_CREATE_LEADS does: --set-env-vars replaces the whole set,
# so a value set by hand with `gcloud run services update` takes effect at once and is then
# silently dropped by the next deploy. Change the number here to change it durably.
$ENV_VARS += ",DEAL_GRACE_DAYS=3"

# The Meta ad accounts the Marketing Report reads (owner, 4 Nov 2026 - ids from the owner's own
# notes; "Victoria = Marina Golden Bay" confirmed by the owner the same day).
#
# Ids, not secrets, so they belong here as a literal rather than in Secret Manager. The format is
# `Label=actId` pairs and `parseAccounts` strips any `act_` prefix.
#
# THIS IS HALF THE CONFIGURATION. The sync needs META_ADS_TOKEN as well, and that secret
# (agency-meta-ads-token) exists with no enabled version, so the connector stays off and the report
# keeps serving its committed snapshot. Both have to be present before any figure moves.
#
# A fourth account, 922511892789220, is in the owner's notes with no label. It is deliberately NOT
# here: a guessed label puts real spend under the wrong project and looks right doing it.
$ENV_VARS += ",META_AD_ACCOUNTS=Victoria - Marina Golden Bay=4294362140876199;Harmonia=1540294691175804;Online Marketing 2023=746251493535165"

# Staff may answer customers on WhatsApp (WA) and on Facebook and Instagram (DM) from the Unified Inbox
# (owner, 2026-12-08). They open the Send button only: nothing is sent unless a person presses it.
# Without these two lines the next deploy would switch replies off again, for the reason given above.
# To stop replies on a channel, delete its line and deploy.
$ENV_VARS += ",META_WA_REPLIES_ENABLED=true"
$ENV_VARS += ",META_DM_REPLIES_ENABLED=true"

# The Gemini model the three AI features call (owner, 2026-10-27). Pinned rather than left to the
# code's default so the id production uses is visible in the file that defines the deployment,
# instead of only in a fallback three services used to spell out one at a time.
# Read off ai.google.dev on the day: gemini-2.5-flash is NOT deprecated on the Gemini API (the
# surface this project uses - GEMINI_API_KEY, never GEMINI_VERTEX), but access to the 2.5 models is
# now limited to callers who have used them before, and 3.8 Flash is the stable model Google
# recommends. Full reasoning in api/src/common/gemini-model.ts.
$ENV_VARS += ",GEMINI_MODEL=gemini-3.8-flash"

# The employee assistant (owner, 2026-10-27). OFF until you turn it on: change false to true here
# and deploy. While it is off the server 404s every /assistant route, so the feature is not
# discoverable rather than visible-and-refusing, and the tab on /ai-center shows its error state.
# First release is administrators only - that is the @Roles line on the controller, not this switch.
$ENV_VARS += ",ASSISTANT_ENABLED=true"

# The search box's agent (owner, 2026-12-30: the search box as an agent chat that finds data and pages
# and prepares actions; everyone in the company, 2027-01-01). ON (owner, 2027-01-01: keep it on across
# deploys, once tried on a canary). To turn it off, change true to false here and deploy. Off, POST
# /search-agent/ask is a 404 and the search box works as before (it finds pages as well). It uses the same
# Gemini key, model and relay as the assistant, and their daily token ceiling together
# (ASSISTANT_DAILY_TOKEN_CEILING). See api/src/search-agent/search-agent.rules.ts.
$ENV_VARS += ",SEARCH_AGENT_ENABLED=true"

# Where the Gemini call is made FROM (owner, 2026-10-27).
#
# This service runs in asia-east2 (Hong Kong), next to its database, and Hong Kong is not on the
# Gemini API's list of supported countries - every direct call is refused with
# "User location is not supported for the API use." That is why no Gemini feature in this project
# has ever produced a successful call. Vertex AI would avoid it and the code supports it, but this
# project has no access to any Gemini publisher model there (404 in asia-southeast1 and
# us-central1 alike), which is a console action nobody has taken.
#
# So the call goes through services/gemini-relay, a private Cloud Run service in Singapore - which
# IS on the list - that does nothing but pass the request on. Unset this to go back to calling
# Gemini directly, which is right on a developer machine in Thailand and in any future deployment
# in a supported region. See api/src/assistant/gemini-call.ts.
$ENV_VARS += ",GEMINI_RELAY_URL=https://gemini-relay-1027220843311.asia-southeast1.run.app"

# Where the answer to an agency's discount request is sent (2026-12-21, AC-03). A person presses
# Approve, Adjust or Reject on the Discount Requests page and the result goes to Booking, signed with
# BOOKING_WEBHOOK_SECRET (above). Nothing is sent on its own. Delete the line and deploy to stop:
# decisions are then kept here and marked "Not sent", and an administrator can send them later.
# See docs/BOOKING_INTEGRATION.md section 8.
$ENV_VARS += ",BOOKING_BASE_URL=https://booking.chaithanin.com"

# Events (CEMS) inside Agency Care (2026-12-12). These were set by hand on the Events canary
# (agency-care-01570-woq); they live HERE now because --set-env-vars replaces the whole set, and a
# deploy without them turned the module off and dropped the ticket key. See docs/EVENTS_MODULE.md.
#   EVENTS_ENABLED=1            the module on: evt_* tables made at startup (idempotent), /api/events,
#                               the public pages, the delivery/reminder jobs and the LINE branch.
#   EVENTS_PUBLIC_URL           the address put in LINE messages and QR images sent to guests: the one
#                               of the staff app (owner, 2026-12-16). event.chaithanin.com opens the
#                               same pages, and links sent earlier with the run.app address still work.
#   EVENTS_LINE_DAILY_BUDGET    the most Events LINE messages sent in a day. Events LINE messages also
#                               obey the Notification Center switch events_line, which is OFF by default.
$ENV_VARS += ",EVENTS_ENABLED=1"
$ENV_VARS += ",EVENTS_PUBLIC_URL=https://agency.chaithanin.com"
$ENV_VARS += ",EVENTS_LINE_DAILY_BUDGET=1000"

# ---------------------------------------------------------------------------------------------
# Marketing Report - live figures from Meta (owner, 2026-10-30). OFF until the two lines below
# are uncommented, and that is deliberate: the report falls back to its committed snapshot and
# says so on the page, so this ships without a credential and nothing waits on one.
#
# To switch it on:
#   1. In Meta Business Suite create a SYSTEM USER with `ads_read` on all three ad accounts and
#      generate a long-lived token.
#   2. Store it - never paste a token into this file or into chat:
#        gcloud secrets create agency-meta-ads-token --project gtg-crm-499607 --replication-policy=automatic
#        # then add the value from a file, so it is not in your shell history:
#        gcloud secrets versions add agency-meta-ads-token --project gtg-crm-499607 --data-file=token.txt
#        Remove-Item token.txt
#   3. Put the real account ids in META_AD_ACCOUNTS below - the LABELS are what the report groups
#      and colours by, so they must stay exactly these three.
#   4. Uncomment the META_AD_ACCOUNTS line below and deploy. The TOKEN needs no change here - it
#      is already declared in $OPTIONAL_SECRETS above and is picked up as soon as the secret
#      exists. The sync runs at 06:40 Bangkok; an admin can also press Sync now, which calls
#      POST /api/marketing-report/sync.
#
# A token is long-lived, not eternal. When Meta answers code 190 the client latches, logs once
# and stops asking - and only a DEPLOY applies a replacement, because Cloud Run reads a secret
# when an instance starts. The same lesson SureMDM taught this project.
#
# $ENV_VARS += ",META_AD_ACCOUNTS=Victoria=XXXXXXXXXX,Harmonia=XXXXXXXXXX,GTG=XXXXXXXXXX"
# ---------------------------------------------------------------------------------------------

# ===== Stamp the build with the commit it came from =====
#
# A canary with no frontend change cannot be told from production by looking at it. On 2026-11-04
# a deploy that only added a guard to one controller left the bundle byte-identical, added no
# route, and changed no unauthenticated response - so the only honest answers to "is the new code
# actually on this revision" were the image digest (which proves a build happened, not what is in
# it) and the promise that the tree was clean. That is not a check, it is a hope.
#
# COMMIT_SHA closes it. /api/health is @Public, so a canary can be asked directly, with no login
# and before any traffic moves. The repository is private, so the sha tells an outsider nothing.
#
# "-dirty" is the half that matters. Deploying from a tree with uncommitted changes is normal here;
# what is not acceptable is a revision that NAMES a commit it was not built from. A stamp that can
# lie is worse than no stamp, because it is believed.
#
# It asks about BUILD_PATHS and not the whole repository, which is the difference between a flag
# that means something and one that is always on. The first stamped deploy came out "-dirty" from a
# modified agency-mobile submodule pointer, two stray .zip files, two loose .ps1 scripts and an
# untracked booking/ - none of which change what the service does, and none of which clean
# themselves up. A flag that is always set is read as noise and then not read at all, which leaves
# it no better than the absent marker it replaced.
#
# These are the paths the running service is built from: the pnpm workspace (shared, api, web) with
# its manifests and lockfile, the image recipe, the entrypoint, this script because it decides the
# revision's environment, and .gcloudignore because it decides what is uploaded at all. Something
# changed here changes the service; something changed outside it does not. Keep this list in step
# with the Dockerfile - it uses COPY . ., so the honest question is not "what is copied" but "what
# can alter behaviour".
$BUILD_PATHS = @(
  "api", "web", "shared",
  "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml",
  "Dockerfile", "startup.sh", "deploy.ps1", ".gcloudignore"
)
$SHA = (& git rev-parse --short=12 HEAD 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $SHA) {
  $SHA = "unknown"
} else {
  $SHA = $SHA.Trim()
  $DIRTY = (& git status --porcelain -- $BUILD_PATHS 2>$null)
  if ($DIRTY) {
    $SHA = "$SHA-dirty"
    Write-Host ""
    Write-Host "==> build inputs differ from HEAD - this revision is stamped -dirty:" -ForegroundColor Yellow
    $DIRTY -split "`n" | Where-Object { $_ } | ForEach-Object { Write-Host "      $_" -ForegroundColor Yellow }
  }
}
$ENV_VARS += ",COMMIT_SHA=$SHA"
Write-Host ""
Write-Host "==> this build is stamped COMMIT_SHA=$SHA (read it back at /api/health)" -ForegroundColor Cyan

if ($RunMigrationJob) {
  $ENV_VARS += ",MIGRATIONS_ON_BOOT=false"
  Write-Host ""
  Write-Host "==> -RunMigrationJob: database changes run as their own step after the build;" -ForegroundColor Cyan
  Write-Host "    the new revision starts with MIGRATIONS_ON_BOOT=false." -ForegroundColor Cyan
}

# ===== Traffic guard: this script promises to touch nothing, so check that it didn't =====
#
# On 2026-10-30 production silently went backwards. Traffic had been cut over to 01209-cey and
# verified - the right revision, the right bundle on agency.chaithanin.com. An hour later, after
# this script ran to put up the NEXT canary, the serving revision was 01207-rix again and the
# feature that had been live was gone from the site. Nobody ran update-traffic. The deploy below
# uses --no-traffic --tag, which is documented to leave the split alone, and the audit log does
# not record the traffic block, so the cause is still unknown.
#
# The cause can stay unknown. What must not stay true is that it happens WITHOUT ANYONE NOTICING:
# a canary left up overnight would have taken production back a revision until somebody happened
# to look. So the split is fingerprinted before the deploy and checked after it. Restoring it is
# not a new decision - "deploy a 0% canary" means the live split is none of this script's
# business, and putting back what this script moved is how that promise is kept.
#
# Only entries actually serving traffic count. The canary's own tag entry carries a revision name
# and no percent, so it is filtered out - otherwise adding the tag would read as a change every
# single run and the warning would mean nothing.
function Get-TrafficFingerprint {
  $eap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  # --flatten is what makes this ONE LINE PER TRAFFIC ENTRY. Without it gcloud prints a single
  # line whose columns are semicolon-joined lists - "rev-a;rev-b" and "100;" - which parses to
  # nothing and made this function return null on its very first real run, the moment a canary tag
  # existed alongside the serving revision. It read correctly with one entry, which is exactly the
  # case that never needs a guard.
  $raw = gcloud run services describe $SERVICE --project $PROJECT --region $REGION `
    --flatten="status.traffic[]" `
    --format="csv[no-heading](status.traffic.revisionName,status.traffic.percent)" 2>$null
  $ErrorActionPreference = $eap
  if ($LASTEXITCODE -ne 0) { return $null }   # could not read it: say so rather than invent "unchanged"
  $parts = @()
  foreach ($line in @($raw)) {
    $f = ($line -replace "`r", "").Split(",")
    if ($f.Count -ge 2 -and $f[1] -match '^\d+$' -and [int]$f[1] -gt 0) { $parts += "$($f[0])=$($f[1])" }
  }
  if (-not $parts.Count) { return $null }
  return (($parts | Sort-Object) -join " ")
}

$TRAFFIC_BEFORE = Get-TrafficFingerprint
if ($TRAFFIC_BEFORE) {
  Write-Host ""
  Write-Host "==> live traffic before this deploy: $TRAFFIC_BEFORE" -ForegroundColor DarkGray
} else {
  Write-Host ""
  Write-Host "==> could not read the live traffic split - the check after the deploy will be skipped." -ForegroundColor Yellow
}

# ===== Deploy as a 0% canary (built from the Dockerfile on Cloud Build) =====
Write-Host ""
Write-Host "==> deploying $SERVICE to Cloud Run ($REGION) as a 0% canary ..." -ForegroundColor Cyan
# PowerShell 5.1 turns a native command's stderr into an ErrorRecord, and with
# $ErrorActionPreference = "Stop" that aborts this script even when gcloud is only printing
# progress. The exit-code check below is what actually decides whether the deploy worked, so the
# call runs with Continue - the same window Test-SecretExists above opens for the same reason.
# Memory is 1Gi since 2026-12-15. At 512Mi the live revision sat at about 495 MiB and was killed 5
# times in 14 days. There is one instance, so each time everybody was disconnected at once.
#
# CPU is always allocated since 2027-01-01 (--no-cpu-throttling; owner: "Both A and B"). Without it
# Cloud Run gives the instance CPU only while it serves a request. The start-up database steps run
# in the background after the server listens, so a 0% canary that nobody called crawled through
# them. Across 94 starts from 10 to 31 Dec, every start that served requests meanwhile finished in
# 8-70 s, and every start with 0-1 requests took 333-552 s. The same throttling slows the scheduled
# jobs at night, when nobody is using the app. The cost: the instance is billed for its CPU all the
# time, not only during requests. Moving traffic back to a revision made before this flag brings
# the throttling back with it.
#
# A fixed outgoing address since 2027-01-02 (owner: "Fixed address + Mango allows it"). From 31 Dec
# 2026, 06:08-10:00 Bangkok, Mango stopped accepting connections from Google Cloud's shared
# addresses: every sync ended "fetch failed" after the 10 s connect timeout, while the office
# reached Mango in 0.2 s. All the service's outgoing traffic now leaves through Cloud NAT
# agency-care-nat (router agency-care-router, asia-east2) on the reserved address
# agency-care-egress = 34.92.151.157, which Mango is asked to allow. Without these three flags a
# deploy goes back to the shared addresses and Mango stops again.
$eapDeploy = $ErrorActionPreference
$ErrorActionPreference = "Continue"
gcloud run deploy $SERVICE `
  --source . `
  --project $PROJECT `
  --region $REGION `
  --allow-unauthenticated `
  --memory 1Gi `
  --cpu 1 `
  --no-cpu-throttling `
  --min-instances 1 `
  --network default `
  --subnet default `
  --vpc-egress all-traffic `
  --add-cloudsql-instances $SQL_CONN `
  --no-traffic `
  --tag $TAG `
  --set-env-vars $ENV_VARS `
  --set-secrets $SECRETS
$ErrorActionPreference = $eapDeploy

# A failed build still leaves the previous revision as the newest one, so without
# this check the script cheerfully reports the OLD revision as a fresh canary and
# tells you to cut traffic over to it. Stop here instead.
if ($LASTEXITCODE -ne 0) {
  Write-Host ""
  Write-Host "Deploy failed - no new revision was created and traffic is untouched." -ForegroundColor Red
  Write-Host "Check the build log:" -ForegroundColor Red
  Write-Host "   gcloud builds list --project $PROJECT --region $REGION --limit 1"
  exit 1
}

$REV = gcloud run revisions list --service $SERVICE --project $PROJECT --region $REGION `
  --format="value(metadata.name)" --sort-by="~metadata.creationTimestamp" --limit 1

# ===== Traffic guard, part 2: did the deploy move the live split? =====
# See the long note above Get-TrafficFingerprint. A silent rollback is the failure this catches.
if ($TRAFFIC_BEFORE) {
  $TRAFFIC_AFTER = Get-TrafficFingerprint
  if (-not $TRAFFIC_AFTER) {
    Write-Host ""
    Write-Host "!! Could not read the traffic split after the deploy. Check it by hand:" -ForegroundColor Yellow
    Write-Host "   gcloud run services describe $SERVICE --project $PROJECT --region $REGION --format=`"value(status.traffic)`""
  }
  elseif ($TRAFFIC_AFTER -ne $TRAFFIC_BEFORE) {
    Write-Host ""
    Write-Host "!! THE DEPLOY MOVED LIVE TRAFFIC. This script is not supposed to." -ForegroundColor Red
    Write-Host "   before : $TRAFFIC_BEFORE" -ForegroundColor Red
    Write-Host "   after  : $TRAFFIC_AFTER" -ForegroundColor Red
    Write-Host "   Putting it back ..." -ForegroundColor Yellow
    # --to-revisions takes the same rev=pct pairs the fingerprint already holds, comma separated.
    $restore = ($TRAFFIC_BEFORE -replace " ", ",")
    $eapR = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    gcloud run services update-traffic $SERVICE --project $PROJECT --region $REGION --to-revisions $restore 2>&1 | Out-Null
    $ErrorActionPreference = $eapR
    $TRAFFIC_FIXED = Get-TrafficFingerprint
    if ($TRAFFIC_FIXED -eq $TRAFFIC_BEFORE) {
      Write-Host "   restored: $TRAFFIC_FIXED" -ForegroundColor Green
      Write-Host "   The canary is still at 0%. Nothing else changed." -ForegroundColor Green
    } else {
      # Do not pretend this is fine. Production is serving something nobody chose.
      Write-Host ""
      Write-Host "!! RESTORE FAILED - production is serving '$TRAFFIC_FIXED', not '$TRAFFIC_BEFORE'." -ForegroundColor Red
      Write-Host "   Put it back by hand before doing anything else:" -ForegroundColor Red
      Write-Host "   gcloud run services update-traffic $SERVICE --project $PROJECT --region $REGION --to-revisions $restore"
      exit 1
    }
  }
  else {
    Write-Host "==> traffic unchanged by the deploy: $TRAFFIC_AFTER" -ForegroundColor DarkGray
  }
}

# ===== #13.2 - database changes as their own step (only with -RunMigrationJob) =====
# Runs the same idempotent statements the app runs at startup, once, from the image just built.
# The canary takes no traffic, so it doesn't matter that it came up a minute before this finishes.
if ($RunMigrationJob) {
  $JOB = "$SERVICE-migrate"
  $IMG = gcloud run revisions describe $REV --project $PROJECT --region $REGION --format="value(spec.containers[0].image)"
  $SA  = gcloud run services describe $SERVICE --project $PROJECT --region $REGION --format="value(spec.template.spec.serviceAccountName)"
  Write-Host ""
  Write-Host "==> database changes: running $JOB from $REV ..." -ForegroundColor Cyan
  gcloud run jobs deploy $JOB `
    --image $IMG `
    --project $PROJECT `
    --region $REGION `
    --service-account $SA `
    --command node `
    --args dist/migrate.js `
    --set-cloudsql-instances $SQL_CONN `
    --set-secrets "DATABASE_URL=agency-database-url:latest" `
    --memory 512Mi `
    --max-retries 0 `
    --task-timeout 900s
  if ($LASTEXITCODE -eq 0) {
    gcloud run jobs execute $JOB --project $PROJECT --region $REGION --wait
  }
  if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "The database step did not finish cleanly - stopping here." -ForegroundColor Red
    Write-Host "The canary $REV stays at 0% and live traffic is untouched. Its log says which step:" -ForegroundColor Red
    Write-Host "   gcloud logging read 'resource.type=`"cloud_run_job`" AND resource.labels.job_name=`"$JOB`"' --project $PROJECT --freshness=30m --limit 50 --format=`"value(textPayload)`""
    Write-Host "To go back to the old way, deploy again without -RunMigrationJob." -ForegroundColor Red
    exit 1
  }
  Write-Host "==> database changes done" -ForegroundColor Green
}

Write-Host ""
Write-Host "==> canary is up: $REV (still receiving 0% of traffic)" -ForegroundColor Green
Write-Host ""
if ($RunMigrationJob) {
  Write-Host "1) Warm it (the database step already ran). Hit it about 40 times:" -ForegroundColor Cyan
} else {
  Write-Host "1) Warm it first - migrations finish in the background after startup," -ForegroundColor Cyan
  Write-Host "   so an idle 0% revision never gets there. Hit it about 40 times:" -ForegroundColor Cyan
}
Write-Host "   https://$TAG---$SERVICE-oohrdxzlwq-df.a.run.app/api/health"
Write-Host ""
Write-Host "2) Confirm the migrations ran:" -ForegroundColor Cyan
Write-Host "   gcloud run services logs read $SERVICE --project $PROJECT --region $REGION | Select-String 'tables ready'"
Write-Host ""
Write-Host "3) Only then switch traffic, pinned to that revision (never --to-latest):" -ForegroundColor Cyan
Write-Host "   gcloud run services update-traffic $SERVICE --project $PROJECT --region $REGION --to-revisions $REV=100 --remove-tags $TAG"
Write-Host ""
# Deliberately NOT "the same command with the previous revision name" any more. That
# sentence was true and it is how production was rolled back by accident on 2026-11-10:
# a ready-made traffic command sitting in the scrollback, one Enter away, with nothing
# asking and nothing saying what was about to stop being served. rollback.ps1 reads the
# live state first and will not move anything until the revision name is typed out.
Write-Host "To roll back, do NOT re-run the line above with another revision name:" -ForegroundColor DarkGray
Write-Host "   .\rollback.ps1              # proposes the previous revision, asks before moving anything" -ForegroundColor DarkGray
Write-Host "   .\rollback.ps1 -To <rev>    # roll back to one you name" -ForegroundColor DarkGray
Write-Host "   .\rollback.ps1 -DryRun      # show what it would do and change nothing" -ForegroundColor DarkGray
