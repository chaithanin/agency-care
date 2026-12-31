import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Checkbox, Chip, Stack, TableCell, TableRow, Typography } from '@mui/material';
import StaffName from '../../components/StaffName';
import WrittenReport from '../../components/WrittenReport';
import { formatDate, formatDateTime } from '../../utils/format';
import { NextStep } from '../../components/LeadBriefView';
import { assignedText, type LeadBrief } from '../../utils/leadBrief';
import { shown, withoutEmptyFields } from '../../utils/shownValue';
import { howLong, leadLines, originLabel } from './onlineLeads';

interface Entry { at: string; how: string; by: string | null; text: string | null }
export interface LeadItem {
  id: string; name: string; phone: string | null; mobile: string | null; email: string | null; nationality: string | null;
  origin: string; source: string | null; campaign: string | null; leadForm: string | null; project: string | null; status: string;
  arrivedAt: string; addedAt: string | null; responseDueAt: string | null; firstContactedAt: string | null; nextFollowUpAt: string | null; late: boolean;
  owners: { id: string; name: string | null; left: boolean }[]; ownerName: string | null;
  /** What respond.io says, when the customer is joined to a contact there. `seller` is set only when it is somebody else than the owners. */
  respondIo: { stage: string | null; seller: { id: string; name: string } | null } | null;
  last: { contact: Omit<Entry, 'text'> | null; words: Entry | null; found: Entry | null } | null;
  /** The next planned step on the calendar (lead-brief.ts). */
  next?: LeadBrief['next'];
  /** Contacts counted, the wait for a seller, the appointment (api lead-journey.ts). Null when it could not be read. */
  journey?: Journey | null;
}

export interface Journey {
  contacts: { total: number; chatDays: number };
  assignment: { state: 'waiting'; minutes: number } | { state: 'assigned'; how: LeadBrief['assigned']['how'] | null; by: string | null; at: string | null; minutes: number | null; rule?: string };
  appointment: { state: 'came' | 'booked' | 'no_show' | 'not_came' | 'none'; at: string | null; booked: number; came: number };
}

/** Cells of a row; the empty and loading rows span the same number. */
export const ROW_CELLS = 7;

/** On two lines when it must: a chip that cannot break made the table wider than a laptop's screen. */
const WRAPS = { height: 'auto', mt: 0.25, '& .MuiChip-label': { whiteSpace: 'normal', py: 0.25 } } as const;

type Lines = ReturnType<typeof leadLines>;

/** The customer's name, opening their page. */
function NameLink({ it }: { it: LeadItem }) {
  return (
    <Typography component={RouterLink} to={`/customers/${it.id}`} variant="body1" fontWeight={700}
      sx={{ color: 'inherit', textDecoration: 'none', overflowWrap: 'anywhere', '&:hover': { textDecoration: 'underline' } }}>{it.name}</Typography>
  );
}

/** How to reach the customer and what they asked about. A line whose value says nothing is left out. */
function CustomerFacts({ lines }: { lines: Lines }) {
  return (
    <Box>
      <Typography variant="body2" color={lines.reach ? 'text.primary' : 'text.secondary'} sx={{ overflowWrap: 'anywhere' }}>{lines.reach || 'No phone or e-mail'}</Typography>
      {lines.project && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>Interested in {lines.project}</Typography>}
      {lines.nationality && <Typography variant="body2" color="text.secondary">{lines.nationality}</Typography>}
    </Box>
  );
}

