// ต่อท้ายชื่อไฟล์ export ด้วยวันที่รูปแบบ DDMMYY (เช่น 070726)
export function ddmmyy(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}${p(d.getMonth() + 1)}${String(d.getFullYear()).slice(-2)}`;
}

// สร้างชื่อไฟล์ <base>-DDMMYY.<ext>
export function withDate(base: string, ext: string): string {
  return `${base}-${ddmmyy()}.${ext}`;
}
