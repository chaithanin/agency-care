import { ddmmyy } from './exportName';

// export CSV รูปแบบเดียวกับรายงาน Weekly Activity — headers + rows, BOM UTF-8, ต่อท้ายชื่อไฟล์ด้วย -DDMMYY
export function exportCsv(headers: string[], rows: (string | number)[][], filename: string) {
  const lines = [headers, ...rows].map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','));
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.replace(/\.csv$/i, `-${ddmmyy()}.csv`);
  a.click();
  URL.revokeObjectURL(url);
}
