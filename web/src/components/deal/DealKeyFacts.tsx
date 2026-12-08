import { type ReactNode } from 'react';
import { Box, Chip, Grid, Link, Typography } from '@mui/material';
import { formatDateTime, formatMoney } from '../../utils/format';
import StaffName from '../StaffName';
import { lateText, type DealActivityData } from './dealActivity';

/** White on it reads, and so does it on white. */
const RED = '#B91C1C';

/**
 * What somebody opens a deal to know, before anything else on it (owner, 2026-12-08: "smarter, easy to
 * see clear data"): the customer, the stage, the seller with their face, the project and unit, the
 * value, the next follow-up - and, in red, whether it is late.
 */
export default function DealKeyFacts({ deal, activity, customerActions }: {
  deal: {
    bookingNo: string | null; dealName: string | null; stageLabel: string; customerName: string | null; customerPhone: string | null; value: number;
    saleId: string | null; saleName: string | null; closerId: string | null; closerName: string | null;
    agency: { name: string } | null; interestedProjects: string[]; unitCount: number; nextFollowUpAt: string | null; lostReason?: string | null;
  };
  activity?: DealActivityData;
  /** Open the customer, link another. */
  customerActions?: ReactNode;
}) {
  const { followUpDays = null, holdDays = null } = activity?.late ?? {};
  const places = [...(deal.interestedProjects ?? []).filter((p) => !(activity?.units ?? []).some((u) => u.startsWith(p))), ...(activity?.units ?? [])];
  return (
    <Box sx={{ mb: 2 }}>
      {(followUpDays !== null || holdDays !== null) && (
        <Box role="status" sx={{ mb: 1.5, px: 2, py: 1, borderRadius: 1.5, bgcolor: RED, color: '#fff' }}>
          {followUpDays !== null && <Typography sx={{ fontSize: 18, fontWeight: 800 }}>Follow-up: {lateText(followUpDays).toLowerCase()}</Typography>}
          {holdDays !== null && <Typography sx={{ fontSize: 18, fontWeight: 800 }}>Hold: ended {holdDays} day{holdDays === 1 ? '' : 's'} ago</Typography>}
        </Box>
      )}
      <Grid container spacing={2}>
        <Fact label="Customer" wide>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
            <Typography sx={{ fontSize: 22, fontWeight: 800, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{deal.customerName || deal.dealName || 'No customer yet'}</Typography>
            {customerActions}
          </Box>
          {deal.customerPhone && <Link href={`tel:${deal.customerPhone}`} sx={{ fontSize: 17 }}>{deal.customerPhone}</Link>}
        </Fact>
        <Fact label="Stage">
          <Chip label={deal.stageLabel} color="primary" sx={{ fontWeight: 800, fontSize: 16, height: 36, maxWidth: '100%' }} />
          {deal.lostReason && <Typography variant="body1" sx={{ mt: 0.5 }}>Reason: {deal.lostReason}</Typography>}
        </Fact>
        <Fact label="Next follow-up">
          <Value red={followUpDays !== null}>{deal.nextFollowUpAt ? formatDateTime(deal.nextFollowUpAt) : 'Not set'}</Value>
          {followUpDays !== null && <Typography sx={{ fontSize: 16, fontWeight: 800, color: 'error.main' }}>{lateText(followUpDays)}</Typography>}
        </Fact>
        {/* Booking.saleId / closerId are User ids (schema: "User (เซล)", "User — closer"). */}
        <Fact label="Seller" row>
          {deal.saleName ? <StaffName name={deal.saleName} userId={deal.saleId} size={48} variant="body1" bold /> : <Value>Nobody yet</Value>}
          {deal.closerName && <Box sx={{ mt: 1 }}><StaffName name={deal.closerName} userId={deal.closerId} size={32} variant="body1" sub="Closer" /></Box>}
        </Fact>
        <Fact label="Project and unit">
          <Value>{places.join(', ') || 'Not set'}</Value>
          {!activity?.units.length && deal.unitCount > 1 && <Typography variant="body2" color="text.secondary">{deal.unitCount} units</Typography>}
        </Fact>
        <Fact label="Value"><Value>{deal.value > 0 ? formatMoney(deal.value) : 'Not set'}</Value></Fact>
        {deal.agency && <Fact label="Agency"><Value>{deal.agency.name}</Value></Fact>}
        {deal.bookingNo && <Fact label="Deal number"><Value>{deal.bookingNo}</Value></Fact>}
      </Grid>
    </Box>
  );
}

/** `row`: a face and a whole name need the width of a phone. */
function Fact({ label, wide, row, children }: { label: string; wide?: boolean; row?: boolean; children: ReactNode }) {
  return (
    <Grid item xs={wide || row ? 12 : 6} sm={wide ? 8 : 4} sx={{ minWidth: 0 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.25 }}>{label}</Typography>
      {children}
    </Grid>
  );
}
const Value = ({ children, red }: { children: ReactNode; red?: boolean }) => (
  <Typography sx={{ fontSize: 18, fontWeight: 700, lineHeight: 1.3, overflowWrap: 'anywhere', color: red ? 'error.main' : 'text.primary' }}>{children}</Typography>
);
