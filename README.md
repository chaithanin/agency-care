# Agency Care Enterprise

ระบบ CRM + Field-Sales สำหรับทีมขายอสังหาฯ — ดูแล/เข้าเยี่ยม Agency ภาคสนาม, จัดการ Lead→Deal, ติดตามการขาย, แจ้งเตือนหลายช่องทาง, และรายงานผู้บริหาร
รันจริงที่ **agency.chaithanin.com** (UI/รายงานเป็นภาษาอังกฤษล้วน + Google Translate 20 ภาษา)

> pnpm monorepo · NestJS + Prisma + PostgreSQL · React + MUI + Vite PWA · JWT · Docker บน Google Cloud Run

## โครงสร้าง

```
agency-care/
├── api/   NestJS + Prisma (REST API + เสิร์ฟ web build ใน production)
└── web/   React + MUI + Vite (PWA — มือถือ: GPS + กล้อง + Push + LINE LIFF)
```

---

## ฟังก์ชันการทำงาน (Features)

### 👥 Auth & People
- **Auth** — login JWT (access/refresh), role: `admin` / `super_admin` / `manager` / `closer` / `sales` + job positions (marketing, agency_support ฯลฯ)
- **Role switcher** (UI-only), impersonation สำหรับ admin
- **Employees / Users** — สร้างพนักงาน, ผูก user เดิม, กรอก LINE User ID
- **Profile** — รูปโปรไฟล์ (ดึงจาก LINE ได้), เชื่อมต่อ LINE/Telegram/WhatsApp/WeCom

### 🏢 Agencies
- **Agency List / Master Agency** — ข้อมูลเอเจนซี่ + พิกัด GPS + รูป + เอกสารสัญญา
- **Agency Matrix** — ปฏิทินกิจกรรม 20 วันทำการ ต่อกิจกรรม **P**lan · **C**all · **L**ine · **V**isit Agency · Visit **U**s · **B**ring Customer · **E**vent · **O**ther (บังคับเขียน Report/Notes ก่อนบันทึก)
- **Agency Profile Gate** — ต้องกรอกข้อมูล agency ครบก่อนสร้างกิจกรรม/ดีล (kill-switch `AGENCY_PROFILE_REQUIRED`)
- **Agency Score / Evaluation**, Transfers, Onboarding

### 🎯 Leads & Customers
- **Lead Registration** — สมัคร Lead (Title Mr./Mrs./Miss/Mx. + ชื่อ), ป้องกันซ้ำ (National ID + name/phone), มอบหมาย **หลาย Sales/Closer** ต่อ 1 lead
- **Lead detail** — Business info / Contact / Address / Deal / Task / Conversation / Activity / Quotation
- **Contacts**, Registration Report (CSV export), import จาก Venio

### 📊 Lead Status (Deals Kanban Pipeline)
- Kanban board (stage ปรับเองได้) + list view; ดีลลิงก์กับ lead อัตโนมัติเมื่อสร้าง lead
- **Multi-assignee** — ดีลแสดงในบอร์ดของ **ทุกคน** ที่ถูก assign; การ์ดโชว์ avatar stack (Sales น้ำเงิน + Closer เขียว) + tooltip รายชื่อ
- Filters (owner/agency/project/label/probability/stage/date), AI probability, Deal Report (funnel/win-rate/weighted)
- **Closed Deals** (restore ได้), **Booking**, **Deposit Tracking** (งวด/ค่าธรรมเนียม)

### 📍 Field Work
- **Site Visit** — วางแผนเยี่ยม, GPS check-in (ตรวจรัศมี), ถ่ายรูป before/during/after, Visit Report
- **Office Visit** — Old Customer / Agency with Appointment / Agency without Appointment / Online (+ auto-create Lead ให้ Sales ที่รับผิดชอบ)
- **Activity Plan / Calendar**, Assignments, Visit Summary Report
- **Compliance Engine** — mandatory report gate, daily planning compliance (L1/L2/L3), visit compliance + KPI

### 📢 Content & Requests
- **Promotions** — โปรโมชัน (รองรับ "ไม่มีวันหมดอายุ / until further notice" + ฟิลด์ Sales/Marketing: Payment Terms, Selling Points, Key Message, Sales Script, Artwork Copy ฯลฯ)
- **Company News / Announcements**, **Rules & Regulations**
- **Help Requests** — แจ้งปัญหา + SLA + ไฟล์แนบ (รูปเปิด lightbox ซูมได้), บอลลูนลัด, CSV export พร้อม description
- **Advertising Support Request**, Price List / Units inventory