/** The source, campaign and form the lead came by, and its stage in respond.io. */
function FromLines({ lines }: { lines: Lines }) {
  return (
    <>
      {lines.from && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere', mt: 0.25 }}>{lines.from}</Typography>}
      {lines.stage && <Typography variant="body2" sx={{ overflowWrap: 'anywhere', mt: 0.25 }}>respond.io stage: <b>{lines.stage}</b></Typography>}
    </>
  );
}

/** The first-answer state of a record, as a chip. One without a target (history) has none. */
function AnswerChip({ it }: { it: LeadItem }) {
  if (it.firstContactedAt) return <Chip size="small" color="success" variant="outlined" sx={WRAPS} label={`Answered ${formatDateTime(it.firstContactedAt)}`} />;
  if (!it.responseDueAt) return null;
  return it.late
    ? <Chip size="small" color="error" sx={WRAPS} label={`Late, due ${formatDateTime(it.responseDueAt)}`} />
    : <Chip size="small" color="warning" variant="outlined" sx={WRAPS} label={`Answer by ${formatDateTime(it.responseDueAt)}`} />;
}

/** When the customer arrived, when the record was added if long after, and the first answer. */
function Arrival({ it }: { it: LeadItem }) {
  return (
    <>
      <Typography variant="body2" noWrap>{formatDateTime(it.arrivedAt)}</Typography>
      {it.addedAt && <Typography variant="body2" color="text.secondary">Added here {formatDate(it.addedAt)}</Typography>}
      <AnswerChip it={it} />
    </>
  );
}

function Sellers({ it }: { it: LeadItem }) {
  const there = it.respondIo?.seller;
  // a name of "null" is nobody's
  const typed = shown(it.ownerName);
  const here = it.owners.length > 0 || !!typed;
  return (
    <Stack gap={0.5} alignItems="flex-start">
      {it.owners.map((o) => <StaffName key={o.id} employeeId={o.id} name={o.name ?? 'Unknown seller'} size={28} sub={o.left ? 'Has left' : undefined} />)}
      {/* an old record can hold only the name: the face is found when exactly one person has it */}
      {!it.owners.length && typed && <StaffName name={typed} size={28} sub="Name on the record only" />}
      {there && <StaffName employeeId={there.id} name={there.name} size={28} sub={here ? 'In respond.io' : 'In respond.io, not assigned here'} />}
      {!here && !there && <Chip size="small" variant="outlined" color="warning" label="No seller yet" />}
      <Assignment it={it} />
    </Stack>
  );
}

/** How the seller was given and how long the customer waited for one. */
function Assignment({ it }: { it: LeadItem }) {
  const a = it.journey?.assignment;
  if (!a) return null;
  if (a.state === 'waiting') return <Typography variant="body2" color="warning.main" fontWeight={600}>Waiting {howLong(a.minutes)} for a seller</Typography>;
  const how = a.how ? assignedText({ how: a.how, by: a.by, at: a.at, rule: a.rule }) : null;
  return (
    <Typography variant="body2" color="text.secondary">
      {how && <>{how}<br /></>}
      {a.rule && <>Rule: {a.rule}<br /></>}
      {a.minutes != null ? <>Given <b>{howLong(a.minutes)}</b> after arriving</> : 'Time it was given: not recorded'}
    </Typography>
  );
}

const APPOINTMENT: Record<Journey['appointment']['state'], { label: (at: string | null) => string; color: 'success' | 'info' | 'error' | 'warning' | 'default' }> = {
  came: { label: (at) => `Came to us${at ? ` ${formatDate(at)}` : ''}`, color: 'success' },
  booked: { label: (at) => `Appointment ${at ? formatDate(at) : 'booked'}`, color: 'info' },
  no_show: { label: () => 'Did not come to the appointment', color: 'error' },
  not_came: { label: () => 'Appointment booked, did not come', color: 'warning' },
  none: { label: () => 'No appointment yet', color: 'default' },
};

/** How many times we contacted the customer and whether they came to an appointment. */
function JourneyChips({ it }: { it: LeadItem }) {
  const j = it.journey;
  if (!j) return null;
  const a = APPOINTMENT[j.appointment.state];
  const talks = j.contacts.total - j.contacts.chatDays;
  return (
    <Stack direction="row" gap={0.75} flexWrap="wrap" sx={{ mb: 0.5 }}>
      <Chip size="small" color={j.contacts.total ? 'primary' : 'warning'} variant={j.contacts.total ? 'filled' : 'outlined'} sx={{ fontWeight: 700, ...WRAPS, mt: 0 }}
        label={j.contacts.total ? `Contacted ${j.contacts.total} time${j.contacts.total === 1 ? '' : 's'}` : 'Never contacted'}
        title={j.contacts.total ? `${talks} call${talks === 1 ? '' : 's'}, visit${talks === 1 ? '' : 's'} or note${talks === 1 ? '' : 's'} that reached the customer, and ${j.contacts.chatDays} day${j.contacts.chatDays === 1 ? '' : 's'} of chat (a chat counts once a day)` : undefined} />
      <Chip size="small" color={a.color} variant="outlined" sx={{ fontWeight: 700, ...WRAPS, mt: 0 }} label={a.label(j.appointment.at)} />
    </Stack>
  );
}

/** The contacts counted, when and how the customer was last contacted, and the words of the last contact or report. */
function Contacts({ it, query }: { it: LeadItem; query: string }) {
  const l = it.last;
  const same = l?.words && l.contact && l.words.at === l.contact.at;
  return (
    <>
      <JourneyChips it={it} />
      {/* not read is not "never contacted"; the notice above the list says what is missing */}
      {!l ? <Typography variant="body2" color="text.secondary">Could not be read</Typography> : (
        <>
          <Typography variant="body2" color={l.contact ? 'text.primary' : 'text.secondary'}>
            {l.contact ? <><b>{l.contact.how}</b> · {formatDateTime(l.contact.at)}{l.contact.by ? ` · ${l.contact.by}` : ''}</> : 'Not contacted yet'}
          </Typography>
          {l.words && !same && <Typography variant="body2" color="text.secondary">{l.words.how} · {formatDateTime(l.words.at)}{l.words.by ? ` · ${l.words.by}` : ''}</Typography>}
          {/* "Buyer type: null." from respond.io's AI Agent says only that nothing was known */}
          {(l.words || l.contact) && <WrittenReport text={withoutEmptyFields(l.words?.text)} query={query} fontSize={16} lines={3} />}
          {l.found && (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Found in: {l.found.how} · {formatDateTime(l.found.at)}{l.found.by ? ` · ${l.found.by}` : ''}</Typography>
              <WrittenReport text={withoutEmptyFields(l.found.text)} query={query} fontSize={16} lines={3} />
            </>
          )}
        </>
      )}
    </>
  );
}

/**
 * The next step on the calendar: a task, an appointment, a visit's next plan, a deal's or the customer's
 * follow-up. Where the brief was not read, the follow-up date on the record.
 */
function NextPlan({ it, label }: { it: LeadItem; label: ReactNode }) {
  if (it.next !== undefined) return <Box>{label}<NextStep next={it.next} /></Box>;
  if (!it.nextFollowUpAt) return null;
  return (
    <Typography variant="body2" fontWeight={600} color={new Date(it.nextFollowUpAt).getTime() < Date.now() ? 'error.main' : 'text.primary'}>
      Next follow-up {formatDateTime(it.nextFollowUpAt)}
    </Typography>
  );
}

/** A part's name on the phone card, written as the table's headings are. */
function PartLabel({ children }: { children: ReactNode }) {
  return (
    <Typography variant="caption" component="div" color="text.secondary" fontWeight={700} sx={{ textTransform: 'uppercase', letterSpacing: '0.04em', lineHeight: 1.6 }}>
      {children}
    </Typography>
  );
}

/** The arrival and the seller side by side on a band of their own; one under the other on a narrower screen. */
const STATUS_BAND = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', columnGap: 1.5, rowGap: 1,
  p: 1.25, borderRadius: 2, bgcolor: 'action.hover',
} as const;

