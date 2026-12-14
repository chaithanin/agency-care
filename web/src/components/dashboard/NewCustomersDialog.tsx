import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Dialog, DialogContent, DialogTitle, IconButton, Link, Stack, Table, TableBody, TableCell, TableHead,
  TableRow, Tooltip, Typography,
} from '@mui/material';
import Close from '@mui/icons-material/Close';
import { api, errMsg } from '../../api/client';
import { usePagination } from '../../hooks/usePagination';
import { formatDate } from '../../utils/format';
import { NOT_RECORDED, assignedText, leadBriefText, type LeadBrief } from '../../utils/leadBrief';
import { phoneCards } from '../../utils/phoneCards';
import { statusLabel } from '../../utils/status';
import { stickyTools } from '../../utils/stickyTools';
import LeadBriefView, { LeadContacted, LeadDiscussed, LeadNext, LeadPipeline } from '../LeadBriefView';
import LeadSourceIcon from '../LeadSourceIcon';
import { leadSourceOf, leadSourceText, type LeadSource } from '../../utils/leadSource';
import { AuthPhoto } from '../LeadPhotosTab';
import SearchField, { NoMatchRow, useTextFilter } from '../SearchField';
import TablePager from '../TablePager';
import ListDialog from './ListDialog';

/**
 * `agency` and `photoIds` (2026-12-03) are optional on purpose: the page and the API deploy as one
 * image but a browser can hold the old page for a while, and an older answer must still render.
 * `brief` is null when the server could not read the details: the list says so, and never "not contacted".
 * `leadType`, `onlineChannel`, `dataSource` and `leadSource` (2026-12-12) say where the customer came
 * from; an older answer without them is read from `type` instead (utils/leadSource.ts).
 */
interface NewLeadRow {
  id: string; name: string; type: string; phone: string; email: string; sales: string; status: string; interestedProject: string;
  registered: string; agency?: string; agencyId?: string | null; photoIds?: string[]; brief?: LeadBrief | null;
  leadType?: string | null; onlineChannel?: string | null; dataSource?: string | null; leadSource?: string | null;
}

const fields = (r: NewLeadRow) => [
  r.name, r.type, leadSourceText(leadSourceOf(r)), r.phone, r.email, r.sales, r.agency, r.status && statusLabel(r.status), r.interestedProject, formatDate(r.registered),
  ...leadBriefText(r.brief),
];
/**
 * Where the customer came from (owner, 2026-12-12: "add icon ... this leads coming from, from facebook
 * leads, whatsapp or instagram ads, or anything else"): the source's icon - the same one the Manager
 * Report draws - its name, then the kind and the system in between ("Online · via Zoho"), then the
 * source's own words when they say more, such as which Facebook form.
 */
