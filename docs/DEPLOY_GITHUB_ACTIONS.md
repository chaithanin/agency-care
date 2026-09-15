# Deploy อัตโนมัติจาก GitHub Actions → Cloud Run

`.github/workflows/deploy-cloud-run.yml` ทำงานแทนการรัน `deploy.ps1` ด้วยมือ

- **push เข้า `feat/crm-modules-jul-2026`** → build + deploy อัตโนมัติ
- หรือกดเองที่แท็บ **Actions → Deploy to Cloud Run → Run workflow**
- ค่า env / secret / Cloud SQL ตรงกับ `deploy.ps1` ทุกตัว
- หลัง deploy จะเรียก `/api/health` ซ้ำสูงสุด 10 ครั้ง ถ้าไม่ 200 ถือว่าล้มเหลว

> ตราบใดที่ยังไม่ได้ตั้งค่าตามข้างล่าง workflow จะ **ข้าม** ไปเฉย ๆ (ขึ้นเขียว ไม่ deploy)
> จึง merge โค้ดได้ตามปกติโดยไม่มีอะไรพัง

---

## ตั้งค่าครั้งเดียว — Workload Identity Federation (แนะนำ ไม่ต้องเก็บไฟล์กุญแจ)

รันใน Cloud Shell ของโปรเจกต์ `gtg-crm-499607`

```bash
PROJECT=gtg-crm-499607
REPO=chaithanin/agency-care
SA=github-deployer
PROJECT_NUM=$(gcloud projects describe $PROJECT --format='value(projectNumber)')
SA_EMAIL=$SA@$PROJECT.iam.gserviceaccount.com

# 1) เปิด API ที่ต้องใช้ (ถ้าเปิดอยู่แล้วคำสั่งจะผ่านไปเฉย ๆ)
gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com iamcredentials.googleapis.com --project $PROJECT

# 2) service account ที่ GitHub จะสวมบทบาท
gcloud iam service-accounts create $SA --project $PROJECT \
  --display-name "GitHub Actions deployer"

# 3) ให้สิทธิ์เท่าที่จำเป็นต่อการ build + deploy
for ROLE in roles/run.admin roles/cloudbuild.builds.editor \
            roles/artifactregistry.writer roles/storage.admin \
            roles/iam.serviceAccountUser roles/secretmanager.secretAccessor; do
  gcloud projects add-iam-policy-binding $PROJECT \
    --member="serviceAccount:$SA_EMAIL" --role="$ROLE" --condition=None
done

# 4) Workload Identity Pool + Provider ที่ผูกกับรีโปนี้เท่านั้น
gcloud iam workload-identity-pools create github \
  --project $PROJECT --location global --display-name "GitHub"

gcloud iam workload-identity-pools providers create-oidc github-provider \
  --project $PROJECT --location global --workload-identity-pool github \
  --display-name "GitHub OIDC" \
  --issuer-uri "https://token.actions.githubusercontent.com" \
  --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository" \
  --attribute-condition "assertion.repository=='$REPO'"

# 5) อนุญาตให้รีโปนี้สวมบทบาท service account
gcloud iam service-accounts add-iam-policy-binding $SA_EMAIL --project $PROJECT \
  --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$PROJECT_NUM/locations/global/workloadIdentityPools/github/attribute.repository/$REPO"

# 6) ค่าที่ต้องเอาไปใส่ใน GitHub
echo
echo "GCP_WIF_PROVIDER = projects/$PROJECT_NUM/locations/global/workloadIdentityPools/github/providers/github-provider"
echo "GCP_SA_EMAIL     = $SA_EMAIL"
```

เอาสองค่าที่พิมพ์ออกมาไปใส่ที่

**GitHub → Settings → Secrets and variables → Actions → แท็บ `Variables` → New repository variable**

| ชื่อ | ค่า |
| --- | --- |
| `GCP_WIF_PROVIDER` | `projects/<เลขโปรเจกต์>/locations/global/workloadIdentityPools/github/providers/github-provider` |
| `GCP_SA_EMAIL` | `github-deployer@gtg-crm-499607.iam.gserviceaccount.com` |

เสร็จแล้วกด Run workflow หนึ่งครั้งเพื่อทดสอบ

---

## ทางเลือกสำรอง — service account key (ง่ายกว่า แต่ต้องเก็บไฟล์กุญแจ)

```bash
gcloud iam service-accounts keys create key.json \
  --iam-account github-deployer@gtg-crm-499607.iam.gserviceaccount.com
cat key.json     # คัดลอกทั้งไฟล์
rm key.json      # ลบทิ้งทันทีหลังคัดลอก
```

เอาเนื้อไฟล์ไปใส่ที่ **แท็บ `Secrets` → New repository secret** ชื่อ `GCP_SA_KEY`

workflow จะเลือกใช้ Workload Identity ก่อนเสมอ ถ้าไม่มีจึงใช้กุญแจนี้

---

## หมายเหตุ

- **ไม่มีขั้นตอน migration** ในกระบวนการนี้ — ตารางใหม่ถูกสร้างตอนแอปบูตผ่าน `PrismaService`
  เหมือนที่โมดูลอื่นในรีโปทำอยู่แล้ว
- `prisma migrate deploy` ของรีโปนี้ **รันไม่ผ่านอยู่ก่อนแล้ว** เพราะ
  `api/prisma/migrations/delete_all_assignment_plans/migration.sql` อ้างถึงตาราง `assignment_plan`
  ที่ไม่มีในสคีมา — ถ้าจะกลับมาใช้ migrate ต้องแก้ไฟล์นั้นก่อน
- ถ้าอยากให้ deploy เฉพาะตอนกดเอง ให้ลบบล็อก `push:` ออกจาก workflow
