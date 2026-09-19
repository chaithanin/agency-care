import { PrismaService } from '../prisma/prisma.service';

/**
 * เช็คว่าการแจ้งเตือน scheduled ตัวนี้เปิดอยู่ไหม (ตั้งค่าในหน้า Notification Center)
 * default = เปิด ถ้ายังไม่มี row ใน notification_settings (พฤติกรรมเดิมไม่เปลี่ยน)
 */
export async function notifEnabled(prisma: PrismaService, notifType: string): Promise<boolean> {
  const s = await prisma.notificationSetting.findUnique({ where: { notifType }, select: { isEnabled: true } }).catch(() => null);
  return !s || s.isEnabled;
}
