# deploy.ps1 — deploy Agency Care ขึ้น Google Cloud Run (DB = Cloud SQL)
# Migration: รันตอนแอปบูตผ่าน PrismaService (CREATE TABLE IF NOT EXISTS) ไม่ทำใน script นี้
#
# ════════════════════════════════════════════════════════════════════════
#  สองเรื่องที่เคยทำระบบจริงพังมาแล้ว อย่าแก้กลับ
#
#  1) --set-env-vars กับ --set-secrets "เขียนทับทั้งชุด" ตัวไหนไม่อยู่ในบรรทัด
#     ตัวนั้นหลุดทันที เคยเกิดกับ GCS_PRIVATE_BUCKET → รูปที่อัปโหลดหลังจากนั้น
#     ลงดิสก์คอนเทนเนอร์ แล้วหายถาวรตอนขึ้น revision ใหม่ (กู้ไม่ได้)
#     ด้านล่างจึงมี preflight ตรวจ secret ทุกตัวก่อน ถ้าขาดจะหยุดก่อน deploy
#
#  2) script นี้ "ไม่สลับทราฟฟิกให้เอง" — deploy ขึ้นเป็น canary ที่ 0% ก่อน
#     ห้ามใช้ update-traffic --to-latest เพราะเป็นสาเหตุที่ build ผิดตัว
#     ยึดทราฟฟิกไปเมื่อเช้า ให้ตรวจ canary แล้วสลับแบบ pinned revision
#     (คำสั่งพิมพ์ให้ตอนจบ)
# ════════════════════════════════════════════════════════════════════════
$ErrorActionPreference = "Stop"

# ===== ค่าคงที่ =====
$PROJECT  = "gtg-crm-499607"
$REGION   = "asia-east2"
$SERVICE  = "agency-care"
$BUCKET   = "agency-care-uploads-$PROJECT"           # public bucket (save → public URL)
$PRIVATE_BUCKET = "agency-care-private-$PROJECT"      # private bucket (savePrivate → auth-gated proxy)
$SQL_CONN = "${PROJECT}:${REGION}:agency-care-db"   # Cloud SQL instance connection name
$TAG      = "canary"

# ===== secret ที่ต้องมีครบ =====
# ถ้าขาดตัวใดตัวหนึ่ง deploy จะหยุดก่อน ไม่ปล่อยให้ revision ใหม่ขึ้นแบบ env หาย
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
  # สองตัวนี้เคยตกหล่น — respond.io sync และการส่ง LINE ดับเงียบ ๆ ทั้งคู่
  "RESPONDIO_API_TOKEN"       = "respondio-api-token"
  "LINE_CHANNEL_ACCESS_TOKEN" = "agency-line-token"
}

# ===== secret ที่ "มีก็ต่อให้ ไม่มีก็ข้าม" =====
# ใส่ชื่อที่เป็นไปได้หลายชื่อ เจอชื่อไหนก่อนใช้ชื่อนั้น
# LINE_CHANNEL_SECRET = กุญแจตรวจลายเซ็น webhook ของ LINE ถ้ายังไม่มี webhook
# จะรับ request ที่ไม่ได้เซ็นด้วย (fail-open) — สร้าง secret แล้ว script จะต่อให้เอง
$OPTIONAL_SECRETS = [ordered]@{
  "LINE_CHANNEL_SECRET" = @("agency-line-channel-secret", "agency-line-secret", "line-channel-secret")
  "GEMINI_API_KEY"      = @("agency-gemini-key")
}

function Test-SecretExists([string]$name) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  gcloud secrets describe $name --project $PROJECT --format="value(name)" | Out-Null
  $ok = ($LASTEXITCODE -eq 0)
  $ErrorActionPreference = $old
  return $ok
}

Write-Host "==> preflight: ตรวจ secret ก่อน deploy ..." -ForegroundColor Cyan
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
    Write-Host ("    skip    {0,-26} (ยังไม่ได้สร้าง secret — ข้ามไป)" -f $envName) -ForegroundColor Yellow
  }
}

if ($missing.Count -gt 0) {
  Write-Host ""
  Write-Host "หยุดก่อน deploy — secret ที่ต้องมีหายไป $($missing.Count) ตัว:" -ForegroundColor Red
  $missing | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
  Write-Host "deploy ต่อจะทำให้ revision ใหม่ไม่มีค่าพวกนี้ (เขียนทับทั้งชุด)" -ForegroundColor Red
  exit 1
}
$SECRETS = ($pairs -join ",")

# ===== Deploy ขึ้น Cloud Run แบบ canary 0% (build จาก Dockerfile บน Cloud Build) =====
Write-Host ""
Write-Host "==> deploy $SERVICE ไป Cloud Run ($REGION) เป็น canary ที่ 0% ..." -ForegroundColor Cyan
gcloud run deploy $SERVICE `
  --source . `
  --project $PROJECT `
  --region $REGION `
  --allow-unauthenticated `
  --memory 512Mi `
  --cpu 1 `
  --min-instances 1 `
  --add-cloudsql-instances $SQL_CONN `
  --no-traffic `
  --tag $TAG `
  --set-env-vars "GCS_BUCKET=$BUCKET,GCS_PRIVATE_BUCKET=$PRIVATE_BUCKET,ANALYTICS_PROVIDER=gemini,CORS_ORIGIN=*,JWT_ACCESS_TTL=15m,JWT_REFRESH_TTL=7d,CTN_WEBHOOK_URL=https://ctn-booking-mzapico4uq-as.a.run.app/api/v1/webhooks/agency-care,CTN_SSO_ISSUER=https://agency-care.chaithanin.com,CTN_SSO_AUDIENCE=ctn-bookingnow,CTN_APP_URL=https://booking.chaithanin.com,SUREMDM_BASE_URL=https://chaithanin.in.suremdm.io" `
  --set-secrets $SECRETS

$REV = gcloud run revisions list --service $SERVICE --project $PROJECT --region $REGION `
  --format="value(metadata.name)" --sort-by="~metadata.creationTimestamp" --limit 1

Write-Host ""
Write-Host "==> canary ขึ้นแล้ว: $REV (ยังได้ทราฟฟิก 0%)" -ForegroundColor Green
Write-Host ""
Write-Host "1) ตรวจ canary ก่อน (ยิงซ้ำ ~40 ครั้งให้ instance อุ่น migration จะได้รันจบ):" -ForegroundColor Cyan
Write-Host "   curl -s -o /dev/null -w '%{http_code}\n' https://$TAG---$SERVICE-oohrdxzlwq-df.a.run.app/api/health"
Write-Host ""
Write-Host "2) ดู log ว่า migration ครบ:" -ForegroundColor Cyan
Write-Host "   gcloud run services logs read $SERVICE --project $PROJECT --region $REGION | Select-String 'tables ready'"
Write-Host ""
Write-Host "3) พอใจแล้วค่อยสลับทราฟฟิกแบบ pinned (อย่าใช้ --to-latest):" -ForegroundColor Cyan
Write-Host "   gcloud run services update-traffic $SERVICE --project $PROJECT --region $REGION --to-revisions $REV=100 --remove-tags $TAG"
Write-Host ""
Write-Host "ถ้าต้องถอย: สลับกลับไป revision เดิมด้วยคำสั่งเดียวกัน เปลี่ยนชื่อ revision" -ForegroundColor DarkGray
