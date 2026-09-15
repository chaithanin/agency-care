# Agency Promotion Management

โมดูลออกโปรโมชันเฉพาะรายเอเจนซี่ พร้อมจดหมายเสนอขนาด A4 สำหรับพิมพ์และส่งให้ลูกค้า

## เมนูและเส้นทาง

| หน้า | URL |
| --- | --- |
| รายการโปรโมชัน | `/agency-care/promotions` |
| สร้างใหม่ | `/agency-care/promotions/create` |
| รายละเอียด | `/agency-care/promotions/:id` |
| แก้ไข | `/agency-care/promotions/:id/edit` |
| พิมพ์จดหมาย A4 | `/agency-care/promotions/:id/print` |
| แม่แบบโปรโมชัน | `/agency-care/promotion-templates` |

เมนูอยู่ในกลุ่ม **Agencies** ถัดจาก Agency Matrix และมีแท็บ **Promotions** เพิ่มในหน้าโปรไฟล์ Agency

## ตารางข้อมูล

ใช้ `agencies`, `projects`, `users` ของเดิม ไม่สร้างซ้ำ — ตารางใหม่มีดังนี้

| ตาราง | หน้าที่ |
| --- | --- |
| `agency_promotions` | หัวเอกสาร: เลขที่ เอเจนซี่ ชื่อ ประเภท ช่วงวันที่ สถานะ เงื่อนไข โน้ตภายใน ผู้สร้าง/ผู้อนุมัติ |
| `agency_promotion_offers` | ข้อเสนอหลายรายการต่อหนึ่งโปรฯ (ประเภท มูลค่า หน่วย คำอธิบาย ลำดับ) |
| `agency_promotion_projects` | โครงการที่ร่วมรายการ เก็บทั้ง `project_id` และชื่อ ณ วันออกเอกสาร |
| `promotion_templates` | แม่แบบข้อเสนอที่ใช้ซ้ำได้ |
| `promotion_terms_templates` | ชุดเงื่อนไขมาตรฐานของบริษัท (`is_default` = ชุดที่โหลดอัตโนมัติ) |
| `agency_promotion_audit_logs` | ประวัติทุกการกระทำ: สร้าง แก้ไข อนุมัติ เผยแพร่ พิมพ์ ดาวน์โหลด ยกเลิก |
| `agency_promotion_sequences` | ตัวนับเลขที่เอกสารต่อปี (`AGP-2026-0001`) |

Migration อยู่ที่ `api/prisma/migrations/20260915090000_agency_promotions/` และ
`PrismaService.ensureAgencyPromotionTables()` สร้างตารางแบบ `IF NOT EXISTS` ให้อีกชั้น
เพื่อให้ deploy ที่ยังไม่ได้รัน `prisma migrate deploy` ใช้งานได้

## API

ทุกเส้นทางต้องผ่าน `JwtAuthGuard`

| Method | Endpoint | หมายเหตุ |
| --- | --- | --- |
| GET | `/api/agency-promotions` | ค้นหา/กรอง/เรียง/แบ่งหน้า |
| GET | `/api/agency-promotions/stats` | ตัวเลขการ์ดสรุป |
| GET | `/api/agency-promotions/:id` | รวมข้อเสนอ โครงการ และ audit log |
| POST | `/api/agency-promotions` | สร้าง (ส่ง `submitForApproval: true` เพื่อขออนุมัติทันที) |
| PUT | `/api/agency-promotions/:id` | แก้ไข พร้อมบันทึก diff ลง audit log |
| POST | `/api/agency-promotions/:id/submit` | ส่งขออนุมัติ |
| POST | `/api/agency-promotions/:id/approve` | อนุมัติ (Manager ขึ้นไป) |
| POST | `/api/agency-promotions/:id/publish` | เผยแพร่ซ้ำ |
| PATCH | `/api/agency-promotions/:id/cancel` | ยกเลิก — ไม่มี DELETE เพราะประวัติต้องอยู่ถาวร |
| POST | `/api/agency-promotions/:id/duplicate` | ทำซ้ำไปให้เอเจนซี่อื่น ออกเลขที่ใหม่ |
| POST | `/api/agency-promotions/:id/track/:action` | บันทึกว่าพิมพ์หรือดาวน์โหลด PDF |
| GET | `/api/agencies/:id/promotions` | ประวัติของเอเจนซี่รายนั้น |
| GET | `/api/agency-promotions/meta/{projects,agencies,branding,default-terms}` | ข้อมูลประกอบฟอร์ม |
| GET POST PUT DELETE | `/api/agency-promotions/templates` | แม่แบบ (Admin) |
| GET POST PUT | `/api/agency-promotions/terms-templates` | เงื่อนไขกลาง (Admin) |

