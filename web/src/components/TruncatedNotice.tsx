import { Alert } from '@mui/material';

/**
 * Says that a list was cut short at its row cap.
 *
 * The lists people read are all capped — the deal board at 2,000 rows, Closed Deals and the leads
 * list at 3,000, the deal report at 5,000 — and none of them said so. The board and the report do
 * not only draw those rows, they sum them, so the headline "N deals · M units · ฿X" was computed
 * from whatever survived the cap and presented as the whole pipeline. A reader could not tell the
 * difference between a total and the total of the first 2,000.
 *
 * The caps are reasonable; the silence was not. One wording, used by all four screens, so the same
 * situation reads the same wherever it happens.
 */
export default function TruncatedNotice({ cap, what }: { cap: number; what: string }) {
  return (
    <Alert severity="warning" sx={{ mb: 2 }}>
      <b>Showing the first {cap.toLocaleString('en-US')} {what}.</b>{' '}
      There are more than this. The counts and totals cover only what is shown, so narrow the
      filters or the date range to see the rest.
    </Alert>
  );
}