interface RowProps {
  it: LeadItem; query: string; picked: boolean; onPick: () => void; onContacted: () => void; onHistory: () => void;
}

/**
 * One lead on a phone, a card read from top to bottom (owner, 2026-12-29, with a phone screenshot of this
 * list: "Please fix this page also to be visual better understanding more smart view"). The table's
 * cells, laid out by number on a phone (utils/phoneCards.ts), scattered a lead over the screen: the tick
 * box and the source floated at the right, the buttons sat between the seller and the talk. The card
 * has the same parts as the row, in the order they are read:
 *
 *   who        the tick box, the name, where they came from (the chip, the source, the stage)
 *   reach      the phone or e-mail, the project, the nationality
 *   status     when they arrived and the first answer, beside the seller or the wait for one
 *   talk       the contacts counted, the appointment, the last contact and its words
 *   plan       the next step on the calendar
 *   actions    Contacted and History, side by side
 */
function PhoneLead({ it, query, picked, onPick, onContacted, onHistory }: RowProps) {
  const lines = leadLines(it);
  return (
    <Stack gap={1.25}>
      <Stack direction="row" alignItems="flex-start" gap={0.75}>
        <Checkbox size="small" checked={picked} onChange={onPick} inputProps={{ 'aria-label': `Select ${it.name}` }} sx={{ p: 0.25, ml: -0.25 }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <NameLink it={it} />
          <FromLines lines={lines} />
        </Box>
        <Chip size="small" label={originLabel(it.origin)} sx={{ ...WRAPS, mt: 0, maxWidth: '45%', flexShrink: 0 }} />
      </Stack>
      <CustomerFacts lines={lines} />
      <Box sx={STATUS_BAND}>
        <Box sx={{ minWidth: 0 }}><PartLabel>Arrived</PartLabel><Arrival it={it} /></Box>
        <Box sx={{ minWidth: 0 }}><PartLabel>Seller</PartLabel><Sellers it={it} /></Box>
      </Box>
      <Box sx={{ minWidth: 0 }}><Contacts it={it} query={query} /></Box>
      <NextPlan it={it} label={<PartLabel>Next plan</PartLabel>} />
      <Stack direction="row" gap={1}>
        <Button fullWidth variant="outlined" onClick={onContacted} aria-label={`Record a contact with ${it.name}`}>Contacted</Button>
        <Button fullWidth onClick={onHistory} aria-label={`History of ${it.name}`}>History</Button>
      </Stack>
    </Stack>
  );
}

/** A lead of the list: the table's seven cells, or on a phone (`phone`) one card over the whole row. */
export default function OnlineLeadRow(props: RowProps & { phone?: boolean }) {
  const { it, query, picked, onPick, onContacted, onHistory, phone = false } = props;
  if (phone) {
    return (
      <TableRow selected={picked}>
        <TableCell colSpan={ROW_CELLS}><PhoneLead {...props} /></TableCell>
      </TableRow>
    );
  }
  const lines = leadLines(it);
  return (
    <TableRow hover selected={picked}>
      <TableCell padding="checkbox"><Checkbox size="small" checked={picked} onChange={onPick} inputProps={{ 'aria-label': `Select ${it.name}` }} /></TableCell>
      <TableCell sx={{ minWidth: 160, maxWidth: 240 }}>
        <NameLink it={it} />
        <CustomerFacts lines={lines} />
      </TableCell>
      <TableCell sx={{ maxWidth: 180 }}>
        <Chip size="small" label={originLabel(it.origin)} />
        <FromLines lines={lines} />
      </TableCell>
      <TableCell><Arrival it={it} /></TableCell>
      <TableCell sx={{ minWidth: 130 }}><Sellers it={it} /></TableCell>
      <TableCell sx={{ width: '32%', minWidth: 220 }}>
        <Contacts it={it} query={query} />
        <Box sx={{ mt: 0.5 }}>
          <NextPlan it={it} label={<Typography variant="body2" color="text.secondary" fontWeight={700}>Next plan</Typography>} />
        </Box>
      </TableCell>
      <TableCell align="right">
        <Stack gap={0.75} alignItems="flex-end">
          <Button size="small" variant="outlined" onClick={onContacted} aria-label={`Record a contact with ${it.name}`}>Contacted</Button>
          <Button size="small" onClick={onHistory} aria-label={`History of ${it.name}`}>History</Button>
        </Stack>
      </TableCell>
    </TableRow>
  );
}
