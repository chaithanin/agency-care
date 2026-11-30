# create-staging.ps1 - the Agency Care staging environment (owner's decision, 27 Nov 2026).
#
#   A second database on the EXISTING Cloud SQL instance, and a Cloud Run service of its own.
#   Staging gets its own service account, its own secrets and its own storage buckets. It can read
#   NONE of production's secrets, and production's data is not copied into it: it starts empty,
#   with one admin you choose. So nothing on staging can message a real customer or a real
#   member of staff, and nothing there touches a production row.
#
# Run it from the repo folder, in PowerShell, as yourself:
#     cd D:\github\agency-care
#     powershell -NoProfile -ExecutionPolicy Bypass -File .\staging\create-staging.ps1 -Account <your gcloud account> -AdminEmail <the staging admin login>
#
# It asks for the staging admin's password (typed, not shown). Every other secret is generated
# here and goes straight into Secret Manager; none is printed. Safe to run again: every step checks
# first and skips what already exists.
#
# Load: production's database server is small (db-g1-small) and already drops connections a few
# times a day. Staging is held to ONE instance, scaled to zero when idle, so it adds at most a
# handful of connections, and none while nobody uses it.
#
# To remove staging completely later (asks nothing - read it first):
#     gcloud run services delete agency-care-staging --region asia-east2 --project gtg-crm-499607
#     gcloud sql databases delete agency_care_staging --instance agency-care-db --project gtg-crm-499607
#     gcloud sql users delete agency_staging --instance agency-care-db --project gtg-crm-499607

param(
  [Parameter(Mandatory = $true)][string]$Account,
  [Parameter(Mandatory = $true)][string]$AdminEmail
)

$ErrorActionPreference = "Stop"
$env:CLOUDSDK_CORE_ACCOUNT = $Account

$PROJECT   = "gtg-crm-499607"
$REGION    = "asia-east2"
$INSTANCE  = "agency-care-db"
$SQL_CONN  = "${PROJECT}:${REGION}:${INSTANCE}"
$SERVICE   = "agency-care-staging"
$DB        = "agency_care_staging"
$DB_USER   = "agency_staging"
$SA_NAME   = "agency-care-staging"
$SA        = "$SA_NAME@$PROJECT.iam.gserviceaccount.com"
$BUCKET         = "agency-care-staging-uploads-$PROJECT"
$PRIVATE_BUCKET = "agency-care-staging-private-$PROJECT"
$S_DB      = "agency-staging-database-url"
$S_ACCESS  = "agency-staging-jwt-access"
$S_REFRESH = "agency-staging-jwt-refresh"
$S_KEY     = "agency-staging-integration-token-key"

# ----- run only from the repo folder (--source . uploads the CURRENT folder) -----
if (-not (Test-Path ".\Dockerfile") -or -not (Test-Path ".\api")) {
  Write-Host "Run this from D:\github\agency-care - nothing was done." -ForegroundColor Red
  exit 1
}

function Step($text) { Write-Host ""; Write-Host "==> $text" -ForegroundColor Cyan }
function Ok($text) { Write-Host "    $text" -ForegroundColor Green }
function Skip($text) { Write-Host "    $text" -ForegroundColor DarkGray }

# gcloud writes progress to stderr; PowerShell 5.1 would stop on it. Exit codes decide instead.
# NOT named "Gc": that is a built-in alias of Get-Content, and an alias wins over a function of the
# same name - the first run stopped at step 1 calling Get-Content with gcloud's arguments.
function Invoke-Gcloud {
  $eap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
  $out = & gcloud @args 2>&1
  $code = $LASTEXITCODE; $ErrorActionPreference = $eap
  return @{ code = $code; out = ($out | Out-String) }
}
function Must($r, $what) {
  if ($r.code -ne 0) { Write-Host $r.out; Write-Host "Stopped at: $what" -ForegroundColor Red; exit 1 }
}

# A random value that never appears on screen. Letters and digits only, so it is safe in a URL.
function New-Secret([int]$length) {
  $chars = [char[]]"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  $bytes = New-Object byte[] $length
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}

