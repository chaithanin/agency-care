import { useState } from 'react';
import { Alert, Chip, Typography } from '@mui/material';
import { formatDateTime } from '../../utils/format';
import { NOT_RECORDED, assignedText, leadBriefText, type LeadBrief } from '../../utils/leadBrief';
import { LeadContacted, LeadDiscussed, LeadNext, LeadPipeline } from '../LeadBriefView';
import { Paged, RowsTable, num, usePaged } from '../reportBlocks';
import StaffName, { StaffNames, type StaffRef } from '../StaffName';

/** `brief` is null when the server could not read the details: the list says so, and never "not contacted". */
export type LeadRow = {
  id: string; name: string; phone?: string | null; channel: string | null; at: string; owners: string[]; brief?: LeadBrief | null;
  /** The owners with their ids, for their faces. */
  faces?: StaffRef[];
};

const notContacted = (l: LeadRow) => !!l.brief && !l.brief.restricted && !l.brief.contact?.contacted;
const fields = (l: LeadRow) => [l.name, l.phone, l.channel, ...l.owners, formatDateTime(l.at), ...leadBriefText(l.brief)];
const small = { variant: 'body2', color: 'text.secondary' } as const;

/**
 * The online leads of the Manager Report: all of them, one channel's, or one seller's, each with what
 * the Dashboard's New Customers list shows (2026-12-08: "nationality, if we contacted him, time, report
 * of what was discussed, the plan with the date, calendar and pipeline, auto or manual assigned, purpose").
 */
export default function OnlineLeads({ channel, total, first, from, to, personId, onRow }: {
  channel: string | null; total: number; first: LeadRow[] | null; from: string; to: string; personId: string; onRow: (l: LeadRow) => void;
}) {
  const page = usePaged<LeadRow>('/manager-report/online-leads', { from, to, ...(channel ? { channel } : {}), ...(personId ? { employeeId: personId } : {}) }, channel ? null : first, total);
  const [onlyOpen, setOnlyOpen] = useState(false);
  return (
    <Paged page={page} what="the online leads">
      {(rows) => {
        const waiting = rows.filter(notContacted).length;
        const part = rows.length < page.count;
        return (
          <>
            {rows.some((l) => l.brief === null) && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>The contacts, plans and deals of these leads could not be read. The list itself is complete. Refresh the report to try again.</Alert>
            )}
            {(waiting > 0 || onlyOpen) && (
              <Chip label={`Not contacted yet (${num(waiting)}${part ? ' of the leads loaded' : ''})`} color="warning" variant={onlyOpen ? 'filled' : 'outlined'}
                aria-pressed={onlyOpen} onClick={() => setOnlyOpen((v) => !v)} sx={{ fontWeight: 700, mb: 1 }} />
            )}
            <RowsTable rows={onlyOpen ? rows.filter(notContacted) : rows} onRow={onRow} cards={[1, 4]}
              empty={onlyOpen ? 'Every lead here was contacted.' : 'No online lead registered in this period.'}
              search={{ placeholder: part ? 'Search the leads loaded' : 'Search customer, nationality, seller or report', fields }}
              cols={[
                { label: 'Customer', w: '20%', render: (l) => (
                  <>
                    <Typography fontWeight={700}>{l.name}</Typography>
                    <Typography {...small}>{[l.channel || 'Channel not recorded', formatDateTime(l.at)].join(' · ')}</Typography>
                    {l.phone && <Typography {...small}>{l.phone}</Typography>}
                    {l.brief && (
                      <>
                        <Typography variant="body2">Nationality: {l.brief.nationality ?? NOT_RECORDED}</Typography>
                        <Typography variant="body2">Purpose: {l.brief.purpose ?? NOT_RECORDED}</Typography>
                      </>
                    )}
                  </>
                ) },
                { label: 'Seller', render: (l) => (
                  <>
                    {l.faces?.length
                      ? <StaffNames people={l.faces} size={22} />
                      : l.owners.length ? l.owners.map((n) => <StaffName key={n} name={n} size={22} />) : 'No seller yet'}
                    {l.brief && l.owners.length > 0 && <Typography {...small}>{assignedText(l.brief.assigned)}</Typography>}
                  </>
                ) },
                { label: 'Contacted', render: (l) => (l.brief ? <LeadContacted brief={l.brief} /> : '—') },
                { label: 'What was discussed', w: '28%', render: (l, query) => (l.brief ? <LeadDiscussed brief={l.brief} query={query} lines={3} /> : '—') },
                { label: 'Next plan', render: (l) => (l.brief ? <LeadNext brief={l.brief} /> : '—') },
                { label: 'Pipeline', render: (l) => (l.brief ? <LeadPipeline brief={l.brief} /> : '—') },
              ]} />
          </>
        );
      }}
    </Paged>
  );
}
