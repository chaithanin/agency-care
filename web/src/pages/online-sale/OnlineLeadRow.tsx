import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Checkbox, Chip, Stack, TableCell, TableRow, Typography } from '@mui/material';
import StaffName from '../../components/StaffName';
import WrittenReport from '../../components/WrittenReport';
import { formatDate, formatDateTime } from '../../utils/format';
import { originLabel } from './onlineLeads';

interface Entry { at: string; how: string; by: string | null; text: string | null }
export interface LeadItem {
  id: string; name: string; phone: string | null; mobile: string | null; email: string | null; nationality: string | null;
  origin: string; source: string | null; campaign: string | null; leadForm: string | null; project: string | null; status: string;
  arrivedAt: string; addedAt: string | null; responseDueAt: string | null; firstContactedAt: string | null; nextFollowUpAt: string | null; late: boolean;
  owners: { id: string; name: string | null; left: boolean }[]; ownerName: string | null;
  /** What respond.io says, when the customer is joined to a contact there. `seller` is set only when it is somebody else than the owners. */
  respondIo: { stage: string | null; seller: { id: string; name: string } | null } | null;
  last: { contact: Omit<Entry, 'text'> | null; words: Entry | null; found: Entry | null } | null;
}

/** Cells of a row; the empty and loading rows span the same number. */
export const ROW_CELLS = 7;

/** On two lines when it must: a chip that cannot break made the table wider than a laptop's screen. */
const WRAPS = { height: 'auto', mt: 0.25, '& .MuiChip-label': { whiteSpace: 'normal', py: 0.25 } } as const;

/** The first-answer state of a record, as a chip. One without a target (history) has none. */
function AnswerChip({ it }: { it: LeadItem }) {
  if (it.firstContactedAt) return <Chip size="small" color="success" variant="outlined" sx={WRAPS} label={`Answered ${formatDateTime(it.firstContactedAt)}`} />;
  if (!it.responseDueAt) return null;
  return it.late
    ? <Chip size="small" color="error" sx={WRAPS} label={`Late, due ${formatDateTime(it.responseDueAt)}`} />
    : <Chip size="small" color="warning" variant="outlined" sx={WRAPS} label={`Answer by ${formatDateTime(it.responseDueAt)}`} />;
}

function Sellers({ it }: { it: LeadItem }) {
  const there = it.respondIo?.seller;
  const here = it.owners.length > 0 || !!it.ownerName?.trim();
  return (
    <Stack gap={0.5} alignItems="flex-start">
      {it.owners.map((o) => <StaffName key={o.id} employeeId={o.id} name={o.name ?? 'Unknown seller'} size={28} sub={o.left ? 'Has left' : undefined} />)}
      {/* an old record can hold only the name: the face is found when exactly one person has it */}
      {!it.owners.length && here && <StaffName name={it.ownerName!} size={28} sub="Name on the record only" />}
      {there && <StaffName employeeId={there.id} name={there.name} size={28} sub={here ? 'In respond.io' : 'In respond.io, not assigned here'} />}
      {!here && !there && <Chip size="small" variant="outlined" color="warning" label="No seller yet" />}
    </Stack>
  );
}

/** When and how the customer was last contacted, and the words of the last contact or report. */
function LastContact({ it, query }: { it: LeadItem; query: string }) {
  const l = it.last;
  // not read is not "never contacted"; the notice above the list says what is missing
  if (!l) return <Typography variant="body2" color="text.secondary">Could not be read</Typography>;
  const same = l.words && l.contact && l.words.at === l.contact.at;
  return (
    <>
      <Typography variant="body2" color={l.contact ? 'text.primary' : 'text.secondary'}>
        {l.contact ? <><b>{l.contact.how}</b> · {formatDateTime(l.contact.at)}{l.contact.by ? ` · ${l.contact.by}` : ''}</> : 'Not contacted yet'}
      </Typography>
      {l.words && !same && <Typography variant="body2" color="text.secondary">{l.words.how} · {formatDateTime(l.words.at)}{l.words.by ? ` · ${l.words.by}` : ''}</Typography>}
      {(l.words || l.contact) && <WrittenReport text={l.words?.text} query={query} fontSize={16} lines={3} />}
      {l.found && (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Found in: {l.found.how} · {formatDateTime(l.found.at)}{l.found.by ? ` · ${l.found.by}` : ''}</Typography>
          <WrittenReport text={l.found.text} query={query} fontSize={16} lines={3} />
        </>
      )}
      {it.nextFollowUpAt && (
        <Typography variant="body2" fontWeight={600} color={new Date(it.nextFollowUpAt).getTime() < Date.now() ? 'error.main' : 'text.primary'} sx={{ mt: 0.25 }}>
          Next follow-up {formatDateTime(it.nextFollowUpAt)}
        </Typography>
      )}
    </>
  );
}

export default function OnlineLeadRow({ it, query, picked, onPick, onContacted }: {
  it: LeadItem; query: string; picked: boolean; onPick: () => void; onContacted: () => void;
}) {
  const reach = [it.phone || it.mobile, it.email].filter(Boolean).join(' · ');
  const from = [...new Set([it.source, it.campaign, it.leadForm].filter(Boolean))].join(' · ');
  return (
    <TableRow hover selected={picked}>
      <TableCell padding="checkbox"><Checkbox size="small" checked={picked} onChange={onPick} inputProps={{ 'aria-label': `Select ${it.name}` }} /></TableCell>
      <TableCell sx={{ minWidth: 160, maxWidth: 240 }}>
        <Typography component={RouterLink} to={`/customers/${it.id}`} variant="body1" fontWeight={700}
          sx={{ color: 'inherit', textDecoration: 'none', overflowWrap: 'anywhere', '&:hover': { textDecoration: 'underline' } }}>{it.name}</Typography>
        <Typography variant="body2" color={reach ? 'text.primary' : 'text.secondary'} sx={{ overflowWrap: 'anywhere' }}>{reach || 'No phone or e-mail'}</Typography>
        {it.project && <Typography variant="body2" color="text.secondary">Interested in {it.project}</Typography>}
        {it.nationality && <Typography variant="body2" color="text.secondary">{it.nationality}</Typography>}
      </TableCell>
      <TableCell sx={{ maxWidth: 180 }}>
        <Chip size="small" label={originLabel(it.origin)} />
        {from && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere', mt: 0.25 }}>{from}</Typography>}
        {it.respondIo?.stage && <Typography variant="body2" sx={{ overflowWrap: 'anywhere', mt: 0.25 }}>respond.io stage: <b>{it.respondIo.stage}</b></Typography>}
      </TableCell>
      <TableCell>
        <Typography variant="body2" noWrap>
          {/* a phone shows cards without the table's head */}
          <Box component="span" sx={{ display: { sm: 'none' } }}>Arrived </Box>{formatDateTime(it.arrivedAt)}
        </Typography>
        {it.addedAt && <Typography variant="body2" color="text.secondary">Added here {formatDate(it.addedAt)}</Typography>}
        <AnswerChip it={it} />
      </TableCell>
      <TableCell sx={{ minWidth: 130 }}><Sellers it={it} /></TableCell>
      <TableCell sx={{ width: '32%', minWidth: 220 }}><LastContact it={it} query={query} /></TableCell>
      <TableCell align="right"><Button size="small" variant="outlined" onClick={onContacted} aria-label={`Record a contact with ${it.name}`}>Contacted</Button></TableCell>
    </TableRow>
  );
}
