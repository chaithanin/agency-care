import jsPDF from 'jspdf';

interface DayVisit {
  agencyName: string;
  status: string;
  employeeName: string;
}

interface CalendarData {
  year: number;
  month: number;
  days: Record<string, DayVisit[]>;
  holidays: string[];
  empHolidays: string[];
  sales: { id: string; name: string }[];
}

const ACTIVITY_TYPES: Record<string, { emoji: string; color: string }> = {
  'Site Visit': { emoji: '🟢', color: '#4CAF50' },
  'Showroom': { emoji: '🔵', color: '#2196F3' },
  'Call Confirm': { emoji: '🟡', color: '#FFC107' },
  'Training': { emoji: '🟣', color: '#9C27B0' },
  'PR': { emoji: '🟠', color: '#FF9800' },
  'Meeting': { emoji: '🔴', color: '#F44336' },
  'Holiday': { emoji: '⚫', color: '#424242' },
  'Leave': { emoji: '⭕', color: '#757575' },
};

export function generateActivityCalendarPDF(
  data: CalendarData,
  employeeName: string,
  monthStr: string
): jsPDF {
  const pdf = new jsPDF('p', 'mm', 'a4');
  const pageWidth = pdf.internal.pageSize.getWidth();
  const margin = 10;
  const contentWidth = pageWidth - 2 * margin;
  let yPos = margin;

  const safeMonth = monthStr || 'Calendar';
  const safeEmployee = employeeName || 'All';

  // Header
  pdf.setFontSize(16);
  pdf.text('Activity Calendar', margin, yPos);
  pdf.setFontSize(10);
  pdf.text(safeMonth, pageWidth - margin - 40, yPos);
  yPos += 8;

  pdf.setDrawColor(0);
  pdf.line(margin, yPos, pageWidth - margin, yPos);
  yPos += 4;

  // Filter By
  pdf.setFontSize(10);
  pdf.text('Filter By', margin, yPos);
  yPos += 5;

  pdf.setFontSize(8);
  pdf.setFillColor(240, 240, 240);
  pdf.rect(margin, yPos, contentWidth, 3, 'F');
  pdf.text(`Employee: ${safeEmployee}`, margin + 2, yPos + 2);
  yPos += 6;

  // Calendar Type
  pdf.setFontSize(10);
  pdf.text('Calendar Type', margin, yPos);
  yPos += 4;

  const calTypes = ['Site Visit', 'Showroom', 'Call Confirm', 'Training', 'PR', 'Meeting', 'Holiday', 'Leave'];
  pdf.setFontSize(8);
  for (let i = 0; i < calTypes.length; i++) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const xPos = margin + (col * contentWidth) / 4;
    const cellYPos = yPos + row * 4;
    const type = calTypes[i];
    const emoji = ACTIVITY_TYPES[type]?.emoji || '☑';
    pdf.text(`☑ ${emoji} ${type}`, xPos, cellYPos);
  }
  yPos += 12;

  pdf.line(margin, yPos, pageWidth - margin, yPos);
  yPos += 4;

  // Calendar Grid
  const parts = monthStr.split('-');
  if (parts.length !== 2) {
    pdf.text('Invalid month format', margin, yPos);
    return pdf;
  }

  const yStr = parts[0] || '2026';
  const mStr = parts[1] || '07';
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const daysInMonth = new Date(y, m, 0).getDate();
  const firstDayOfMonth = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();

  const cellWidth = contentWidth / 7;
  const cellHeight = 20;
  const daysOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // Days header
  pdf.setFontSize(9);
  pdf.setFont(undefined, 'bold' as any);
  for (let i = 0; i < 7; i++) {
    pdf.setFillColor(242, 242, 242);
    pdf.rect(margin + i * cellWidth, yPos, cellWidth, 5, 'F');
    pdf.text(daysOfWeek[i], margin + i * cellWidth + 2, yPos + 3);
  }
  yPos += 5;

  // Calendar cells
  pdf.setFont(undefined, 'normal' as any);
  let currentDay = 1;

  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 7; col++) {
      const cellX = margin + col * cellWidth;
      const cellY = yPos + row * cellHeight;

      pdf.setDrawColor(200);
      pdf.rect(cellX, cellY, cellWidth, cellHeight);

      if (row === 0 && col < firstDayOfMonth) {
        // Empty cell
      } else if (currentDay <= daysInMonth) {
        const dateStr = `${monthStr}-${String(currentDay).padStart(2, '0')}`;
        const visits = data.days[dateStr] || [];
        const isHoliday = data.empHolidays?.includes(dateStr);

        if (isHoliday) {
          pdf.setFillColor(253, 236, 234);
        } else if (visits.length > 0) {
          pdf.setFillColor(240, 248, 255);
        }
        pdf.rect(cellX, cellY, cellWidth, cellHeight, 'F');

        pdf.setFontSize(10);
        pdf.setFont(undefined, 'bold' as any);
        pdf.text(String(currentDay), cellX + 1, cellY + 3);

        if (visits.length > 0) {
          pdf.setFontSize(7);
          pdf.setFont(undefined, 'normal' as any);
          pdf.setTextColor(21, 101, 192);
          pdf.text(`(${visits.length})`, cellX + 12, cellY + 3);
          pdf.setTextColor(0, 0, 0);

          for (let i = 0; i < Math.min(3, visits.length); i++) {
            const agency = visits[i].agencyName || '';
            const short = agency.length > 12 ? agency.substring(0, 10) + '..' : agency;
            pdf.text(short, cellX + 1, cellY + 6 + i * 3);
          }
        }

        if (isHoliday) {
          pdf.setFont(undefined, 'bold' as any);
          pdf.setFontSize(6);
          pdf.setTextColor(192, 0, 0);
          pdf.text('HOLIDAY', cellX + 1, cellY + cellHeight - 1);
          pdf.setTextColor(0, 0, 0);
        }

        currentDay++;
      }
    }
  }

  yPos += 6 * cellHeight + 4;

  // Summary
  pdf.line(margin, yPos, pageWidth - margin, yPos);
  yPos += 4;

  pdf.setFontSize(10);
  pdf.setFont(undefined, 'bold' as any);
  pdf.text('Summary', margin, yPos);
  yPos += 5;

  let totalVisits = 0;
  const visitsByType: Record<string, number> = {};
  for (const dayVisits of Object.values(data.days)) {
    for (const visit of dayVisits) {
      totalVisits++;
      visitsByType[visit.status] = (visitsByType[visit.status] || 0) + 1;
    }
  }

  pdf.setFontSize(8);
  pdf.setFont(undefined, 'normal' as any);
  for (const [type, count] of Object.entries(visitsByType).slice(0, 6)) {
    const emoji = ACTIVITY_TYPES[type]?.emoji || '○';
    pdf.text(`${emoji} ${type}: ${count}`, margin, yPos);
    yPos += 4;
  }
  pdf.text(`Total Visits: ${totalVisits}`, margin, yPos);

  return pdf;
}

