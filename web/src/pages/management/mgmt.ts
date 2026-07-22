// ── Shared constants for the Management module (elder-friendly UI) ──
// ทุกสถานะต้องมี "สี + ข้อความ" เสมอ ห้ามใช้สีอย่างเดียว

export const BIG = {
  body: 18,          // ตัวอักษรเนื้อหาขั้นต่ำ
  title: 30,         // หัวข้อหลัก
  sub: 22,           // หัวข้อรอง
  btnHeight: 52,     // ปุ่มสูงอย่างน้อย 48px
};

export interface StatusMeta { label: string; color: string; bg: string }

export const STATUS: Record<string, StatusMeta> = {
  pending:     { label: 'Not started',          color: '#374151', bg: '#E5E7EB' },
  in_progress: { label: 'In progress',          color: '#FFFFFF', bg: '#2563EB' },
  waiting:     { label: 'Waiting for info',     color: '#FFFFFF', bg: '#EA580C' },
  submitted:   { label: 'Waiting for approval', color: '#FFFFFF', bg: '#7C3AED' },
  done:        { label: 'Completed',            color: '#FFFFFF', bg: '#16A34A' },
  overdue:     { label: 'Overdue',              color: '#FFFFFF', bg: '#DC2626' },
  cancelled:   { label: 'Cancelled',            color: '#374151', bg: '#E5E7EB' },
};

/** สถานะที่แสดงจริง — งานที่เลยกำหนดให้ขึ้น "Overdue" แทน */
export function shownStatus(t: { status: string; overdueDays?: number }): StatusMeta {
  if ((t.overdueDays ?? 0) > 0 && t.status !== 'done' && t.status !== 'cancelled') return STATUS.overdue;
  return STATUS[t.status] ?? STATUS.pending;
}

export const PRIORITY: Record<string, { label: string; color: string }> = {
  medium: { label: 'Normal',    color: '#2563EB' },
  high:   { label: 'Important', color: '#EA580C' },
  urgent: { label: 'Urgent',    color: '#DC2626' },
};

export const WORKLOAD: Record<string, { label: string; color: string }> = {
  available:  { label: 'Free to take work', color: '#16A34A' },
  normal:     { label: 'Normal workload',   color: '#2563EB' },
  busy:       { label: 'Quite busy',        color: '#EA580C' },
  overloaded: { label: 'Too much work',     color: '#DC2626' },
  on_leave:   { label: 'On leave',          color: '#6B7280' },
};

/** วันครบกำหนดแบบอ่านง่าย — ไม่ใช้ตัวย่อ */
export function dueText(dueDate?: string | null, overdueDays = 0): string {
  if (!dueDate) return 'No due date';
  if (overdueDays > 0) return `Overdue by ${overdueDays} day${overdueDays > 1 ? 's' : ''}`;
  const d = new Date(dueDate);
  const today = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }));
  const diff = Math.round((d.getTime() - today.getTime()) / 86400000);
  if (diff === 0) return 'Due today';
  if (diff === 1) return 'Due tomorrow';
  if (diff > 1 && diff <= 7) return `Due in ${diff} days`;
  return `Due ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`;
}

export const MENU = [
  { to: '/management', label: 'Home' },
  { to: '/management/tasks', label: 'All tasks' },
  { to: '/management/team', label: 'Team' },
  { to: '/reports', label: 'Reports' },
  { to: '/settings', label: 'Settings' },
];
