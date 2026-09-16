# deploy.ps1 — deploy Agency Care ขึ้น Google Cloud Run (DB = Cloud SQL)
# Migration: รันแยกครั้งเดียวผ่าน Cloud SQL Auth Proxy (ดู DEPLOY.md) ไม่ทำใน script นี้
$ErrorActionPreference = "Stop"

# ===== ค่าคงที่ =====
$PROJECT  = "gtg-crm-499607"
$REGION   = "asia-east2"
$SERVICE  = "agency-care"
$BUCKET   = "agency-care-uploads-$PROJECT"
$SQL_CONN = "${PROJECT}:${REGION}:agency-care-db"   # Cloud SQL instance connection name

# ===== Deploy ขึ้น Cloud Run (build จาก Dockerfile บน Cloud Build) =====
Write-Host "==> deploy $SERVICE ไป Cloud Run ($REGION) ..." -ForegroundColor Cyan
gcloud run deploy $SERVICE `
  --source . `
  --project $PROJECT `
  --region $REGION `
  --allow-unauthenticated `
  --memory 512Mi `
  --cpu 1 `
  --min-instances 0 `
  --add-cloudsql-instances $SQL_CONN `
  --set-env-vars "GCS_BUCKET=$BUCKET,ANALYTICS_PROVIDER=gemini,CORS_ORIGIN=*,JWT_ACCESS_TTL=15m,JWT_REFRESH_TTL=7d,CTN_WEBHOOK_URL=https://ctn-booking-mzapico4uq-as.a.run.app/api/v1/webhooks/agency-care,CTN_SSO_ISSUER=https://agency-care.chaithanin.com,CTN_SSO_AUDIENCE=ctn-bookingnow,CTN_APP_URL=https://booking.chaithanin.com" `
  --set-secrets "DATABASE_URL=agency-database-url:latest,JWT_ACCESS_SECRET=agency-jwt-access:latest,JWT_REFRESH_SECRET=agency-jwt-refresh:latest,GOOGLE_MAPS_API_KEY=agency-maps-key:latest,CTN_SSO_PRIVATE_KEY=ctn-sso-private-key:latest,CTN_WEBHOOK_SECRET=ctn-webhook-secret:latest"
  # --- secret ตัวเลือกเพิ่มเติม (สร้าง secret ก่อน แล้วต่อท้ายบรรทัดบนด้วย ,) ---
  # ,GEMINI_API_KEY=agency-gemini-key:latest,LINE_CHANNEL_ACCESS_TOKEN=agency-line-token:latest

# ===== สลับทราฟฟิกไป revision ล่าสุด =====
# ถ้า service เคยถูกปักทราฟฟิกไว้ที่ revision ใดโดยเฉพาะ (LATEST_REVISION = None)
# คำสั่ง deploy ด้านบนจะสร้าง revision ใหม่แต่ "ไม่" ส่งทราฟฟิกให้ ต้องสั่ง --to-latest เอง
Write-Host "==> สลับทราฟฟิก 100% ไป revision ล่าสุด ..." -ForegroundColor Cyan
gcloud run services update-traffic $SERVICE `
  --project $PROJECT `
  --region $REGION `
  --to-latest

Write-Host "==> เสร็จ! ดู URL ด้านบน (https://$SERVICE-xxxx.a.run.app)" -ForegroundColor Green