function SourceCell({ s }: { s: LeadSource }) {
  const sub = [s.kind !== s.label ? s.kind : null, s.via].filter(Boolean).join(' · ');
  return (
    <Stack direction="row" gap={0.75} alignItems="flex-start">
      <Box component="span" sx={{ pt: '2px', display: 'inline-flex', flexShrink: 0 }}><LeadSourceIcon source={s.key} title="Came from" /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" fontWeight={600}>{s.label}</Typography>
        {sub && <Typography variant="caption" color="text.secondary" display="block">{sub}</Typography>}
        {s.detail && (
          <Tooltip title={s.detail}>
            <Typography variant="caption" color="text.secondary"
              sx={{ overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere' }}>
              {s.detail}
            </Typography>
          </Tooltip>
        )}
      </Box>
    </Stack>
  );
}

const notContacted = (r: NewLeadRow) => !!r.brief && !r.brief.restricted && !r.brief.contact?.contacted;

/**
 * One Photo Evidence thumbnail in the New Leads list.
 *
 * The picture is fetched only once its cell is on screen. A photo can be 2 MB and a month-long
 * range lists hundreds of leads, so loading every one when the list opens would download far more
 * than anyone looks at. The image comes through `AuthPhoto`, i.e. the access-checked photo route —
 * someone who may not see that customer gets "unavailable" here, exactly as on the customer page.
 */
function LeadThumb({ recordId, more, onOpen }: { recordId: string; more: number; onOpen: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return undefined;
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return undefined; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); }
    }, { rootMargin: '120px' });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  const open = (e: { stopPropagation: () => void }) => { e.stopPropagation(); onOpen(); };
  return (
    <Stack direction="row" alignItems="center" gap={0.75}>
      <Box ref={ref} role="button" tabIndex={0} aria-label="Open photo"
        onClick={open} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } }}
        sx={{ width: 56, height: 56, borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider', flexShrink: 0, cursor: 'pointer', bgcolor: 'action.hover' }}>
        {seen && <AuthPhoto recordId={recordId} style={{ cursor: 'pointer' }} />}
      </Box>
      {more > 0 && <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>+{more}</Typography>}
    </Stack>
  );
}
/** On a phone every part is a line of its own, and says what it is: the table's header is gone there. */
const cards = phoneCards(1, 6);
const CARDS = { ...cards, '& tbody td': { ...cards['& tbody td'], flexBasis: '100%' } };
const PhoneLabel = ({ children }: { children: string }) => (
  <Typography variant="body2" color="text.secondary" fontWeight={700} sx={{ display: { sm: 'none' } }}>{children}</Typography>
);

function AgencyName({ r }: { r: NewLeadRow }) {
  if (!r.agency) return <>—</>;
  return r.agencyId ? <Link component={RouterLink} to={`/agencies/${r.agencyId}`} underline="hover" onClick={(e) => e.stopPropagation()}>{r.agency}</Link> : <>{r.agency}</>;
}

/**
 * New Customers Registered: the list behind the figure (2026-12-08: "show more information of each
 * lead: nationality, if we contacted him, the report of what was discussed, the plan with its date on
 * the calendar, the pipeline, auto or manual assigned, the purpose"). The words come from
 * utils/leadBrief.ts; a customer opens with all of it under labels.
 */
