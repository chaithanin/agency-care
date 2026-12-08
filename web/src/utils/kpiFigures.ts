/**
 * The counted work on the KPI page, in the order it is shown: the table, the phone cards, the seller's own
 * page, the CSV file and the printed report all use this list (2026-12-08).
 *
 * `type` is what `/kpi/employee/:id/activities` is asked for when the number is pressed, so a number always
 * opens the records it counted.
 */
export interface KpiFigures {
  callCount: number; textCount: number; callOrTextCount: number; visitUsCount: number; orientationCount: number;
  customerCount: number; oldCustomerCount: number; holdingCount: number; followupActual: number; reportsMissing: number;
}

export const KPI_FIGURES: { key: keyof KpiFigures; type: string; label: string; hint: string; alert?: boolean }[] = [
  { key: 'callCount', type: 'call', label: 'Call Agency', hint: 'Calls to an agency: reported by the seller, or connected in the phone log' },
  { key: 'textCount', type: 'text', label: 'Text Agency', hint: 'Messages to an agency that the seller reported' },
  { key: 'callOrTextCount', type: 'call_or_text', label: 'Call or Text', hint: 'Call / Text activities where nobody chose call or text' },
  { key: 'visitUsCount', type: 'visit_us', label: 'Agency Visits Us', hint: 'Office visits by an agency' },
  { key: 'orientationCount', type: 'orientation', label: 'Orientation', hint: 'Project orientations, at our office or at the agency' },
  { key: 'customerCount', type: 'customer', label: 'Have Customer', hint: 'A customer came: brought by an agency, or directly to the office' },
  { key: 'oldCustomerCount', type: 'old_customer', label: 'Old Customer', hint: 'A customer we already had came back' },
  { key: 'holdingCount', type: 'followup_hold', label: 'Holding', hint: 'Rooms put on hold or reserved, on the deal board or in Booking' },
  { key: 'followupActual', type: 'followup', label: 'Tasks Done', hint: 'Follow-up and other tasks the seller finished' },
  { key: 'reportsMissing', type: 'report_missing', label: 'Report Missing', hint: 'Work that was done and has no report from the seller', alert: true },
];
