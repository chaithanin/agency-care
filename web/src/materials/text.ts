import { useT } from '../i18n';

/**
 * The words of the marketing-requisition screens, in Thai and English.
 *
 * Kept here, next to the screens, instead of in the shared dictionary: the shared file is large and
 * owned by everyone, and these screens are switched on separately. The server sends English; this is
 * where it is shown in the viewer's language. A key with no entry shows the English the server sent.
 */
const TH: Record<string, string> = {
  // stages
  'Draft': 'ฉบับร่าง', 'Waiting for agency manager': 'รอผู้จัดการเอเจนซี่อนุมัติ', 'Waiting for marketing': 'รอการตลาดอนุมัติ',
  'Sent back for changes': 'ส่งกลับให้แก้ไข', 'Approved': 'อนุมัติแล้ว', 'Preparing': 'กำลังจัดเตรียม', 'Ready': 'พร้อมส่งมอบ',
  'Partly handed over': 'ส่งมอบบางส่วน', 'Handed over — confirm receipt': 'ส่งมอบแล้ว — โปรดยืนยันการรับ', 'Completed': 'เสร็จสมบูรณ์',
  'Rejected': 'ไม่อนุมัติ', 'Cancelled': 'ยกเลิก',
  // availability
  'avail.available': 'มีของ', 'avail.low': 'เหลือน้อย', 'avail.out': 'หมด',
  // portal
  'portal.title': 'ขอเบิกสื่อการตลาด', 'portal.catalogue': 'เลือกสื่อ', 'portal.mine': 'ใบขอเบิกของฉัน', 'portal.logout': 'ออกจากระบบ',
  'portal.project': 'โครงการ', 'portal.noProject': 'ยังไม่มีโครงการที่ขอเบิกได้ — โปรดติดต่อทีมการตลาด', 'portal.projectNoStock': 'โครงการนี้ยังไม่เปิดให้เบิก',
  'portal.search': 'ค้นหาสื่อ', 'portal.all': 'ทั้งหมด', 'portal.free': 'ฟรี', 'portal.paid': 'มีค่าใช้จ่าย', 'portal.exVat': 'ยังไม่รวม VAT', 'portal.inVat': 'รวม VAT แล้ว',
  'portal.add': 'เพิ่ม', 'portal.cart': 'รายการที่เลือก', 'portal.cartEmpty': 'ยังไม่ได้เลือกสื่อ', 'portal.max': 'เบิกได้สูงสุด', 'portal.perRequest': 'ต่อใบขอ',
  'portal.method': 'วิธีรับของ', 'portal.pickup': 'รับเองที่สำนักงาน', 'portal.delivery': 'ให้จัดส่ง', 'portal.address': 'ที่อยู่จัดส่ง', 'portal.neededBy': 'ต้องการภายในวันที่',
  'portal.purpose': 'วัตถุประสงค์', 'portal.note': 'หมายเหตุ', 'portal.saveDraft': 'บันทึกฉบับร่าง', 'portal.saveChanges': 'บันทึกการแก้ไข',
  'portal.onePricingOnly': 'ใบขอเบิกหนึ่งใบเลือกได้เฉพาะสื่อฟรีทั้งหมด หรือสื่อมีค่าใช้จ่ายทั้งหมด', 'portal.mixedTitle': 'ปนกันไม่ได้',
  'portal.edit': 'แก้ไข', 'portal.submit': 'ส่งขออนุมัติ', 'portal.cancel': 'ยกเลิกใบขอ', 'portal.receive': 'ยืนยันว่าได้รับของแล้ว', 'portal.copy': 'คัดลอกเป็นใบใหม่',
  'portal.confirmCancel': 'ยกเลิกใบขอนี้ใช่หรือไม่?', 'portal.confirmReceive': 'ยืนยันว่าได้รับสื่อครบตามที่ส่งมอบแล้ว?', 'portal.back': 'กลับ', 'portal.yes': 'ยืนยัน',
  'portal.noRequests': 'ยังไม่มีใบขอเบิก', 'portal.progress': 'ความคืบหน้า', 'portal.history': 'ประวัติ', 'portal.handovers': 'การส่งมอบ', 'portal.lines': 'รายการสื่อ',
  'portal.returnedBy': 'ส่งกลับโดย', 'portal.reason': 'เหตุผล', 'portal.totals': 'สรุปค่าใช้จ่าย (คำนวณโดยระบบ)', 'portal.subtotal': 'รวมก่อน VAT', 'portal.vat': 'VAT',
  'portal.grand': 'รวมทั้งสิ้น', 'portal.paidSoFar': 'ชำระแล้ว', 'portal.balance': 'ค้างชำระ', 'portal.payNote': 'การชำระเงินทำกับฝ่ายการเงิน เจ้าหน้าที่จะบันทึกให้เมื่อได้รับเงิน',
  'portal.requested': 'ขอ', 'portal.approvedQty': 'อนุมัติ', 'portal.issuedQty': 'ส่งมอบ', 'portal.price': 'ราคา/หน่วย', 'portal.amount': 'จำนวนเงิน',
  'portal.created': 'สร้างเมื่อ', 'portal.requestNo': 'เลขที่', 'portal.stage': 'สถานะ', 'portal.type': 'ประเภท', 'portal.signingIn': 'กำลังเข้าสู่ระบบ…',
  'portal.ssoFailed': 'เข้าสู่ระบบไม่สำเร็จ ลิงก์อาจหมดอายุหรือถูกใช้แล้ว โปรดกลับไปที่ระบบจองแล้วกดปุ่มอีกครั้ง', 'portal.backToBooking': 'กลับไประบบจอง',
  'portal.level.1': 'ผู้จัดการเอเจนซี่', 'portal.level.2': 'การตลาด', 'Agency manager': 'ผู้จัดการเอเจนซี่', 'Marketing': 'การตลาด',
  'approve': 'อนุมัติ', 'reject': 'ไม่อนุมัติ', 'return': 'ส่งกลับให้แก้ไข', 'submit': 'ส่งขออนุมัติ', 'resubmit': 'ส่งใหม่', 'cancel': 'ยกเลิก', 'receive': 'ยืนยันการรับ',
  // staff
  'staff.title': 'ใบเบิกสื่อการตลาด', 'staff.inbox': 'รอฉันดำเนินการ', 'staff.all': 'ทั้งหมด', 'staff.settings': 'ตั้งค่า', 'staff.noAccess': 'บัญชีนี้ไม่ได้รับมอบหมายให้ทำงานกับใบเบิกสื่อ',
  'staff.agency': 'เอเจนซี่', 'staff.level': 'ขั้นอนุมัติ', 'staff.empty': 'ไม่มีรายการ', 'staff.filter': 'กรองสถานะ', 'staff.open': 'เปิด',
  'staff.approve': 'อนุมัติ', 'staff.return': 'ส่งกลับให้แก้ไข', 'staff.reject': 'ไม่อนุมัติ', 'staff.noteRequired': 'ต้องระบุเหตุผล', 'staff.note': 'หมายเหตุ / เหตุผล',
  'staff.qtyAtL2': 'ปรับจำนวนที่อนุมัติได้ (ลดได้เท่านั้น) — ระบบจะกันสต็อกตามจำนวนนี้', 'staff.prepare': 'เริ่มจัดเตรียม', 'staff.ready': 'จัดเตรียมเสร็จ พร้อมส่งมอบ',
  'staff.proof': 'หลักฐานการส่งมอบ', 'staff.noProof': 'ไม่มีไฟล์', 'staff.attach': 'แนบไฟล์หลักฐาน (รูปถ่าย/ใบรับของ)', 'staff.remove': 'เอาออก', 'staff.proofRequired': 'ต้องแนบอย่างน้อย 1 ไฟล์', 'staff.proofOptional': 'แนบหรือไม่แนบก็ได้', 'staff.proofLimits': 'รูป JPG/PNG/WEBP/HEIC หรือ PDF ไม่เกิน 10 ไฟล์ ไฟล์ละไม่เกิน 20 MB', 'staff.tooManyFiles': 'แนบได้ไม่เกิน 10 ไฟล์', 'staff.issue': 'บันทึกการส่งมอบ', 'staff.issueQty': 'จำนวนที่ส่งมอบครั้งนี้', 'staff.left': 'คงเหลือต้องส่ง', 'staff.cancelApproved': 'ยกเลิกใบที่อนุมัติแล้ว (คืนสต็อกที่กันไว้)',
  'staff.recordPayment': 'บันทึกการชำระเงิน', 'staff.kind': 'ประเภท', 'staff.payment': 'รับชำระ', 'staff.refund': 'คืนเงิน', 'staff.amount': 'จำนวนเงิน (บาท)', 'staff.method': 'ช่องทาง',
  'staff.transfer': 'โอน', 'staff.cash': 'เงินสด', 'staff.other': 'อื่น ๆ', 'staff.reference': 'เลขอ้างอิง', 'staff.paidAt': 'วันที่ชำระ', 'staff.payments': 'การชำระเงิน',
  'staff.approvers': 'ผู้อนุมัติ', 'staff.noApprover': 'ยังไม่มีผู้อนุมัติขั้นนี้ — ใบนี้จะค้างจนกว่าจะตั้งค่า', 'staff.paymentBlock': 'ต้องมีการชำระเงินก่อนส่งมอบ',
  'staff.save': 'บันทึก', 'staff.close': 'ปิด', 'staff.send': 'ยืนยัน', 'staff.done': 'ทำรายการแล้ว',
  'admin.settings': 'ตั้งค่าทั่วไป', 'admin.vat': 'อัตรา VAT เริ่มต้น (%)', 'admin.requirePay': 'ต้องชำระเงินก่อนส่งมอบ (ใบมีค่าใช้จ่าย)', 'admin.requireProof': 'ต้องแนบไฟล์หลักฐานตอนบันทึกการส่งมอบ', 'admin.separate': 'แยกหน้าที่: ผู้อนุมัติขั้น 2 ห้ามส่งมอบ/บันทึกชำระเงินใบเดียวกัน',
  'admin.assignments': 'ผู้อนุมัติและการเงิน', 'admin.role': 'บทบาท', 'admin.user': 'ผู้ใช้ (รหัส)', 'admin.agencyId': 'เอเจนซี่ (ไม่ระบุ = ทุกเอเจนซี่)', 'admin.projectId': 'โครงการ (ไม่ระบุ = ทุกโครงการ)',
  'admin.add': 'เพิ่ม', 'admin.closeIt': 'ปิดสิทธิ์', 'admin.items': 'สื่อที่เปิดให้เอเจนซี่เห็น', 'admin.visible': 'เปิดให้เห็น', 'admin.pricing': 'ราคา', 'admin.unitPrice': 'ราคา/หน่วย',
  'admin.priceIncl': 'ราคารวม VAT', 'admin.vatApplies': 'คิด VAT', 'admin.maxPer': 'สูงสุดต่อใบ', 'admin.lowAt': 'เหลือน้อยเมื่อ ≤', 'admin.warehouses': 'คลังของแต่ละโครงการ', 'admin.linkedProject': 'โครงการ',
  'admin.none': '— ไม่ผูก —', 'admin.approverL1': 'ผู้อนุมัติขั้น 1', 'admin.approverL2': 'ผู้อนุมัติขั้น 2 (การตลาด)', 'admin.finance': 'การเงิน',
  'rep.title': 'รายงาน', 'rep.from': 'ตั้งแต่วันที่', 'rep.to': 'ถึงวันที่', 'rep.download': 'ดาวน์โหลด', 'rep.requests': 'ใบขอเบิก', 'rep.lines': 'รายการสื่อ', 'rep.payments': 'การชำระเงิน', 'rep.handovers': 'การส่งมอบ',
  'rep.total': 'ใบขอเบิกในช่วงนี้', 'rep.billed': 'ยอดที่เรียกเก็บ (รวม VAT)', 'rep.paid': 'รับชำระแล้ว', 'rep.paymentStatus': 'สถานะการชำระ (ใบมีค่าใช้จ่าย)', 'rep.unpaid': 'ยังไม่ชำระ', 'rep.partial': 'ชำระบางส่วน', 'rep.settled': 'ชำระครบ',
  'rep.byStage': 'จำนวนตามสถานะ', 'rep.open': 'งานค้างตอนนี้', 'rep.openNote': 'นับทุกใบที่ยังไม่จบ ไม่ขึ้นกับช่วงวันที่', 'rep.oldest': 'ค้างนานสุด', 'rep.days': 'วัน',
  'rep.topItems': 'สื่อที่ถูกขอมากสุด', 'rep.topAgencies': 'เอเจนซี่ที่ขอมากสุด', 'rep.requestsCount': 'จำนวนใบ',
  'admin.l1Note': 'ขั้น 1 ใช้ผู้จัดการ Agency Support ที่ดูแลเอเจนซี่นั้นก่อน; รายการที่ตั้งตรงนี้ใช้เมื่อไม่มีผู้ดูแล',
};

