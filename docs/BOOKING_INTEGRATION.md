# Booking → Agency Care Integration (webhook)

ระบบ Booking (https://booking.chaithanin.com, repo `chaithanin/booking`) ส่ง **webhook ทุกครั้งที่สถานะห้องเปลี่ยน**
(จอง / ยกเลิก / หมดเวลาจอง / แก้ในหน้า Room Management) มาที่ Agency Care เพื่ออัปเดตยอดขายของเอเจนซี่อัตโนมัติ
แทนการกรอก `totalUnitsSold` / `lastSaleDate` ด้วยมือ

```
Booking (Cloud Run)                                  Agency Care (Cloud Run)
สถานะห้องเปลี่ยน ─► ตาราง WebhookDelivery (คิว) ─► POST /api/integrations/booking/events ─► booking_events
                     retry 1,5,15,60,360 นาที          ตรวจ HMAC + timestamp                  ─► agencies.totalUnitsSold ±1,
                     (สูงสุด 10 ครั้ง)                  idempotent ตาม event id                   lastSaleDate, mainProjects, agencyScore
                                                                                              ─► audit_logs (source: booking-webhook)
```

## 1. ตั้งค่า

| ที่ | ค่า |
| --- | --- |
| Agency Care env | `BOOKING_WEBHOOK_SECRET` = ค่าสุ่ม (`openssl rand -hex 32`) — เว้นว่าง = endpoint ตอบ 503 (ปิดรับ) |
| Booking env | `AGENCY_CARE_WEBHOOK_URL` = `https://<agency-care host>/api/integrations/booking/events` และ `AGENCY_CARE_WEBHOOK_SECRET` = **ค่าเดียวกัน** |

Cloud Run (Agency Care):
```bash
openssl rand -hex 32 | gcloud secrets create agency-booking-webhook-secret --data-file=- --project gtg-crm-499607
gcloud run services update agency-care --region asia-east2 --project gtg-crm-499607 \
  --update-secrets BOOKING_WEBHOOK_SECRET=agency-booking-webhook-secret:latest
```
Cloud Run (Booking) — ใช้ค่าเดียวกัน:
```bash
gcloud secrets versions access latest --secret agency-booking-webhook-secret --project gtg-crm-499607 \
  | gcloud secrets create booking-agency-care-webhook-secret --data-file=- --project ctn-booking
gcloud run services update booking --region asia-southeast1 --project ctn-booking \
  --update-env-vars AGENCY_CARE_WEBHOOK_URL=https://<agency-care host>/api/integrations/booking/events \
  --update-secrets AGENCY_CARE_WEBHOOK_SECRET=booking-agency-care-webhook-secret:latest
```
ทดสอบจากฝั่ง Booking (admin): `POST /api/admin/webhooks/test` → ต้องได้ `{"status":"success"}`

## 2. รูปแบบ request ที่ Booking ส่งมา

```
POST /api/integrations/booking/events
Content-Type: application/json
X-Booking-Event-Id: log:cmtuzggky00097dq2ttza7amg
X-Booking-Timestamp: 1789012345                 (unix seconds — ต่างจากเวลาปัจจุบันได้ไม่เกิน 5 นาที)
X-Booking-Signature: v1=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>
```
```json
{
  "id": "log:cmtuzggky00097dq2ttza7amg",
  "type": "booking.status_changed",
  "version": 1,
  "source": "booking.chaithanin.com",
  "occurredAt": "2026-09-10T03:45:40.120Z",
  "reason": "booking",
  "project": "MARINA GOLDEN BAY VICTORIA",
  "room": { "code": "927", "building": "", "floor": "9", "type": "1Bed", "size": "35", "sizeValue": 35 },
  "fromStatus": "Available",
  "toStatus": "Booked",
  "quota": "FQ",
  "price": 3500000,
  "bookingRef": "BK-0001",
  "agency": "AG-001",
  "sale": "Anna",
  "byUser": { "id": "anna", "name": "Anna", "isAgency": false }
}
```
- `reason`: `booking` (จอง/ยกเลิกจากหน้าเว็บ), `hold_expired` (หมดเวลา 10 นาที), `admin_edit` (Room Management), `replay` (ส่งย้อนหลัง), `test`
- `type: booking.ping` = ทดสอบการเชื่อมต่อ ตอบ `{ ok: true, pong: true }` ไม่บันทึก
- **ไม่มีข้อมูลลูกค้า** (ชื่อ/เบอร์) ใน payload
- `id` ผูกกับ BookingLog ของ Booking → ส่งซ้ำ/replay กี่ครั้งก็นับครั้งเดียว

## 3. กติกาการประมวลผล (`BookingWebhookService.process`)

| เหตุการณ์ | ผล |
| --- | --- |
| `toStatus = Booked` (จากสถานะอื่น) | จับคู่เอเจนซี่ → `totalUnitsSold +1`, `lastUnitsSold` = ยอด 30 วันล่าสุด, `lastSaleDate`, `sellsOurProjects = true`, เพิ่มโครงการใน `mainProjects`, `agencyScore` (A/B/C/D ตามยอด) แล้วคำนวณคะแนน 0-100 ใหม่ |
| `fromStatus = Booked` → สถานะอื่น (ยกเลิกขาย) | `totalUnitsSold -1` (ไม่ต่ำกว่า 0) — ถ้า Booking ล้างชื่อเอเจนซี่แล้ว ใช้เอเจนซี่จาก event ขายล่าสุดของห้องเดียวกัน |
| Reserved / Pending / Waiting Payment | เก็บไว้ดูใน timeline สถานะ `ignored` ไม่กระทบยอด |
| หาเอเจนซี่ไม่เจอ | สถานะ `unmatched` — แก้รหัส/ชื่อเอเจนซี่ให้ตรงแล้วกด reprocess |

การจับคู่เอเจนซี่: ค่า `agency` ในเหตุการณ์เทียบกับ `agencies.code` แล้ว `agencies.name` (ไม่สนตัวพิมพ์ใหญ่/เล็ก) ถ้าไม่พบและผู้ทำรายการเป็น user เอเจนซี่ ใช้ชื่อผู้ใช้นั้น
**แนะนำ:** ให้เซลส์กรอกช่อง Agency ใน Booking เป็น **รหัสเอเจนซี่** (เช่น `AG-001`) หรือชื่อให้ตรงกับ Agency Care

## 4. API ฝั่ง Agency Care

| Method | Path | สิทธิ์ | ใช้ทำอะไร |
| --- | --- | --- | --- |
| POST | `/api/integrations/booking/events` | ลายเซ็น HMAC | รับ event (ตอบ 200 เสมอเมื่อรับได้ รวมซ้ำ; 401 ลายเซ็น/เวลาไม่ถูก; 503 ยังไม่ตั้ง secret; 500 → Booking retry) |
| GET | `/api/integrations/booking/agencies?q=&limit=&all=1` | `Authorization: Bearer <BOOKING_WEBHOOK_SECRET>` | ทะเบียนเอเจนซี่ (code, name, status, tier, level, province, zone, phone, สัญญา) ให้ Booking ทำช่องค้นหาเอเจนซี่ตอนจอง/ออกใบเสนอราคา — ค่าเริ่มต้นเฉพาะ active |
| GET | `/api/integrations/booking/status` | admin / closer | `configured`, จำนวน event ตามสถานะ, เวลารับล่าสุด |
| GET | `/api/integrations/booking/events?agencyId=&status=&limit=` | admin / closer | รายการ event (timeline การจองของเอเจนซี่) |
| POST | `/api/integrations/booking/events/:id/reprocess` | admin | ประมวลผลซ้ำ 1 event |
| POST | `/api/integrations/booking/reprocess-unmatched` | admin | ประมวลผลซ้ำทุก event ที่ `unmatched` / `failed` (หลังแก้ชื่อเอเจนซี่) |

ฝั่ง Booking (admin): `GET /api/admin/webhooks/status`, `GET /api/admin/webhooks/deliveries?status=failed`, `POST /api/admin/webhooks/deliveries/:id/retry`, `POST /api/admin/webhooks/retry-failed`, `POST /api/admin/webhooks/test`, `POST /api/admin/webhooks/replay { since?, project?, limit? }` (ส่งประวัติย้อนหลังจาก BookingLog)

## 5. ตาราง `booking_events`

`id` (event id), `type`, `reason`, `occurred_at`, `project`, `room_code`, `from_status`, `to_status`, `quota`, `price`, `agency_ref` (ค่าที่ Booking ส่งมา), `agency_id` (ที่จับคู่ได้), `sale_name`, `booking_ref`, `payload` (JSON เต็ม), `status` (`received | processed | unmatched | ignored | failed`), `note`, `processed_at`, `received_at`

Migration: `api/prisma/migrations/20260910040000_booking_events`

## 6. ส่งประวัติย้อนหลังครั้งแรก

หลังตั้งค่าเสร็จ ให้ admin ของ Booking เรียก `POST /api/admin/webhooks/replay` (เช่น `{ "since": "2026-01-01" }`) เพื่อส่งการจองในอดีตมาให้ Agency Care นับยอด — event ที่เคยส่งแล้วจะไม่ถูกส่งซ้ำ และ Agency Care ก็ไม่นับซ้ำ