export default function NewCustomersDialog({ open, query: scope, range, onClose }: {
  open: boolean;
  /** The Dashboard's dates, team and seller, as a query string. */
  query: string;
  range: string;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<NewLeadRow[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [info, setInfo] = useState<NewLeadRow | null>(null);
  const [onlyOpen, setOnlyOpen] = useState(false);
  /** The Photo Evidence viewer for one lead: its photo record ids and which one is showing. */
  const [photos, setPhotos] = useState<{ name: string; ids: string[]; i: number } | null>(null);
  const { query, setQuery, filter } = useTextFilter<NewLeadRow>(fields);

  useEffect(() => {
    if (!open) return undefined;
    let current = true; // a slow answer must not land under other dates
    setRows(null); setError('');
    api.get<NewLeadRow[]>(`/dashboard/new-leads?${scope}`)
      .then((r) => { if (current) setRows(r.data ?? []); })
      .catch((e) => { if (current) setError(errMsg(e)); }); // not an empty list: "no new customers" would be a wrong answer
    return () => { current = false; };
  }, [open, scope, attempt]);
  useEffect(() => { if (open) { setQuery(''); setOnlyOpen(false); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = rows ?? [];
  const shown = filter(all).filter((r) => !onlyOpen || notContacted(r));
  const pg = usePagination(shown, 'dashboard.newCustomers');
  const waiting = all.filter(notContacted).length;
  const unread = all.some((r) => r.brief === null);
  const retry = () => setAttempt((a) => a + 1);

  return (
    <>
      <ListDialog open={open} onClose={onClose} maxWidth="xl" title="New Customers Registered" count={rows?.length} what="the new customers"
        note={`${range} · Click a customer to see everything, a date to open the calendar, or a stage to open the deal`}
        loading={!rows && !error} error={error} onRetry={retry}>
        {rows && (
          <>
            <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center" sx={stickyTools}>
              <SearchField value={query} onChange={setQuery} width="min(380px, 100%)" placeholder="Search name, nationality, seller, agency or report" />
              <Chip label={`Not contacted yet (${waiting})`} color={waiting ? 'warning' : 'default'} variant={onlyOpen ? 'filled' : 'outlined'}
                aria-pressed={onlyOpen} onClick={() => setOnlyOpen((v) => !v)} sx={{ fontWeight: 700 }} />
              {shown.length !== all.length && <Typography variant="body2" color="text.secondary" role="status">{shown.length} of {all.length}</Typography>}
            </Stack>
            {unread && (
              <Alert severity="warning" sx={{ mb: 1.5 }} action={<Button color="inherit" size="small" onClick={retry}>Try again</Button>}>
                The contacts, plans and deals of these customers could not be read. The list itself is complete.
              </Alert>
            )}
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" sx={(t) => ({ minWidth: 1280, '& td': { verticalAlign: 'top' }, [t.breakpoints.down('sm')]: CARDS })}>
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                  <TableCell sx={{ minWidth: 180 }}>Customer</TableCell><TableCell sx={{ minWidth: 160 }}>Type</TableCell><TableCell>Agency</TableCell><TableCell>Sales</TableCell>
                  <TableCell>Contacted</TableCell><TableCell sx={{ width: '26%' }}>What was discussed</TableCell><TableCell sx={{ minWidth: 150 }}>Next plan</TableCell>
                  <TableCell>Pipeline</TableCell><TableCell>Photo</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {pg.pageRows.map((r) => (
                    <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setInfo(r)}>
                      <TableCell>
                        <Typography variant="body1" fontWeight={700}>{r.name}</Typography>
                        {r.phone && <Typography variant="body2" color="text.secondary">{r.phone}</Typography>}
                        {r.brief && (
                          <>
                            <Typography variant="body2">Nationality: {r.brief.nationality ?? NOT_RECORDED}</Typography>
                            <Typography variant="body2">Purpose: {r.brief.purpose ?? NOT_RECORDED}</Typography>
                          </>
                        )}
                      </TableCell>
                      <TableCell><SourceCell s={leadSourceOf(r)} /><Typography variant="body2" color="text.secondary" mt={0.5}>{formatDate(r.registered)}</Typography></TableCell>
                      <TableCell><PhoneLabel>Agency</PhoneLabel><AgencyName r={r} /></TableCell>
                      <TableCell>
                        <PhoneLabel>Sales</PhoneLabel>{r.sales}
                        {r.brief && <Typography variant="body2" color="text.secondary">{assignedText(r.brief.assigned)}</Typography>}
                      </TableCell>
                      <TableCell>{r.brief ? <LeadContacted brief={r.brief} /> : '—'}</TableCell>
                      <TableCell><PhoneLabel>What was discussed</PhoneLabel>{r.brief ? <LeadDiscussed brief={r.brief} query={query} lines={4} /> : '—'}</TableCell>
                      <TableCell><PhoneLabel>Next plan</PhoneLabel>{r.brief ? <LeadNext brief={r.brief} /> : '—'}</TableCell>
                      <TableCell><PhoneLabel>Pipeline</PhoneLabel>{r.brief ? <LeadPipeline brief={r.brief} /> : '—'}</TableCell>
                      <TableCell>
                        {r.photoIds?.length
                          ? <LeadThumb recordId={r.photoIds[0]} more={r.photoIds.length - 1} onOpen={() => setPhotos({ name: r.name, ids: r.photoIds ?? [], i: 0 })} />
                          : <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>—</Box>}
                      </TableCell>
                    </TableRow>
                  ))}
                  {!all.length && <TableRow><TableCell colSpan={9} align="center" sx={{ color: 'text.secondary', py: 3 }}>No new customers in this range</TableCell></TableRow>}
                  {!!all.length && !shown.length && (query.trim()
                    ? <NoMatchRow query={query} cols={9} what="customer" onClear={() => { setQuery(''); setOnlyOpen(false); }} />
                    : <TableRow><TableCell colSpan={9} align="center" sx={{ color: 'text.secondary', py: 3 }}>Every customer here was contacted</TableCell></TableRow>)}
                </TableBody>
              </Table>
            </Box>
            <TablePager {...pg.pager} />
          </>
        )}
      </ListDialog>

      {/* ── One customer ── */}
      <ListDialog open={!!info} onClose={() => setInfo(null)} maxWidth="md" title={info?.name ?? ''} note={info ? `${info.type} · registered ${formatDate(info.registered)}` : ''} what="this customer">
        {info && (
          <Stack spacing={2}>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1.75 }}>
              {([
                ['Came from', (
                  <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
                    <LeadSourceIcon source={leadSourceOf(info).key} title="Came from" />{leadSourceText(leadSourceOf(info))}
                  </Box>
                )],
                ['Contact', [info.phone, info.email].filter(Boolean).join(' · ')],
                ['Assigned Sales', info.sales],
                ['Agency', info.agency ? <AgencyName r={info} /> : ''],
                ['Status', info.status && statusLabel(info.status)],
                ['Interested Project', info.interestedProject],
              ] as [string, ReactNode][]).filter(([, v]) => v).map(([lab, v]) => (
                <Box key={lab}><Typography variant="body2" color="text.secondary" fontWeight={700}>{lab}</Typography><Typography variant="body1" sx={{ overflowWrap: 'anywhere' }}>{v}</Typography></Box>
              ))}
            </Box>
            {info.brief
              ? <LeadBriefView brief={info.brief} />
              : <Typography variant="body2" color="text.secondary">The contacts, plans and deals of this customer could not be read. Open the customer page to see them.</Typography>}
            {!!info.photoIds?.length && (
              <Box>
                <Typography variant="body2" color="text.secondary" fontWeight={700} mb={0.5}>Photo Evidence ({info.photoIds.length})</Typography>
                <Stack direction="row" gap={0.75} flexWrap="wrap">
                  {info.photoIds.map((pid, i) => (
                    <LeadThumb key={pid} recordId={pid} more={0} onOpen={() => setPhotos({ name: info.name, ids: info.photoIds ?? [], i })} />
                  ))}
                </Stack>
              </Box>
            )}
            <Button component={RouterLink} to={`/customers/${info.id}`} variant="contained" sx={{ alignSelf: 'flex-start' }}>Open the customer page</Button>
          </Stack>
        )}
      </ListDialog>

      {/* Photo Evidence viewer for one lead (2026-12-03): opened from a thumbnail in the list or in Lead Details. */}
      <Dialog open={!!photos} onClose={() => setPhotos(null)} maxWidth="lg">
        <DialogTitle>
          <Stack direction="row" justifyContent="space-between" alignItems="center" gap={2}>
            <Typography fontWeight={700}>
              {photos?.name}
              {photos && photos.ids.length > 1 && (
                <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>{photos.i + 1} / {photos.ids.length}</Typography>
              )}
            </Typography>
            <Tooltip title="Close"><IconButton onClick={() => setPhotos(null)} aria-label="Close"><Close /></IconButton></Tooltip>
          </Stack>
        </DialogTitle>
        <DialogContent dividers sx={{ textAlign: 'center' }}>
          <Box sx={{ minWidth: 280, minHeight: 200, display: 'grid', placeItems: 'center' }}>
            {photos && (
              <AuthPhoto key={photos.ids[photos.i]} recordId={photos.ids[photos.i]}
                style={{ objectFit: 'contain', maxWidth: '85vw', maxHeight: '70vh', width: 'auto', height: 'auto', cursor: 'default' }} />
            )}
          </Box>
          {photos && photos.ids.length > 1 && (
            <Stack direction="row" justifyContent="center" gap={1} mt={1.5}>
              <Button size="small" variant="outlined" disabled={photos.i === 0} onClick={() => setPhotos((p) => (p ? { ...p, i: p.i - 1 } : p))}>Previous</Button>
              <Button size="small" variant="outlined" disabled={photos.i === photos.ids.length - 1} onClick={() => setPhotos((p) => (p ? { ...p, i: p.i + 1 } : p))}>Next</Button>
            </Stack>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