# A secret is written from a temp file with NO trailing newline (a piped string would carry one,
# and a newline at the end of DATABASE_URL breaks the connection settings startup.sh appends).
function Set-SecretValue([string]$name, [string]$value) {
  $tmp = [IO.Path]::GetTempFileName()
  try {
    [IO.File]::WriteAllText($tmp, $value)
    $exists = (Invoke-Gcloud secrets describe $name --project $PROJECT).code -eq 0
    if ($exists) { Must (Invoke-Gcloud secrets versions add $name --data-file=$tmp --project $PROJECT) "secret $name" }
    else { Must (Invoke-Gcloud secrets create $name --data-file=$tmp --replication-policy=automatic --project $PROJECT) "secret $name" }
  } finally { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
}

Step "1/9 service account $SA"
if ((Invoke-Gcloud iam service-accounts describe $SA --project $PROJECT).code -eq 0) { Skip "exists" }
else {
  Must (Invoke-Gcloud iam service-accounts create $SA_NAME --display-name "Agency Care staging" --project $PROJECT) "service account"
  Ok "created"
}
Must (Invoke-Gcloud projects add-iam-policy-binding $PROJECT --member "serviceAccount:$SA" --role roles/cloudsql.client --condition=None --quiet) "Cloud SQL client role"
Ok "can connect to Cloud SQL (and nothing else in the project)"

Step "2/9 database $DB on $INSTANCE (production's instance; production's database is not touched)"
if ((Invoke-Gcloud sql databases describe $DB --instance $INSTANCE --project $PROJECT).code -eq 0) { Skip "exists" }
else { Must (Invoke-Gcloud sql databases create $DB --instance $INSTANCE --project $PROJECT) "database"; Ok "created" }

Step "3/9 database user $DB_USER and the DATABASE_URL secret"
$userExists = ((Invoke-Gcloud sql users list --instance $INSTANCE --project $PROJECT --format "value(name)").out -split "\s+") -contains $DB_USER
$urlExists = (Invoke-Gcloud secrets describe $S_DB --project $PROJECT).code -eq 0
if ($userExists -and $urlExists) { Skip "both exist" }
else {
  $pw = New-Secret 32
  if ($userExists) { Must (Invoke-Gcloud sql users set-password $DB_USER --instance $INSTANCE --password $pw --project $PROJECT) "user password" }
  else { Must (Invoke-Gcloud sql users create $DB_USER --instance $INSTANCE --password $pw --project $PROJECT) "database user" }
  Set-SecretValue $S_DB "postgresql://${DB_USER}:${pw}@localhost/${DB}?host=/cloudsql/${SQL_CONN}"
  $pw = $null
  Ok "user and secret $S_DB ready (the password was never shown)"
}

Step "4/9 staging's own login and encryption secrets"
foreach ($pair in @(@($S_ACCESS, 64), @($S_REFRESH, 64), @($S_KEY, 48))) {
  if ((Invoke-Gcloud secrets describe $pair[0] --project $PROJECT).code -eq 0) { Skip "$($pair[0]) exists" }
  else { Set-SecretValue $pair[0] (New-Secret $pair[1]); Ok "$($pair[0]) created" }
}
foreach ($s in @($S_DB, $S_ACCESS, $S_REFRESH, $S_KEY)) {
  Must (Invoke-Gcloud secrets add-iam-policy-binding $s --member "serviceAccount:$SA" --role roles/secretmanager.secretAccessor --project $PROJECT --quiet) "access to $s"
}
Ok "staging reads these four secrets and no others"

Step "5/9 storage buckets"
foreach ($b in @($BUCKET, $PRIVATE_BUCKET)) {
  if ((Invoke-Gcloud storage buckets describe "gs://$b" --project $PROJECT).code -eq 0) { Skip "$b exists" }
  else { Must (Invoke-Gcloud storage buckets create "gs://$b" --location $REGION --uniform-bucket-level-access --project $PROJECT) "bucket $b"; Ok "$b created" }
  Must (Invoke-Gcloud storage buckets add-iam-policy-binding "gs://$b" --member "serviceAccount:$SA" --role roles/storage.objectAdmin --project $PROJECT) "bucket access $b"
}
# the uploads bucket is public, as production's is (it holds files meant to be shared by link)
Must (Invoke-Gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member allUsers --role roles/storage.objectViewer --project $PROJECT) "public read on $BUCKET"
Ok "buckets ready; the private one is readable only by staging"

$ENV_VARS = @(
  "GCS_BUCKET=$BUCKET", "GCS_PRIVATE_BUCKET=$PRIVATE_BUCKET", "CORS_ORIGIN=*", "JWT_ACCESS_TTL=15m", "JWT_REFRESH_TTL=7d",
  "RESPONDIO_HIDDEN=true",
  # nothing is written to Meta from staging until you turn this off on purpose (to test a test Page)
  "META_WRITES_DISABLED=true",
  # replaced with true in step 8, once step 7 has created the tables
  "MIGRATIONS_ON_BOOT=false"
) -join ","
$SECRETS = "DATABASE_URL=${S_DB}:latest,JWT_ACCESS_SECRET=${S_ACCESS}:latest,JWT_REFRESH_SECRET=${S_REFRESH}:latest,INTEGRATION_TOKEN_KEY=${S_KEY}:latest"

# Order matters (2026-11-30). The app reads its tables while it starts (ChatService touches "users"),
# so a service deployed onto an EMPTY database exits and the deploy fails - the first run stopped
# exactly there. So: build the image on its own, create the tables with jobs that use that image,
# and only then deploy the service.
$IMG_REPO = "$REGION-docker.pkg.dev/$PROJECT/cloud-run-source-deploy/$SERVICE"
$TAG = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmss")
$IMG = "${IMG_REPO}:$TAG"

function Run-Job($name, $command, $argsCsv, $extraEnv) {
  $a = @("run", "jobs", "deploy", $name, "--image", $IMG, "--project", $PROJECT, "--region", $REGION, "--service-account", $SA,
         "--command", $command, "--args", $argsCsv, "--set-cloudsql-instances", $SQL_CONN, "--set-secrets", $SECRETS,
         "--memory", "1Gi", "--max-retries", "0", "--task-timeout", "1200s")
  if ($extraEnv) { $a += @("--set-env-vars", $extraEnv) }
  Must (Invoke-Gcloud @a) "job $name"
  $eap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
  gcloud run jobs execute $name --project $PROJECT --region $REGION --wait
  $code = $LASTEXITCODE; $ErrorActionPreference = $eap
  if ($code -ne 0) {
    Write-Host "Stopped at: $name. Its log:" -ForegroundColor Red
    Write-Host "   gcloud logging read 'resource.type=`"cloud_run_job`" AND resource.labels.job_name=`"$name`"' --project $PROJECT --freshness=30m --limit 80 --format=`"value(textPayload)`""
    exit 1
  }
}

# Already up from an earlier run? Then steps 6-8 are done: `db push` on a database the start-up steps
# have already written to would want to drop their tables (data_fixups, ...), so it is not repeated.
$URL = (Invoke-Gcloud run services describe $SERVICE --project $PROJECT --region $REGION --format "value(status.url)").out.Trim()
$alive = $false
if ($URL -like "https://*") {
  try { $alive = (Invoke-WebRequest -UseBasicParsing "$URL/api/health" -TimeoutSec 60).StatusCode -eq 200 } catch { $alive = $false }
}
if ($alive) {
  $IMG = (Invoke-Gcloud run services describe $SERVICE --project $PROJECT --region $REGION --format "value(spec.template.spec.containers[0].image)").out.Trim()
  Step "6-8/9 staging is already up at $URL - build, tables and deploy skipped"
} else {
Step "6/9 build the image $IMG (about 5 minutes)"
$eap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
gcloud builds submit . --tag $IMG --project $PROJECT --region $REGION
$code = $LASTEXITCODE; $ErrorActionPreference = $eap
if ($code -ne 0) { Write-Host "Stopped at: build" -ForegroundColor Red; exit 1 }
Ok "built"


Step "7/9 tables: the whole schema, then every change since (first run only)"
# `prisma db push`, not `migrate deploy`: production grew many tables outside the migrations folder
# (customer_leads, holding_units, ...), so the migrations alone leave an empty database short and the
# start-up steps fail on the missing tables. schema.prisma is the full picture. This job only ever
# sees staging's DATABASE_URL secret; it refuses a change that would lose data.
Run-Job "$SERVICE-schema" "npx" "prisma,db,push,--skip-generate" $null
Ok "whole schema applied"
Run-Job "$SERVICE-migrate" "node" "dist/migrate.js" $null
Ok "every later change applied (the same statements production runs at start-up)"

Step "8/9 deploy $SERVICE from that image"
# The tables exist now, so it migrates at start-up like production from the first boot.
$ENV_VARS = $ENV_VARS -replace "MIGRATIONS_ON_BOOT=false", "MIGRATIONS_ON_BOOT=true"
$eap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
gcloud run deploy $SERVICE --image $IMG --project $PROJECT --region $REGION --service-account $SA `
  --allow-unauthenticated --memory 512Mi --cpu 1 --min-instances 0 --max-instances 1 `
  --add-cloudsql-instances $SQL_CONN --set-env-vars $ENV_VARS --set-secrets $SECRETS
$code = $LASTEXITCODE; $ErrorActionPreference = $eap
if ($code -ne 0) { Write-Host "Stopped at: deploy" -ForegroundColor Red; exit 1 }
$URL = (Invoke-Gcloud run services describe $SERVICE --project $PROJECT --region $REGION --format "value(status.url)").out.Trim()
Must (Invoke-Gcloud run services update $SERVICE --project $PROJECT --region $REGION --update-env-vars "APP_URL=$URL") "APP_URL"
Ok "up at $URL"
}

Step "9/9 one super admin"
# Already done on an earlier run? The job refuses a database that has users, so ask first.
$S_ADMIN = "agency-staging-admin-password"
if ((Invoke-Gcloud secrets describe $S_ADMIN --project $PROJECT).code -eq 0 -and $env:STAGING_ADMIN_AGAIN -ne "1") {
  Skip "an admin password was set on an earlier run - skipped (set STAGING_ADMIN_AGAIN=1 to try again)"
} else {
  $sec = Read-Host -AsSecureString "Password for the staging admin $AdminEmail (at least 10 characters)"
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
  if ($plain.Length -lt 10) { Write-Host "Too short - run the script again; finished steps are skipped or repeated safely." -ForegroundColor Red; exit 1 }
  # the password goes to the job as a secret version of its own, never as a visible environment variable
  Set-SecretValue $S_ADMIN $plain
  $plain = $null
  Must (Invoke-Gcloud secrets add-iam-policy-binding $S_ADMIN --member "serviceAccount:$SA" --role roles/secretmanager.secretAccessor --project $PROJECT --quiet) "access to $S_ADMIN"
  # ONE super admin and nothing else (not seed.ts: it adds sample logins with a known password, and
  # this URL is on the internet). Refuses if the database already has users.
  $SECRETS_ADMIN = "$SECRETS,STAGING_ADMIN_PASSWORD=${S_ADMIN}:latest"
  $a = @("run", "jobs", "deploy", "$SERVICE-admin", "--image", $IMG, "--project", $PROJECT, "--region", $REGION, "--service-account", $SA,
         "--command", "npx", "--args", "ts-node,prisma/staging-admin.ts", "--set-cloudsql-instances", $SQL_CONN, "--set-secrets", $SECRETS_ADMIN,
         "--set-env-vars", "STAGING_ADMIN_EMAIL=$AdminEmail", "--memory", "1Gi", "--max-retries", "0", "--task-timeout", "1200s")
  Must (Invoke-Gcloud @a) "job $SERVICE-admin"
  $eap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
  gcloud run jobs execute "$SERVICE-admin" --project $PROJECT --region $REGION --wait
  $code = $LASTEXITCODE; $ErrorActionPreference = $eap
  if ($code -ne 0) { Write-Host "Stopped at: the admin (see the job's log in the Cloud Console)" -ForegroundColor Red; exit 1 }
  Ok "super admin $AdminEmail created - the only login on staging; add test users on the Users page"
}

$health = try { (Invoke-WebRequest -UseBasicParsing "$URL/api/health" -TimeoutSec 60).Content } catch { $_.Exception.Message }
Write-Host ""
Write-Host "Staging is ready: $URL" -ForegroundColor Green
Write-Host "Health: $health"
Write-Host "Sign in with $AdminEmail. To deploy new code to staging later, from this folder:"
Write-Host "   gcloud run deploy $SERVICE --source . --project $PROJECT --region $REGION"