export function useM() {
  const { lang } = useT();
  const m = (key: string): string => (lang === 'th' ? TH[key] ?? key : key.includes('.') ? EN[key] ?? key : EN_PLAIN[key] ?? key);
  return { m, lang };
}

/** English for the dotted keys (a plain English sentence from the server is its own key). */
const EN: Record<string, string> = {
  'avail.available': 'Available', 'avail.low': 'Low stock', 'avail.out': 'Out of stock',
  'portal.title': 'Request marketing materials', 'portal.catalogue': 'Choose materials', 'portal.mine': 'My requests', 'portal.logout': 'Sign out',
  'portal.project': 'Project', 'portal.noProject': 'No project you can request for yet — please contact the marketing team', 'portal.projectNoStock': 'This project is not open for requests yet',
  'portal.search': 'Search materials', 'portal.all': 'All', 'portal.free': 'Free', 'portal.paid': 'Paid', 'portal.exVat': 'excl. VAT', 'portal.inVat': 'incl. VAT',
  'portal.add': 'Add', 'portal.cart': 'Selected items', 'portal.cartEmpty': 'Nothing selected yet', 'portal.max': 'Up to', 'portal.perRequest': 'per request',
  'portal.method': 'How you receive it', 'portal.pickup': 'Pick up at the office', 'portal.delivery': 'Deliver to me', 'portal.address': 'Delivery address', 'portal.neededBy': 'Needed by',
  'portal.purpose': 'Purpose', 'portal.note': 'Note', 'portal.saveDraft': 'Save as draft', 'portal.saveChanges': 'Save changes',
  'portal.onePricingOnly': 'One request can hold only Free items or only Paid items', 'portal.mixedTitle': 'Cannot mix',
  'portal.edit': 'Edit', 'portal.submit': 'Submit for approval', 'portal.cancel': 'Cancel request', 'portal.receive': 'Confirm I received it', 'portal.copy': 'Copy into a new request',
  'portal.confirmCancel': 'Cancel this request?', 'portal.confirmReceive': 'Confirm you received everything that was handed over?', 'portal.back': 'Back', 'portal.yes': 'Confirm',
  'portal.noRequests': 'No requests yet', 'portal.progress': 'Progress', 'portal.history': 'History', 'portal.handovers': 'Hand-overs', 'portal.lines': 'Items',
  'portal.returnedBy': 'Sent back by', 'portal.reason': 'Reason', 'portal.totals': 'Cost summary (calculated by the system)', 'portal.subtotal': 'Subtotal excl. VAT', 'portal.vat': 'VAT',
  'portal.grand': 'Total', 'portal.paidSoFar': 'Paid', 'portal.balance': 'Balance due', 'portal.payNote': 'Payment is made with Finance; staff record it once the money arrives.',
  'portal.requested': 'Asked', 'portal.approvedQty': 'Approved', 'portal.issuedQty': 'Handed over', 'portal.price': 'Unit price', 'portal.amount': 'Amount',
  'portal.created': 'Created', 'portal.requestNo': 'No.', 'portal.stage': 'Status', 'portal.type': 'Type', 'portal.signingIn': 'Signing you in…',
  'portal.ssoFailed': 'Sign-in failed. The link may have expired or been used already — please go back to the booking system and press the button again.', 'portal.backToBooking': 'Back to booking',
  'portal.level.1': 'Agency manager', 'portal.level.2': 'Marketing',
  'staff.title': 'Marketing requisitions', 'staff.inbox': 'Waiting for me', 'staff.all': 'All', 'staff.settings': 'Settings', 'staff.noAccess': 'This account is not assigned to work on requisitions',
  'staff.agency': 'Agency', 'staff.level': 'Approval step', 'staff.empty': 'Nothing here', 'staff.filter': 'Filter by status', 'staff.open': 'Open',
  'staff.approve': 'Approve', 'staff.return': 'Send back for changes', 'staff.reject': 'Reject', 'staff.noteRequired': 'A reason is required', 'staff.note': 'Note / reason',
  'staff.qtyAtL2': 'Approved quantities (can only be lowered) — stock is set aside for these', 'staff.prepare': 'Start preparing', 'staff.ready': 'Prepared — ready to hand over',
  'staff.proof': 'Proof of hand-over', 'staff.noProof': 'no file', 'staff.attach': 'Attach proof (photo / signed slip)', 'staff.remove': 'Remove', 'staff.proofRequired': 'At least one file is required.', 'staff.proofOptional': 'Optional.', 'staff.proofLimits': 'JPG, PNG, WEBP, HEIC or PDF; up to 10 files, 20 MB each.', 'staff.tooManyFiles': 'No more than 10 files.', 'staff.issue': 'Record hand-over', 'staff.issueQty': 'Handed over now', 'staff.left': 'Still to hand over', 'staff.cancelApproved': 'Cancel an approved request (releases the stock set aside)',
  'staff.recordPayment': 'Record payment', 'staff.kind': 'Type', 'staff.payment': 'Payment received', 'staff.refund': 'Refund', 'staff.amount': 'Amount (THB)', 'staff.method': 'Method',
  'staff.transfer': 'Transfer', 'staff.cash': 'Cash', 'staff.other': 'Other', 'staff.reference': 'Reference', 'staff.paidAt': 'Paid on', 'staff.payments': 'Payments',
  'staff.approvers': 'Approvers', 'staff.noApprover': 'Nobody is set up to approve this step — the request waits until someone is', 'staff.paymentBlock': 'Payment is needed before hand-over',
  'staff.save': 'Save', 'staff.close': 'Close', 'staff.send': 'Confirm', 'staff.done': 'Done',
  'admin.settings': 'General settings', 'admin.vat': 'Default VAT rate (%)', 'admin.requirePay': 'Require payment before hand-over (paid requests)', 'admin.requireProof': 'Require proof files when recording a hand-over', 'admin.separate': 'Separate duties: the level-2 approver may not hand over or record payment for the same request',
  'admin.assignments': 'Approvers and Finance', 'admin.role': 'Role', 'admin.user': 'User (id)', 'admin.agencyId': 'Agency (blank = every agency)', 'admin.projectId': 'Project (blank = every project)',
  'admin.add': 'Add', 'admin.closeIt': 'Close', 'admin.items': 'Materials agencies can see', 'admin.visible': 'Visible', 'admin.pricing': 'Pricing', 'admin.unitPrice': 'Unit price',
  'admin.priceIncl': 'Price includes VAT', 'admin.vatApplies': 'VAT applies', 'admin.maxPer': 'Max per request', 'admin.lowAt': 'Low when ≤', 'admin.warehouses': 'Warehouse of each project', 'admin.linkedProject': 'Project',
  'admin.none': '— not linked —', 'admin.approverL1': 'Level-1 approver', 'admin.approverL2': 'Level-2 approver (Marketing)', 'admin.finance': 'Finance',
  'rep.title': 'Reports', 'rep.from': 'From', 'rep.to': 'To', 'rep.download': 'Download', 'rep.requests': 'requests', 'rep.lines': 'items', 'rep.payments': 'payments', 'rep.handovers': 'hand-overs',
  'rep.total': 'Requests in this period', 'rep.billed': 'Billed (incl. VAT)', 'rep.paid': 'Received', 'rep.paymentStatus': 'Payment status (paid requests)', 'rep.unpaid': 'Unpaid', 'rep.partial': 'Part paid', 'rep.settled': 'Settled',
  'rep.byStage': 'By status', 'rep.open': 'Open work now', 'rep.openNote': 'Every request not yet finished, whatever the dates', 'rep.oldest': 'oldest', 'rep.days': 'days',
  'rep.topItems': 'Most requested materials', 'rep.topAgencies': 'Agencies asking most', 'rep.requestsCount': 'Requests',
  'admin.l1Note': 'Level 1 uses the Agency Support manager assigned to the agency first; entries here apply when there is none.',
};

/** The plain (undotted) keys that are action words rather than sentences the server sent. */
const EN_PLAIN: Record<string, string> = {
  approve: 'Approved', reject: 'Rejected', return: 'Sent back', submit: 'Submitted', resubmit: 'Resubmit', cancel: 'Cancelled', receive: 'Received',
};
