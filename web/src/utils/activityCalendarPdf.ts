import jsPDF from 'jspdf';

interface DayVisit {
  agencyName: string;
  status: string;
  employeeName: string;
  startTime?: string;
  endTime?: string;
}

interface CalendarData {
  year: number;
  month: number;
  days: Record<string, DayVisit[]>;
  holidays: string[];
  empHolidays: string[];
  sales: { id: string; name: string }[];
}

const ACTIVITY_TYPES = {
  'Site Visit': { emoji: '🟢', color: '#4CAF50' },
  'Showroom': { emoji: '🔵', color: '#2196F3' },
  'Call Confirm': { emoji: '🟡', color: '#FFC107' },
  'Training': { emoji: '🟣', color: '#9C27B0' },
  'PR': { emoji: '🟠', color: '#FF9800' },
  'Meeting': { emoji: '🔴', color: '#F44336' },
  'Holiday': { emoji: '⚫', color: '#424242' },
  'Leave': { emoji: '⭕', color: '#757575' },
};

export async function generateActivityCalendarPDF(
  data: CalendarData,
  employeeName: string,
  monthStr: string,
  selectedDate?: string
) {
  const pdf = new jsPDF('p', 'mm', 'a4');
  const pageWidth = pdf.internal.pageSize.getWidth();
  const margin = 10;
  const contentWidth = pageWidth - 2 * margin;
  let yPos = margin;

  // ============== HEADER ==============
  pdf.setFontSize(16);
  pdf.text('Activity Calendar', margin, yPos);
  pdf.setFontSize(10);
  pdf.text(monthStr || 'Calendar', pageWidth - margin - 40, yPos);
  yPos += 8;

  // Separator line
  pdf.setDrawColor(0);
  pdf.line(margin, yPos, pageWidth - margin, yPos);
  yPos += 4;

  // ============== FILTERS SECTION ==============
  pdf.setFontSize(10);
  pdf.text('Filter By', margin, yPos);
  yPos += 5;

  pdf.setFontSize(8);
  const filterBoxHeight = 3;
  const filterY = yPos;
  pdf.setFillColor(240, 240, 240);
  pdf.rect(margin, filterY, contentWidth, filterBoxHeight, 'F');
  pdf.text(`Employee: ${employeeName || 'All'}`, margin + 2, filterY + 2);
  yPos += 6;

  // Calendar Type Checkboxes
  pdf.setFontSize(10);
  pdf.text('Calendar Type', margin, yPos);
  yPos += 4;

  const calendarTypes = ['Site Visit', 'Showroom', 'Call Confirm', 'Training', 'PR', 'Meeting', 'Holiday', 'Leave'];
  const colWidth = contentWidth / 4;
  let colIndex = 0;
  for (const type of calendarTypes) {
    const xPos = margin + (colIndex % 4) * colWidth;
    const typeYPos = yPos + Math.floor(colIndex / 4) * 4;
    const emoji = ACTIVITY_TYPES[type as keyof typeof ACTIVITY_TYPES]?.emoji || '☑️';
    pdf.text(`☑ ${emoji} ${type}`, xPos, typeYPos);
    colIndex++;
  }
  yPos += 12;

  // Date Range
  pdf.setFontSize(10);
  pdf.text('Date Range', margin, yPos);
  yPos += 4;
  pdf.setFontSize(9);
  pdf.text(monthStr || 'N/A', margin, yPos);
  yPos += 6;

  // View Mode
  pdf.setFontSize(10);
  pdf.text('View: (Month)', margin, yPos);
  yPos += 6;

  // Separator
  pdf.line(margin, yPos, pageWidth - margin, yPos);
  yPos += 4;

  // ============== CALENDAR GRID ==============
  if (!monthStr) throw new Error('Month string is required');
  const [y, m] = monthStr.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const firstDayOfMonth = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();

  const cellWidth = contentWidth / 7;
  const cellHeight = 20;

  // Days of week header
  const daysOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  pdf.setFontSize(9);
  pdf.setFont(undefined, 'bold');
  for (let i = 0; i < 7; i++) {
    pdf.setFillColor(242, 242, 242);
    pdf.rect(margin + i * cellWidth, yPos, cellWidth, 5, 'F');
    pdf.text(daysOfWeek[i], margin + i * cellWidth + 2, yPos + 3);
  }
  yPos += 5;

  // Calendar cells
  pdf.setFont(undefined, 'normal');
  let currentDay = 1;

  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 7; col++) {
      const cellX = margin + col * cellWidth;
      const cellY = yPos + row * cellHeight;

      // Draw cell border
      pdf.setDrawColor(200);
      pdf.rect(cellX, cellY, cellWidth, cellHeight);

      let dayNum = '';
      if (row === 0 && col < firstDayOfMonth) {
        // Empty cell
      } else if (currentDay <= daysInMonth) {
        dayNum = String(currentDay);
        const dateStr = `${monthStr}-${String(currentDay).padStart(2, '0')}`;
        const visits = data.days[dateStr] || [];
        const isHoliday = data.empHolidays?.includes(dateStr);

        // Background color
        if (isHoliday) {
          pdf.setFillColor(253, 236, 234); // Light red for holiday
        } else if (visits.length > 0) {
          pdf.setFillColor(240, 248, 255); // Light blue for visits
        }
        pdf.rect(cellX, cellY, cellWidth, cellHeight, 'F');

        // Day number
        pdf.setFontSize(10);
        pdf.setFont(undefined, 'bold');
        pdf.text(dayNum, cellX + 1, cellY + 3);

        // Visit count
        if (visits.length > 0) {
          pdf.setFontSize(7);
          pdf.setFont(undefined, 'normal');
          pdf.setTextColor(21, 101, 192);
          pdf.text(`(${visits.length})`, cellX + 12, cellY + 3);
          pdf.setTextColor(0, 0, 0);

          // Agency names (max 3 lines)
          for (let i = 0; i < Math.min(3, visits.length); i++) {
            const agency = visits[i].agencyName;
            const shortAgency = agency.length > 15 ? agency.substring(0, 12) + '...' : agency;
            pdf.text(shortAgency, cellX + 1, cellY + 6 + i * 3);
          }
        }

        // Holiday indicator
        if (isHoliday) {
          pdf.setFont(undefined, 'bold');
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

  // ============== SELECTED DAY DETAIL ==============
  if (selectedDate && monthStr) {
    pdf.line(margin, yPos, pageWidth - margin, yPos);
    yPos += 4;

    pdf.setFontSize(10);
    pdf.setFont(undefined, 'bold');
    pdf.text('Selected Day Detail', margin, yPos);
    yPos += 5;

    const visits = data.days[selectedDate] || [];
    const parts = selectedDate.split('-');
    if (parts.length === 3) {
      const [yy, mm, dd] = parts.map(Number);
      const dateObj = new Date(Date.UTC(yy, mm - 1, dd));
      const dateFormatted = dateObj.toLocaleDateString('th-TH', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });

      pdf.setFontSize(9);
      pdf.setFont(undefined, 'normal');
      pdf.text(`วันที่: ${dateFormatted}`, margin, yPos);
      yPos += 5;
    }

    pdf.setFillColor(240, 240, 240);
    pdf.rect(margin, yPos, contentWidth, 3, 'F');
    yPos += 3;

    // Activities for the day
    if (visits.length > 0) {
      pdf.setFontSize(8);
      for (let i = 0; i < Math.min(8, visits.length); i++) {
        const visit = visits[i];
        const startTime = visit.startTime || `${9 + i}:00`;
        const endTime = visit.endTime || `${10 + i}:00`;
        const emoji = ACTIVITY_TYPES[visit.status as keyof typeof ACTIVITY_TYPES]?.emoji || '○';

        pdf.text(`${startTime} - ${endTime}  ${emoji} ${visit.status}  ${visit.agencyName}`, margin + 2, yPos);
        yPos += 4;
      }
    } else {
      pdf.text('No visits scheduled for this day', margin + 2, yPos);
      yPos += 4;
    }

    yPos += 2;
  }

  // ============== SUMMARY ==============
  pdf.line(margin, yPos, pageWidth - margin, yPos);
  yPos += 4;

  pdf.setFontSize(10);
  pdf.setFont(undefined, 'bold');
  pdf.text('Summary', margin, yPos);
  yPos += 5;

  // Calculate statistics
  let totalVisits = 0;
  let visitsByType: Record<string, number> = {};
  for (const dayVisits of Object.values(data.days)) {
    for (const visit of dayVisits) {
      totalVisits++;
      visitsByType[visit.status] = (visitsByType[visit.status] || 0) + 1;
    }
  }

  pdf.setFontSize(8);
  pdf.setFont(undefined, 'normal');
  const summaryItems = Object.entries(visitsByType).slice(0, 6);
  for (const [type, count] of summaryItems) {
    const emoji = ACTIVITY_TYPES[type as keyof typeof ACTIVITY_TYPES]?.emoji || '○';
    pdf.text(`${emoji} ${type}: ${count}`, margin, yPos);
    yPos += 4;
  }

  pdf.text(`Total Visits: ${totalVisits}`, margin, yPos);
  yPos += 4;
  pdf.text(`Working Hours: ${Math.ceil(totalVisits * 1.5)} hrs`, margin, yPos);

  // ============== LEGEND ==============
  yPos += 4;
  pdf.line(margin, yPos, pageWidth - margin, yPos);
  yPos += 4;

  pdf.setFontSize(10);
  pdf.setFont(undefined, 'bold');
  pdf.text('Legend', margin, yPos);
  yPos += 5;

  pdf.setFontSize(8);
  pdf.setFont(undefined, 'normal');
  const legendItems = Object.entries(ACTIVITY_TYPES).slice(0, 7);
  for (const [type, config] of legendItems) {
    pdf.text(`${config.emoji} ${type}`, margin, yPos);
    yPos += 4;
  }

  // Add footer
  pdf.setFontSize(7);
  pdf.setTextColor(128, 128, 128);
  pdf.text(`Generated on ${new Date().toLocaleDateString()} • Activity Calendar Export`, margin, pageHeight - 5);

  return pdf;
}

// For multi-page export (one person per page)
export async function generateActivityCalendarPDFPerPerson(
  allData: Record<string, CalendarData>,
  monthStr: string,
  sales: { id: string; name: string }[]
) {
  const pdf = new jsPDF('p', 'mm', 'a4');
  let isFirstPage = true;

  for (const sale of sales) {
    const data = allData[sale.id];
    if (!data) continue;

    if (!isFirstPage) {
      pdf.addPage();
    }
    isFirstPage = false;

    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 10;
    const contentWidth = pageWidth - 2 * margin;
    let yPos = margin;

    // Header
    pdf.setFontSize(14);
    pdf.text(`Activity Calendar - ${sale.name}`, margin, yPos);
    pdf.setFontSize(10);
    pdf.text(monthStr, pageWidth - margin - 30, yPos);
    yPos += 8;

    pdf.setDrawColor(0);
    pdf.line(margin, yPos, pageWidth - margin, yPos);
    yPos += 4;

    // Simplified calendar for per-person view
    const [y, m] = monthStr.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const firstDayOfMonth = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();

    const cellWidth = contentWidth / 7;
    const cellHeight = 18;

    // Days of week
    const daysOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    pdf.setFontSize(9);
    pdf.setFont(undefined, 'bold');
    for (let i = 0; i < 7; i++) {
      pdf.setFillColor(200, 200, 200);
      pdf.rect(margin + i * cellWidth, yPos, cellWidth, 4, 'F');
      pdf.text(daysOfWeek[i], margin + i * cellWidth + 2, yPos + 3);
    }
    yPos += 4;

    // Calendar grid
    pdf.setFont(undefined, 'normal');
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
          const dateStr = `${monthStr}-${String(currentDay).padStart(2, '0')}`;
          const visits = data.days[dateStr] || [];

          if (visits.length > 0) {
            pdf.setFillColor(230, 245, 255);
          }
          pdf.rect(cellX, cellY, cellWidth, cellHeight, 'F');

          pdf.setFontSize(11);
          pdf.setFont(undefined, 'bold');
          pdf.text(String(currentDay), cellX + 2, cellY + 4);

          pdf.setFontSize(7);
          pdf.setFont(undefined, 'normal');
          for (let i = 0; i < Math.min(2, visits.length); i++) {
            const shortName = visits[i].agencyName.substring(0, 10);
            pdf.text(shortName, cellX + 2, cellY + 7 + i * 3);
          }

          if (visits.length > 2) {
            pdf.text(`+${visits.length - 2} more`, cellX + 2, cellY + 13);
          }

          currentDay++;
        }
      }
    }

    yPos += 6 * cellHeight + 4;

    // Summary for this person
    pdf.setFontSize(9);
    pdf.setFont(undefined, 'bold');
    pdf.text('Summary', margin, yPos);
    yPos += 4;

    let totalVisits = 0;
    let visitsByType: Record<string, number> = {};
    for (const dayVisits of Object.values(data.days)) {
      for (const visit of dayVisits) {
        totalVisits++;
        visitsByType[visit.status] = (visitsByType[visit.status] || 0) + 1;
      }
    }

    pdf.setFontSize(8);
    pdf.setFont(undefined, 'normal');
    for (const [type, count] of Object.entries(visitsByType).slice(0, 5)) {
      pdf.text(`${type}: ${count}`, margin, yPos);
      yPos += 3;
    }
    pdf.text(`Total: ${totalVisits}`, margin, yPos);
  }

  return pdf;
}
