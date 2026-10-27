import { ddmmyy } from './exportName';

// export CSV รูปแบบเดียวกับรายงาน Weekly Activity — headers + rows, BOM UTF-8, ต่อท้ายชื่อไฟล์ด้วย -DDMMYY
export function exportCsv(headers: string[], rows: (string | number)[][], filename: string) {
  const lines = [headers, ...rows].map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','));
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.replace(/\.csv$/i, `-${ddmmyy()}.csv`);
  // The anchor must be IN the document and the URL must outlive the click. A detached anchor is
  // ignored by some browsers, and revoking the object URL in the same tick cancels the download
  // that was just started — both failures look identical to the user: the button does nothing.
  // (Hit before on CollectPro's authenticated downloads; same browser behaviour, same fix.)
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
}
