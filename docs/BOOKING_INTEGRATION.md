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
| Agency Care env | `BOOKING_BASE_URL` = `https://booking.chaithanin.com` — ใช้ส่งผลอนุมัติส่วนลดกลับ (หัวข้อ 8) เว้นว่าง = ไม่ส่ง |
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
- `type: agency.*` = กิจกรรมเอเจนซี่ + คำขอส่วนลด (หัวข้อ 7)
- `type` อื่นที่ยังไม่รู้จัก = **เก็บลง `booking_events` สถานะ `ignored`** ตอบ 200 (ไม่ทิ้ง ไม่ตอบ 500) — ฟิลด์ที่ไม่รู้จักใน payload เก็บไว้ใน `payload` เสมอ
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

Migration: `api/prisma/migrations/20260910040000_booking_events` (+ index `type, occurred_at` ใน `20261219090000_agency_discount_requests`)

กิจกรรมเอเจนซี่เก็บในตารางเดียวกัน: `from_status` / `to_status` เป็นค่าว่าง, `room_code` = `room`, `project`, `quota`, `price` ตามที่ส่งมา (ไม่มีให้เป็น `''`/null)

## 6. ส่งประวัติย้อนหลังครั้งแรก

หลังตั้งค่าเสร็จ ให้ admin ของ Booking เรียก `POST /api/admin/webhooks/replay` (เช่น `{ "since": "2026-01-01" }`) เพื่อส่งการจองในอดีตมาให้ Agency Care นับยอด — event ที่เคยส่งแล้วจะไม่ถูกส่งซ้ำ และ Agency Care ก็ไม่นับซ้ำ

## 7. กิจกรรมเอเจนซี่ (Booking → Agency Care)

ที่มา: [`AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md`](AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md) · สัญญาฝั่ง Booking: `docs/agency-activity-events.md` ใน repo `booking`

ส่งมาที่ endpoint เดิม (`POST /api/integrations/booking/events`) ลายเซ็น/timestamp/idempotent ตาม `id` เหมือน `booking.status_changed`
envelope: `{ id, type, version: 1, source, occurredAt, agency, byUser: { id, name, isAgency: true }, ...ฟิลด์ตามชนิด }`

| `type` | `id` (ฝั่ง Booking) | ฟิลด์เพิ่ม | ผลใน Agency Care |
| --- | --- | --- | --- |
| `agency.login` | `login:<userId>:<unix-ms>` | — | นับล็อกอิน (dashboard/รายงาน) · แจ้งเตือน `agency_login` (ปิดเป็นค่าเริ่มต้น) |
| `agency.pricelist_downloaded` | `pl:<userId>:<unix-ms>` | `project`, `format` | นับดาวน์โหลด price list · แจ้งเตือน `agency_pricelist_downloaded` (ปิด) |
| `agency.quotation_issued` | `quo:<quotationNo>` | `quotationNo`, `project`, `room`, `quota`, `price`, `discount`, `customerName`, `discountRequestId` | นับใบเสนอราคา · แจ้งเตือน `agency_quotation_issued` (ปิด) · ถ้ามี `discountRequestId` → ผูกเลขใบกับคำขอ และถ้าคำขอฝั่งเรายัง `pending` (ตัดสินในหน้า Booking) ปิดเป็น approved/adjusted ตาม `discount` สถานะส่ง `decided_in_booking` |
| `agency.quotation_downloaded` | `quodl:<quotationNo>:<unix-ms>` | `quotationNo`, `project`, `room`, `quota`, `price`, `discount`, `customerName`, `format` | นับดาวน์โหลด/พิมพ์ใบเสนอราคา |
| `agency.discount_requested` | `qreq:<requestId>` | `requestId`, `quotationNo`, `project`, `room`, `quota`, `price`, `requestedDiscount`, `customerName` | สร้างแถวใน `agency_discount_requests` (idempotent ตาม `requestId`) · แจ้งเตือน `agency_discount_requested` แบบเด้งทันที (เปิดเป็นค่าเริ่มต้น) |

- `quotationNo` เก็บตามที่ Booking ส่ง (มี prefix `No. ` เช่น `No. LV0019122612`)
- `price = 0` (Booking หาห้องไม่เจอ) ถือว่า "ไม่รู้ราคามาตรฐาน"
- การจับคู่เอเจนซี่: กติกาเดียวกับหัวข้อ 3 (`agency` → code → name → `byUser.name` ถ้าเป็น user เอเจนซี่) จับคู่ไม่ได้ = `unmatched` (คำขอส่วนลดยังถูกสร้างให้ผู้อนุมัติเห็น และ reprocess เติมเอเจนซี่ให้ทีหลัง)
- `agency.discount_requested` ที่ไม่มี `requestId` หรือ `requestedDiscount` ไม่ใช่ตัวเลข ≥ 0 = สถานะ `failed` (ตอบ 200 ไม่ให้ retry) และมีบรรทัดเตือนใน log ของเซิร์ฟเวอร์
- ถ้าประมวลผลไม่สำเร็จเพราะฝั่งเราเอง (เช่น ฐานข้อมูลไม่ว่าง) ตอบ **500** แถวค้างเป็น `received` แล้ว Booking ส่งซ้ำตาม backoff ครั้งถัดไปทำต่อจนจบ — คำขอส่วนลดจึงไม่หาย
- หน้า **Booking Events** และข้อความเตือน 08:40 นับเฉพาะ `booking.status_changed` (ยูนิตที่ขายแล้วไม่มีเอเจนซี่) กิจกรรมที่จับคู่ไม่ได้แสดงเป็น "Not matched" ในหน้า Agency Activity และจับคู่ให้ใหม่ทุกเช้า 08:40 หรือเมื่อกด Match all again
- "ออเดอร์/การจอง" ใน dashboard ใช้ `booking.status_changed` เดิม (ห้องเปลี่ยนเป็น `Booked` จากสถานะอื่น)