## สถานะ

`draft → pending_approval → upcoming/active → expired` และ `cancelled` (ยกเลิกด้วยมือ)

สามสถานะกลางคำนวณจากวันที่อัตโนมัติทุกครั้งที่เรียกรายการ — ส่วน `draft`, `pending_approval`,
`cancelled` เป็นการตัดสินใจของคน ระบบไม่เปลี่ยนให้

## สิทธิ์

| บทบาท | ทำได้ |
| --- | --- |
| Agency Care / Sales | สร้างร่าง แก้ร่างของตัวเอง ดูทุกใบ พิมพ์/ดาวน์โหลด |
| Manager / Closer | อนุมัติ เผยแพร่ ยกเลิก แก้ใบที่เผยแพร่แล้ว |
| Admin / Super Admin | ทุกอย่าง + จัดการแม่แบบ เงื่อนไขกลาง และแบรนด์เอกสาร + แก้ใบที่หมดอายุ |

ตรวจสิทธิ์ที่เซิร์ฟเวอร์เสมอ ฝั่งหน้าเว็บซ่อนปุ่มเพื่อความสะดวกเท่านั้น

## เอกสาร A4

`web/src/components/promotion/PromotionLetter.tsx` วางด้วยหน่วยมิลลิเมตรทั้งใบ
(186 × 270 มม. พอดีพื้นที่พิมพ์ A4 ที่ margin 12 มม.) พื้นขาวหมึกเข้มเสมอแม้แอปอยู่โหมดมืด

ตอนพิมพ์ CSS จะซ่อนทุกอย่างนอกจากตัวจดหมาย (เมนู ปุ่ม แถบบน) ส่วน PDF สร้างด้วย
html2canvas + jsPDF ชื่อไฟล์รูปแบบ `AgencyName_Promotion_AGP-2026-0001.pdf`

โลโก้และสีเอกสารตั้งค่าได้ที่ Master Data หมวด `promotion_branding`
(คีย์: `companyLogo`, `footerLogo`, `documentBorder`, `brandPrimaryColor`, `brandSecondaryColor`,
`address`, `website`) หรือผ่าน env `PROMO_*` — ไม่มีการฝังรูปไว้ในโค้ด

## การตรวจสอบ

สโมคเทสต์ยิงของจริงผ่าน HTTP อยู่ที่ `api/test/agency-promotion.e2e.mjs` — ครอบคลุม 39 เคส:
validation, สิทธิ์ตาม role, workflow ทั้งสาย, audit log, ค้นหา/กรอง, ทำซ้ำ, ยกเลิก
และการยืนยันว่าไม่มี endpoint DELETE

```bash
# ต้องมี API รันอยู่ และมีผู้ใช้ role manager + sales, agency 2 ราย, project อย่างน้อย 1 โครงการ
API_BASE=http://localhost:3000/api \
TEST_MANAGER=manager@example.com TEST_SALES=sales@example.com TEST_PASSWORD='...' \
node api/test/agency-promotion.e2e.mjs
```

ผลการทดสอบบนเครื่อง (PostgreSQL 16 + API + เว็บจริง): API 39/39 ผ่าน และเดินหน้าเว็บด้วยเบราว์เซอร์จริง
อีก 22 เคสผ่านทั้งหมด — สร้าง/อนุมัติ/พิมพ์/ดาวน์โหลด PDF (ไฟล์ A4 หน้าเดียว ~300 KB) จากหน้าจอจริง
