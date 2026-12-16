import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Chip, Link, Stack, Typography } from '@mui/material';
import WrittenReport from './WrittenReport';
import { formatDate } from '../utils/format';
import { KEPT_BACK, NOT_RECORDED, appointmentLine, assignedText, calendarDay, contactLines, talksText, type LeadBrief } from '../utils/leadBrief';
import { statusLabel } from '../utils/status';
import { businessToday } from '../utils/today';

/**
 * What is known about a lead (2026-12-08): nationality, contacted or not and when, what was discussed,
 * the next planned step on the calendar, the deal in the pipeline, who assigned it and why they came.
 * Each part on its own for a column of a table, and `LeadBriefView` for all of it under labels.
 */
const Quiet = ({ children }: { children: ReactNode }) => <Typography variant="body2" color="text.secondary">{children}</Typography>;
const stay = { onClick: (e: { stopPropagation: () => void }) => e.stopPropagation() }; // the row opens the customer

export function LeadContacted({ brief: b }: { brief: LeadBrief }) {
  if (b.restricted) return <Quiet>{KEPT_BACK}</Quiet>;
  if (!b.contact?.contacted) return <Chip size="small" color="warning" label="Not contacted yet" sx={{ fontWeight: 700 }} />;
  return (
    <Stack gap={0.25} alignItems="flex-start">
      <Chip size="small" color="success" variant="outlined" label="Contacted" sx={{ fontWeight: 700 }} />
      {contactLines(b.contact).map((l) => <Typography key={l} variant="body2">{l}</Typography>)}
    </Stack>
  );
}

export function LeadDiscussed({ brief: b, query, lines }: { brief: LeadBrief; query?: string; lines?: number }) {
  return b.restricted ? <Quiet>{KEPT_BACK}</Quiet> : <WrittenReport text={talksText(b)} query={query} lines={lines} empty={NOT_RECORDED} />;
}

export function LeadNext({ brief: b }: { brief: LeadBrief }) {
  if (b.restricted) return <Quiet>{KEPT_BACK}</Quiet>;
  return <NextStep next={b.next} />;
}

/** The next planned step on the calendar, for a list that has the step and not the whole brief. */
export function NextStep({ next: n }: { next: LeadBrief['next'] }) {
  if (!n) return <Quiet>Nothing planned</Quiet>;
  return (
    <Box>
      <Link component={RouterLink} to={calendarDay(n.date)} {...stay} title="Open this day on the calendar">{formatDate(n.date)}{n.time ? `, ${n.time}` : ''}</Link>
      {n.overdue && <Chip size="small" color="error" label="Overdue" sx={{ ml: 0.75, fontWeight: 700 }} />}
      <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{n.what}{n.who ? ` · ${n.who}` : ''}</Typography>
      {n.others > 0 && <Quiet>+ {n.others} more planned</Quiet>}
    </Box>
  );
}

/** The appointments of yesterday and today (owner, 2026-12-15), each opening its day on the calendar. */
export function LeadAppointments({ brief: b }: { brief: LeadBrief }) {
  if (b.restricted) return <Quiet>{KEPT_BACK}</Quiet>;
  const list = b.appointments ?? [];
  if (!list.length) return <Quiet>None yesterday or today</Quiet>;
  const today = businessToday();
  return (
    <Stack gap={0.25}>
      {list.map((a) => (
        <Link key={a.id} component={RouterLink} to={calendarDay(a.date)} {...stay} title="Open this day on the calendar"
          variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {appointmentLine(a, today, statusLabel)}
        </Link>
      ))}
    </Stack>
  );
}

export function LeadPipeline({ brief: b }: { brief: LeadBrief }) {
  if (b.restricted) return <Quiet>{KEPT_BACK}</Quiet>;
  if (!b.deal) return <Quiet>No deal yet</Quiet>;
  return (
    <Box>
      <Link component={RouterLink} to={`/deals?open=${b.deal.id}`} {...stay} title="Open the deal">{b.deal.stage}</Link>
      <Quiet>{b.deal.bookingNo}{b.deal.others > 0 ? ` · + ${b.deal.others} more` : ''}</Quiet>
    </Box>
  );
}

export default function LeadBriefView({ brief: b }: { brief: LeadBrief }) {
  const part = (label: string, value: ReactNode, wide = false) => (
    <Box key={label} sx={wide ? { gridColumn: '1 / -1' } : undefined}>
      <Typography variant="body2" color="text.secondary" fontWeight={700}>{label}</Typography>
      {typeof value === 'string' ? <Typography variant="body1">{value}</Typography> : value}
    </Box>
  );
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1.75 }}>
      {part('Nationality', b.nationality ?? NOT_RECORDED)}
      {part('Purpose', b.purpose ?? NOT_RECORDED)}
      {part('Contacted', <LeadContacted brief={b} />)}
      {part('Assigned', assignedText(b.assigned) + (b.assigned.rule ? ` (${b.assigned.rule})` : '') + (b.assigned.at ? ` · ${formatDate(b.assigned.at)}` : ''))}
      {part('Next plan', <LeadNext brief={b} />)}
      {part('Pipeline', <LeadPipeline brief={b} />)}
      {!!b.appointments?.length && part("Yesterday's and today's appointments", <LeadAppointments brief={b} />, true)}
      {part('What was discussed', <LeadDiscussed brief={b} lines={12} />, true)}
    </Box>
  );
}