### 🔔 Communication
- **Notification Center** — smart digests (Morning/Midday/Afternoon/Evening brief), planning/visit compliance, deal follow-up, reminders — เปิด/ปิดได้ต่อชนิด
- **Multi-channel fan-out** — LINE + Telegram + WhatsApp + WeCom (ส่งตามที่พนักงานผูกไว้)
- **LINE OA** — LIFF account linking, Flex message cards, quota check
- **LINE Broadcast** — ส่ง broadcast (scheduled/recurring, ต้อง approve), รายงานว่า matched/linked กี่คน
- **LINE Checker** — หน้าเดียวเช็คทุกเงื่อนไข (token+bot, quota, ใครผูก/ไม่ผูก, ใครเพิ่มเพื่อน OA) + ส่ง test + รายงานการส่ง (export PDF/Excel)
- **Call Log** — ประวัติการโทรจาก **SureMDM** (auto-sync รายชั่วโมง 08:00–16:00), จับเบอร์ → Agency/Customer, filter + pagination + export

### 📈 Reports & AI
- Site Visit Report · Office Visits Report · Deal Activity Report · Seller Performance · KPI · Agency Activity — **export CSV + PDF** (PDF อ่านได้ทั้ง light/dark theme)
- AI probability (deterministic), analytics provider = Gemini

### 🔌 Integrations
- **Mango ERP** — เตรียม client (service + RE base) สำหรับ sync Customers/Units/Projects/Bookings (inert จนกว่าจะตั้ง env)
- **Venio** — import deals/leads
- **SureMDM (42Gears)** — call-log sync (`POST /api/device` + `GET /api/calllog/{id}`)

### ⚙️ Platform
- **Real-time sync** (socket.io) — บอร์ด/ปฏิทิน/appointment refresh อัตโนมัติ (Cloud Run `min=max=1 instance`)
- **Workflow Automation Engine** — event-driven (WF1-14), kill-switch `WORKFLOW_AUTOMATION_DISABLED`
- **PWA** — มือถือ: GPS, กล้อง, Web Push
- **i18n** — อังกฤษเป็นฐาน + Google Translate

---

### เชื่อมต่อระบบ Booking
รับ webhook จาก booking.chaithanin.com ทุกครั้งที่มีการจอง/ยกเลิก → อัปเดตยอดขายเอเจนซี่ (`totalUnitsSold`, `lastSaleDate`, คะแนน) อัตโนมัติ
ตั้ง `BOOKING_WEBHOOK_SECRET` แล้วดู `docs/BOOKING_INTEGRATION.md`
กิจกรรมเอเจนซี่ (ล็อกอิน, price list, ใบเสนอราคา) และคำขอส่วนลดมาทาง webhook เดียวกัน ผลอนุมัติส่งกลับเมื่อตั้ง `BOOKING_BASE_URL` — ดู `docs/AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md`

## เริ่มใช้งาน (dev)

```bash
pnpm install
cp .env.example .env          # DATABASE_URL + JWT secrets
pnpm --filter ./api db:migrate
pnpm dev                      # api :3000 + web :5173
```

## Deploy (production)

รันจาก repo root บน commit ที่ merge แล้ว — ขึ้นเป็น canary ที่ 0% traffic ก่อนเสมอ:

```powershell
.\deploy.ps1
```

ตรวจ canary ก่อน (health / log / ฟีเจอร์ใหม่) แล้วจึงสลับ traffic แบบระบุชื่อ revision — ห้ามใช้ `--to-latest`
ขั้นตอนเต็ม การตรวจ และการย้อนกลับ (`.\rollback.ps1`) อยู่ใน [DEPLOYMENT.md](DEPLOYMENT.md)

- DB migrations = inline SQL ใน `PrismaService.applyPendingMigrations()` (ไม่ใช่ `prisma migrate`)
- ต้องตั้ง `--min-instances=1 --max-instances=1` (in-process cron + socket.io ไม่มี Redis adapter)

## เทคโนโลยี
| ส่วน | Stack |
|------|-------|
| Backend | NestJS 10, Prisma 5, PostgreSQL (Cloud SQL) |
| Frontend | React 18, MUI 6, Vite 5, react-router, socket.io |
| Auth | JWT (access/refresh) + argon2 |
| Deploy | Docker · Google Cloud Run (asia-east2) · Cloud SQL (POSTGRES_16, db-g1-small) |
| Integrations | LINE OA/LIFF · Telegram · WhatsApp · WeCom · SureMDM · Venio · Mango ERP · Gemini |