## 8. ผลอนุมัติส่วนลด (Agency Care → Booking)

```
POST {BOOKING_BASE_URL}/api/integrations/agency-care/discount-decisions
Content-Type: application/json
X-AgencyCare-Event-Id: decision:<requestId>
X-AgencyCare-Timestamp: 1789012345                 (unix seconds)
X-AgencyCare-Signature: v1=<hex HMAC-SHA256(BOOKING_WEBHOOK_SECRET, "<timestamp>.<raw body>")>
```
```json
{ "id": "decision:QT-20261219-0001", "requestId": "QT-20261219-0001", "decision": "adjusted", "approvedDiscount": 20000,
  "reason": "...", "decidedBy": { "id": "<user id>", "name": "<ชื่อ>" }, "decidedAt": "2026-12-19T04:00:00.000Z" }
```
- `approvedDiscount` ส่งเฉพาะ `adjusted` (จำนวนเต็ม 1..100,000 ไม่เกินราคามาตรฐาน — ตรวจตั้งแต่ตอนกดใน Agency Care) · `approved` = ส่วนลดเท่าที่ขอ · `rejected` ต้องมี `reason`
- `id` คงที่ต่อคำขอ (1 คำขอตัดสินได้ครั้งเดียว) ส่งซ้ำ Booking ตอบ 200 duplicate
- คิว = คอลัมน์ `delivery_*` ใน `agency_discount_requests` — กดอนุมัติแล้วหน้าจอไม่รอ ส่งทันทีแบบ fire-and-forget + cron ทุก 30 วินาที backoff 1, 2, 4 … นาที (สูงสุด 1 ชม.) ไม่เกิน 10 ครั้ง

| คำตอบ Booking | `delivery_status` |
| --- | --- |
| 2xx | `delivered` |
| 409 `REQUEST_NOT_PENDING` | `decided_in_booking` — ตัดสินในหน้า Quotation Approvals ของ Booking ไปก่อน ผลของเราไม่ถูกใช้ หยุดส่ง (หน้าจอแสดง "Decided in Booking") |
| 409 `EVENT_ID_REUSED`, 404, 400, 401, 4xx อื่น | `dead_letter` — admin กด Resend ได้หลังตรวจ |
| 429, 503, 5xx, network | `failed` → retry ตาม backoff → ครบ 10 ครั้ง = `dead_letter` |
| ไม่ได้ตั้ง `BOOKING_BASE_URL` | `not_configured` (ไม่ส่ง) — ตั้งค่าแล้ว admin กด Resend |

API (สิทธิ์ดู = admin / closer / manager / super_admin หรือแผนก Agency Support · ตัดสิน = admin / closer):

| Method | Path | ใช้ทำอะไร |
| --- | --- | --- |
| GET | `/api/agency-care/discount-requests?status=&agencyId=&q=&from=&to=&limit=&offset=` | รายการคำขอ + จำนวนตามสถานะ |
| GET | `/api/agency-care/discount-requests/:id` | รายละเอียด + audit trail |
| POST | `/api/agency-care/discount-requests/:id/decision` | `{ decision: approved\|rejected\|adjusted, approvedDiscount?, reason? }` — 409 ถ้าตัดสินแล้ว |
| POST | `/api/agency-care/discount-requests/:id/redeliver` | admin: ส่งผลซ้ำ (`dead_letter` / `not_configured`) |
| GET | `/api/agency-care/activity/summary?from=&to=&agencyId=&q=` | สรุปต่อเอเจนซี่ ช่วงวันที่ไทย (ค่าเริ่มต้นวันนี้, ไม่เกิน 92 วัน) |
| GET | `/api/agency-care/activity/events?from=&to=&agencyId=&q=&type=&limit=` | timeline (`type` = ชนิด `agency.*` หรือ `booking`) |
| GET | `/api/agency-care/activity/monthly?month=YYYY-MM&agencyId=&q=&format=csv` | รายงานรายเดือน (CSV มี BOM) |

ตาราง `agency_discount_requests`: `request_id` (unique), `event_id`, `agency_id`, `agency_ref`, `agency_user_name`, `quotation_no`, `project`, `room_code`, `quota`, `standard_price`, `requested_discount`, `customer_name`, `requested_at`, `status` (`pending | approved | adjusted | rejected`), `approved_discount`, `decision_reason`, `decided_by_id`, `decided_by_name`, `decided_at`, `used_quotation_no`, `decision_event_id`, `delivery_status`, `delivery_attempts`, `delivery_next_at`, `delivery_error`, `delivered_at` — migration `api/prisma/migrations/20261219090000_agency_discount_requests` (และ inline ใน `PrismaService`)

## 9. Sales support request (`agency.sales_support_requested`)

An agency user pressing **Request sales support** on a unit in Booking sends this event on the same webhook (same
URL, HMAC, skew and idempotency). Agency Care makes a task for the agency's seller and their manager, shows it on
Agency Requests, rings, and reminds every 5 minutes until somebody takes it. Contract, rules, phone-push setup and
deployment order (Agency Care first, then Booking): [SALES_SUPPORT_REQUESTS.md](SALES_SUPPORT_REQUESTS.md).