export async function generateActivityCalendarPDFPerPerson(
  allData: Record<string, CalendarData>,
  monthStr: string,
  sales: Array<{ id: string; name: string }>
): Promise<jsPDF> {
  const pdf = new jsPDF('p', 'mm', 'a4');
  let isFirst = true;
  const safeMonth = monthStr || '2026-07';

  for (const sale of sales) {
    const data = allData[sale.id];
    if (!data) continue;

    if (!isFirst) pdf.addPage();
    isFirst = false;

    const pageWidth = pdf.internal.pageSize.getWidth();
    const margin = 10;
    let yPos = margin;
    const saleName = sale.name || 'Employee';

    // Header
    pdf.setFontSize(14);
    pdf.text(`Activity Calendar - ${saleName}`, margin, yPos);
    pdf.setFontSize(10);
    pdf.text(safeMonth, pageWidth - margin - 30, yPos);
    yPos += 8;

    pdf.setDrawColor(0);
    pdf.line(margin, yPos, pageWidth - margin, yPos);
    yPos += 4;

    // Calendar grid
    const parts = safeMonth.split('-');
    if (parts.length !== 2) continue;

    const yStr = parts[0] || '2026';
    const mStr = parts[1] || '07';
    const y = parseInt(yStr, 10);
    const m = parseInt(mStr, 10);
    const daysInMonth = new Date(y, m, 0).getDate();
    const firstDayOfMonth = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();

    const contentWidth = pageWidth - 2 * margin;
    const cellWidth = contentWidth / 7;
    const cellHeight = 18;
    const daysOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    // Days header
    pdf.setFontSize(9);
    pdf.setFont(undefined, 'bold' as any);
    for (let i = 0; i < 7; i++) {
      pdf.setFillColor(200, 200, 200);
      pdf.rect(margin + i * cellWidth, yPos, cellWidth, 4, 'F');
      pdf.text(daysOfWeek[i], margin + i * cellWidth + 2, yPos + 3);
    }
    yPos += 4;

    // Calendar cells
    pdf.setFont(undefined, 'normal' as any);
    let currentDay = 1;

    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 7; col++) {
        const cellX = margin + col * cellWidth;
        const cellY = yPos + row * cellHeight;

        pdf.setDrawColor(150);
        pdf.rect(cellX, cellY, cellWidth, cellHeight);

        if (row === 0 && col < firstDayOfMonth) {
          // Empty
        } else if (currentDay <= daysInMonth) {
          const dateStr = `${safeMonth}-${String(currentDay).padStart(2, '0')}`;
          const visits = data.days[dateStr] || [];

          if (visits.length > 0) {
            pdf.setFillColor(230, 245, 255);
          }
          pdf.rect(cellX, cellY, cellWidth, cellHeight, 'F');

          pdf.setFontSize(11);
          pdf.setFont(undefined, 'bold' as any);
          pdf.text(String(currentDay), cellX + 2, cellY + 4);

          pdf.setFontSize(7);
          pdf.setFont(undefined, 'normal' as any);
          for (let i = 0; i < Math.min(2, visits.length); i++) {
            const agencyName = visits[i].agencyName || '';
            const short = agencyName.substring(0, 10);
            pdf.text(short, cellX + 2, cellY + 7 + i * 3);
          }

          if (visits.length > 2) {
            pdf.text(`+${visits.length - 2}`, cellX + 2, cellY + 13);
          }

          currentDay++;
        }
      }
    }

    yPos += 6 * cellHeight + 4;

    // Summary
    pdf.setFontSize(9);
    pdf.setFont(undefined, 'bold' as any);
    pdf.text('Summary', margin, yPos);
    yPos += 4;

    let total = 0;
    const byType: Record<string, number> = {};
    for (const dv of Object.values(data.days)) {
      for (const v of dv) {
        total++;
        byType[v.status] = (byType[v.status] || 0) + 1;
      }
    }

    pdf.setFontSize(8);
    pdf.setFont(undefined, 'normal' as any);
    for (const [type, count] of Object.entries(byType).slice(0, 5)) {
      const safeType = type || 'Unknown';
      pdf.text(`${safeType}: ${count}`, margin, yPos);
      yPos += 3;
    }
    pdf.text(`Total: ${total}`, margin, yPos);
  }

  return pdf;
}
