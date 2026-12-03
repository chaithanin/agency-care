# Deploy Agency Care → Google Cloud Run (ฉบับย่อ)

Project: `gtg-crm-499607` · Region: `asia-east2` · Service: `agency-care`
DB: Cloud SQL `agency-care-db` (POSTGRES_16, db-g1-small) · ไฟล์: Google Cloud Storage (public + private bucket)

> ฉบับเต็ม (การตรวจ canary, env-var traps, migrations, rollback) อยู่ใน [DEPLOYMENT.md](DEPLOYMENT.md)
>
> ไฟล์นี้เคยเป็นคู่มือตั้งระบบครั้งแรกบน Neon (มิ.ย. 2026) ซึ่งไม่ตรงกับระบบปัจจุบันแล้ว — เขียนใหม่ 2026-12-03

## ก่อนเริ่ม

- ติดตั้ง Google Cloud SDK แล้ว `gcloud auth login` ด้วยบัญชีที่มีสิทธิ์ deploy และ `gcloud config set project gtg-crm-499607`
- อยู่บน commit ที่ merge เข้า trunk แล้ว (ไฟล์ที่ใช้ build ต้องไม่มีส่วนที่แก้ค้าง ไม่งั้น revision จะถูกติด `-dirty`)

## 1) ขึ้น canary ที่ 0% traffic

รันจาก root ของ repo เท่านั้น (สคริปต์ตรวจโฟลเดอร์ให้เอง):

```powershell
.\deploy.ps1
```

สคริปต์ตรวจ secret ทุกตัวก่อน, ใส่ `COMMIT_SHA` ให้ build, deploy แบบ `--no-traffic --tag canary`
และเช็คว่า traffic ที่ใช้งานอยู่ไม่ถูกขยับ — **ไม่สลับ traffic ให้เอง**

## 2) ตรวจ canary ก่อนสลับ

- เรียก `https://canary---agency-care-oohrdxzlwq-df.a.run.app/api/health` ราว 40 ครั้ง — ต้องได้ `commit` และ `revision` ใหม่
- log ของ revision ใหม่ต้องมีบรรทัด "tables ready" และไม่มี `severity>=ERROR`
- ฟีเจอร์ใหม่อยู่จริง (route ใหม่ตอบ 401 ไม่ใช่ 404 / ข้อความใหม่อยู่ในไฟล์หน้าเว็บใต้ `/assets/`)

## 3) สลับ traffic แบบระบุชื่อ revision

```powershell
gcloud run services update-traffic agency-care --project gtg-crm-499607 --region asia-east2 --to-revisions <revision>=100 --remove-tags canary
```

**ห้ามใช้ `--to-latest`** และห้ามรัน `gcloud run deploy` ตรง ๆ — ทั้งสองอย่างย้าย traffic ทันทีโดยไม่มีการตรวจ

## ย้อนกลับ

```powershell
.\rollback.ps1            # เสนอ revision ก่อนหน้า และถามก่อนขยับอะไร
.\rollback.ps1 -DryRun    # แสดงสิ่งที่จะทำ โดยไม่เปลี่ยนอะไร
```

## หมายเหตุ

- ต้องคง `min-instances=1` และ `max-instances=1` (cron ทำงานในตัวแอป และ socket.io ไม่มี Redis adapter)
- Migrations เป็น SQL ในตัวแอป รันตอน start (หรือแยกเป็น job ด้วย `.\deploy.ps1 -RunMigrationJob`) — ไม่ใช้ `prisma migrate`
- ข้อมูล PII (`api/prisma/data/`) และสคริปต์ `.ps1` ที่ root ไม่ถูกส่งขึ้น build (กันไว้ใน `.gcloudignore`)
