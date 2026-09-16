#!/usr/bin/env bash
# ตั้งค่า CI/CD อัตโนมัติ: GitHub Actions -> Cloud Run ด้วย Workload Identity Federation
#
# รันครั้งเดียวใน Cloud Shell ของโปรเจกต์ Google Cloud
#   bash scripts/setup-github-deploy.sh
#
# รันซ้ำได้ ถ้ามีของอยู่แล้วจะข้ามไป ไม่พัง
set -euo pipefail

PROJECT="${PROJECT:-gtg-crm-499607}"
REPO="${REPO:-chaithanin/agency-care}"
SA="${SA:-github-deployer}"
POOL="${POOL:-github}"
PROVIDER="${PROVIDER:-github-provider}"

SA_EMAIL="$SA@$PROJECT.iam.gserviceaccount.com"
PROJECT_NUM=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')

say() { printf '\n\033[36m==> %s\033[0m\n' "$1"; }

say "เปิด API ที่ต้องใช้"
gcloud services enable \
  run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com iamcredentials.googleapis.com \
  --project "$PROJECT"

say "service account: $SA_EMAIL"
gcloud iam service-accounts describe "$SA_EMAIL" --project "$PROJECT" >/dev/null 2>&1 ||
  gcloud iam service-accounts create "$SA" --project "$PROJECT" \
    --display-name "GitHub Actions deployer"

say "ให้สิทธิ์เท่าที่จำเป็น"
for ROLE in roles/run.admin roles/cloudbuild.builds.editor \
            roles/artifactregistry.writer roles/storage.admin \
            roles/iam.serviceAccountUser roles/secretmanager.secretAccessor; do
  gcloud projects add-iam-policy-binding "$PROJECT" \
    --member="serviceAccount:$SA_EMAIL" --role="$ROLE" \
    --condition=None --quiet >/dev/null
  echo "  $ROLE"
done

say "Workload Identity Pool: $POOL"
gcloud iam workload-identity-pools describe "$POOL" \
  --project "$PROJECT" --location global >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools create "$POOL" \
    --project "$PROJECT" --location global --display-name "GitHub"

say "OIDC provider: $PROVIDER (จำกัดเฉพาะรีโป $REPO)"
if gcloud iam workload-identity-pools providers describe "$PROVIDER" \
     --project "$PROJECT" --location global --workload-identity-pool "$POOL" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers update-oidc "$PROVIDER" \
    --project "$PROJECT" --location global --workload-identity-pool "$POOL" \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository" \
    --attribute-condition "assertion.repository=='$REPO'"
else
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" \
    --project "$PROJECT" --location global --workload-identity-pool "$POOL" \
    --display-name "GitHub OIDC" \
    --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository" \
    --attribute-condition "assertion.repository=='$REPO'"
fi

say "อนุญาตให้รีโปสวมบทบาท service account"
gcloud iam service-accounts add-iam-policy-binding "$SA_EMAIL" --project "$PROJECT" \
  --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$PROJECT_NUM/locations/global/workloadIdentityPools/$POOL/attribute.repository/$REPO" \
  --quiet >/dev/null

WIF="projects/$PROJECT_NUM/locations/global/workloadIdentityPools/$POOL/providers/$PROVIDER"

cat <<TXT

──────────────────────────────────────────────────────────────
เหลืออีกขั้นเดียว — ใส่ค่า 2 ตัวนี้ที่ GitHub
  https://github.com/$REPO/settings/variables/actions

  GCP_WIF_PROVIDER = $WIF
  GCP_SA_EMAIL     = $SA_EMAIL

หรือถ้ามี gh CLI:
  gh variable set GCP_WIF_PROVIDER -R $REPO -b '$WIF'
  gh variable set GCP_SA_EMAIL     -R $REPO -b '$SA_EMAIL'

เสร็จแล้ว push เข้า branch ที่ตั้งไว้ ระบบจะ build + deploy + สลับทราฟฟิกเอง
──────────────────────────────────────────────────────────────
TXT
