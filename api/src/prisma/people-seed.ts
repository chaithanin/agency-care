/**
 * ข้อมูลตั้งต้นของโครงสร้าง People — Department / Position / Zone
 * ตามที่ Management กำหนด (แยก 3 มิติ: สังกัด · ตำแหน่งงาน · สิทธิ์เข้าระบบ)
 *
 * seed แบบ idempotent: เพิ่มเฉพาะที่ยังไม่มี ไม่ทับของที่ผู้ใช้แก้เอง
 */

export const DEPARTMENTS: { code: string; name: string }[] = [
  { code: 'SALES', name: 'Sales' },
  { code: 'AGENCY_SUPPORT', name: 'Agency Support' },
  { code: 'MARKETING', name: 'Marketing' },
  { code: 'HR', name: 'HR' },
  { code: 'FINANCE', name: 'Finance' },
  { code: 'ACCOUNTING', name: 'Accounting' },
  { code: 'IT', name: 'IT' },
  { code: 'MANAGEMENT', name: 'Management' },
];

/** ตำแหน่งงาน จัดกลุ่มตามแผนก */
export const POSITIONS: { code: string; name: string; dept: string }[] = [
  // Sales
  { code: 'SALES_EXECUTIVE', name: 'Sales Executive', dept: 'SALES' },
  { code: 'SENIOR_SALES', name: 'Senior Sales', dept: 'SALES' },
  { code: 'SALES_SUPERVISOR', name: 'Sales Supervisor', dept: 'SALES' },
  { code: 'SALES_MANAGER', name: 'Sales Manager', dept: 'SALES' },
  { code: 'CLOSER', name: 'Closer', dept: 'SALES' },
  { code: 'CLOSING_MANAGER', name: 'Closing Manager', dept: 'SALES' },
  // Agency
  { code: 'AGENCY_SUPPORT', name: 'Agency Support', dept: 'AGENCY_SUPPORT' },
  { code: 'SENIOR_AGENCY_SUPPORT', name: 'Senior Agency Support', dept: 'AGENCY_SUPPORT' },
  { code: 'AGENCY_SUPPORT_MANAGER', name: 'Agency Support Manager', dept: 'AGENCY_SUPPORT' },
  // Marketing
  { code: 'MARKETING_OFFICER', name: 'Marketing Officer', dept: 'MARKETING' },
  { code: 'MARKETING_EXECUTIVE', name: 'Marketing Executive', dept: 'MARKETING' },
  { code: 'MARKETING_MANAGER', name: 'Marketing Manager', dept: 'MARKETING' },
  // HR
  { code: 'HR_OFFICER', name: 'HR Officer', dept: 'HR' },
  { code: 'HR_MANAGER', name: 'HR Manager', dept: 'HR' },
  // IT
  { code: 'IT_SUPPORT', name: 'IT Support', dept: 'IT' },
  { code: 'PROGRAMMER', name: 'Programmer', dept: 'IT' },
  { code: 'SYSTEM_ADMINISTRATOR', name: 'System Administrator', dept: 'IT' },
  { code: 'IT_MANAGER', name: 'IT Manager', dept: 'IT' },
  // Finance
  { code: 'FINANCE_OFFICER', name: 'Finance Officer', dept: 'FINANCE' },
  { code: 'ACCOUNTANT', name: 'Accountant', dept: 'ACCOUNTING' },
  { code: 'FINANCE_MANAGER', name: 'Finance Manager', dept: 'FINANCE' },
  // Management
  { code: 'ASSISTANT_MANAGER', name: 'Assistant Manager', dept: 'MANAGEMENT' },
  { code: 'MANAGER', name: 'Manager', dept: 'MANAGEMENT' },
  { code: 'GENERAL_MANAGER', name: 'General Manager', dept: 'MANAGEMENT' },
  { code: 'DIRECTOR', name: 'Director', dept: 'MANAGEMENT' },
  { code: 'CEO', name: 'CEO', dept: 'MANAGEMENT' },
  { code: 'BUSINESSMAN', name: 'Businessman', dept: 'MANAGEMENT' },
  // Online Sale (owner, 2026-11-27): the Online Sale tab and its reminders follow Employee.position
  // 'online_sale', and the master had no position that set it — choosing any position here wrote
  // 'sales' over it. APPEND ONLY: the seed id is the index (seed_pos_NNN), so an entry inserted
  // above would take an id that already exists and silently never be created.
  { code: 'ONLINE_SALE', name: 'Online Sale', dept: 'SALES' },
];

export const ZONES: { code: string; name: string }[] = [
  { code: 'ZONE_1', name: 'Zone 1' },
  { code: 'ZONE_2', name: 'Zone 2' },
  { code: 'BANGKOK', name: 'Bangkok' },
  { code: 'PATTAYA', name: 'Pattaya' },
  { code: 'PHUKET', name: 'Phuket' },
  { code: 'CHIANG_MAI', name: 'Chiang Mai' },
];

/** สิทธิ์เฉพาะทางแบบ checkbox — เก็บใน Employee.permissions */
export const PERMISSION_KEYS = [
  'canLogin', 'canApprove', 'canCreateBooking', 'canEditPrice', 'canDelete',
  'canExport', 'canManageUsers', 'canViewDashboard', 'canAssignLead',
  'canReceiveLead', 'canReceiveNotification', 'canUseMobileApp',
] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export const PERMISSION_LABELS: Record<string, string> = {
  canLogin: 'Can Login',
  canUseMobileApp: 'Mobile App',
  canApprove: 'Can Approve',
  canCreateBooking: 'Can Create Booking',
  canEditPrice: 'Can Edit Price',
  canDelete: 'Can Delete',
  canExport: 'Can Export',
  canManageUsers: 'Can Manage Users',
  canViewDashboard: 'Can View Dashboard',
  canAssignLead: 'Can Assign Lead',
  canReceiveLead: 'Can Receive Lead',
  canReceiveNotification: 'Can Receive Notification',
};

/** ค่าเริ่มต้นตามฟอร์ม Add Employee */
export const DEFAULT_PERMISSIONS: Record<string, boolean> = {
  canLogin: true, canUseMobileApp: true, canApprove: false, canCreateBooking: false,
  canEditPrice: false, canDelete: false, canExport: false, canManageUsers: false,
  canViewDashboard: true, canAssignLead: false, canReceiveLead: false,
  canReceiveNotification: true,
};

/**
 * ตำแหน่งใหม่ (JobPosition) → ตำแหน่งเดิม (EmployeePosition enum)
 *
 * ตรรกะเดิมหลายที่ยังอ่าน Employee.position อยู่ (closer เห็นทีมตัวเอง,
 * agency_support_manager ลบแผนได้, businessman ไม่ต้องมีแผน) จึงต้องเซ็ตคู่กันไว้
 * ไม่งั้นเลือกตำแหน่งในฟอร์มใหม่แล้วสิทธิ์จะไม่ขยับ
 */
export function legacyPositionFor(positionCode?: string | null): 'sales' | 'closer' | 'agency_support' | 'agency_support_manager' | 'businessman' | 'online_sale' {
  switch (positionCode) {
    case 'ONLINE_SALE':
      return 'online_sale';
    case 'CLOSER':
    case 'CLOSING_MANAGER':
      return 'closer';
    case 'AGENCY_SUPPORT':
    case 'SENIOR_AGENCY_SUPPORT':
      return 'agency_support';
    case 'AGENCY_SUPPORT_MANAGER':
      return 'agency_support_manager';
    case 'BUSINESSMAN':
      return 'businessman';
    default:
      return 'sales';
  }
}
