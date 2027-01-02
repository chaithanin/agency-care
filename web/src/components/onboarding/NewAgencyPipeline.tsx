import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Autocomplete, Avatar, Box, Button, Card, CardContent, Chip, IconButton, LinearProgress, Paper, Stack,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import ViewKanbanIcon from '@mui/icons-material/ViewKanban';
import TableRowsIcon from '@mui/icons-material/TableRows';
import RefreshIcon from '@mui/icons-material/Refresh';
import RocketLaunchIcon from '@mui/icons-material/RocketLaunch';
import { api, errMsg } from '../../api/client';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import { toast } from '../toast';
import { initialsOf } from '../PersonChip';
import StaffName from '../StaffName';
import { DealAdded, DealLastActivity } from '../deal/DealCardFacts';
import { staffPhotoFor, useStaffPhotos } from '../../hooks/useStaffPhotos';
import { usePageState } from '../../hooks/usePageState';
import { formatDate, formatDateTime } from '../../utils/format';
import { statusColor, statusLabel } from '../../utils/status';
import { statusBarColor, type OnbListItem } from './types';

/**
 * Agencies → New Acquisition: the new-agency pipeline (owner, 2026-12-26).
 *
 * "all new agency whom we onboarding need to show here, new agencies that we added in the last 2
 * months need to show here at the first pipeline so our seller can use the pipeline and it will be
 * connected to the onboarding agency list … The pipeline design interface need to look same as
 * leads but as agency."
 *
 * The Leads board's look - coloured column heads, one card per record with the seller's face and
 * their last word on the right - over the Onboarding page's own records (`GET
 * /agency-onboarding/pipeline`, built from the Onboarding list). A card opens that agency's
 * onboarding, the same page the Onboarding menu opens, and Back comes here.
 *
 * Not draggable, unlike the Leads board: an onboarding's phase is not a field, it is the first phase
 * with a required item left. A card moves when its checklist is ticked (onboarding-pipeline.rules.ts).
 */

export type OnbCard = OnbListItem & { kind: 'onboarding'; province?: string | null; addedAt?: string | null };
export interface NewCard {
  kind: 'not_started';
  agencyId: string;
  agencyName: string;
  agencyCode: string;
  province: string | null;
  addedAt: string | null;
  approvalStatus: string;
  agencyStatus: string;
  employeeId: string | null;
  employeeName: string;
}
export type PipeCard = OnbCard | NewCard;
export interface PipeColumn { key: string; label: string; color: string; phase?: number; count: number; attention: number; added: number; cards: PipeCard[] }
export interface Pipeline {
  since: string;
  /** The Onboarding page's To day, Not started's last day (null: up to today). */
  until?: string | null;
  today: string; months: number; columns: PipeColumn[]; total: number; truncated: boolean;
  /** The Onboarding page picked a Status or Phase, which no not-started agency has. */
  notStartedHidden?: boolean;
  can: { start: boolean };
}
interface EmpOption { id: string; name: string }

/**
 * The board inside the Onboarding page's Pipeline view (owner, 2027-01-02: "Thisnis pipline of new
 * agench and onboarding agency" - this very board, Not started included). That page's own filter bar
 * (search, Status, Phase, Active from/to) drives it, so the board's Search, Seller and Added since are
 * not drawn there; its counts, its board/table switch and Refresh are.
 */
export interface PipelineEmbed {
  /** The Onboarding page's filters that are set (`filterParams`: q, status, phase, from, to). */
  params: Record<string, string>;
  /** Opens an onboarding on the Onboarding page. */
  onOpen: (agencyId: string) => void;
}

const NOT_STARTED = 'not_started';
const WAITS = new Set(['need_attention', 'waiting_agency']);

export default function NewAgencyPipeline({ embed }: { embed?: PipelineEmbed } = {}) {
  const navigate = useNavigate();
  const embedded = !!embed;
  // board or table - New Acquisition keeps it in the address as `view`; on the Onboarding page `view`
  // is that page's own Cards / Pipeline / Calendar switch, so there it is `layout`
  const [view, setView] = usePageState<'kanban' | 'list'>(embedded ? 'onboarding.pipe.layout' : 'acq.view', 'kanban', { url: embedded ? 'layout' : 'view' });
  const [q, setQ] = usePageState('acq.q', '');
  const [seller, setSeller] = usePageState<EmpOption | null>('acq.seller', null);
  /** '' = the owner's window, two months back - the server says which day that is. */
  const [since, setSince] = usePageState('acq.since', '');
  const [data, setData] = useState<Pipeline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sellers, setSellers] = useState<EmpOption[]>([]);
  const [starting, setStarting] = useState<string | null>(null);
  const asked = useRef(0);
  const pageQuery = embed ? JSON.stringify(embed.params) : '';
  const searching = embed ? (embed.params.q ?? '') : q;

  useEffect(() => {
    if (embedded) return; // no Seller box on the Onboarding page
    api.get<EmpOption[]>('/employees/options', { params: { position: 'sales,closer' } })
      .then((r) => setSellers(r.data ?? [])).catch(() => setSellers([]));
  }, [embedded]);

  const load = useCallback(() => {
    const n = ++asked.current;
    setLoading(true); setError(null);
    api.get<Pipeline>('/agency-onboarding/pipeline', {
      params: embedded
        ? { ...JSON.parse(pageQuery), mode: 'onboarding' }
        : { since: since || undefined, q: q.trim() || undefined, sellerId: seller?.id || undefined },
    })
      // an older, slower answer never replaces a newer one
      .then((r) => { if (n === asked.current) setData(r.data); })
      .catch((e) => { if (n === asked.current) setError(errMsg(e)); })
      .finally(() => { if (n === asked.current) setLoading(false); });
  }, [embedded, pageQuery, since, q, seller]);

  useEffect(() => {
    const t = setTimeout(load, searching ? 350 : 0);
    return () => clearTimeout(t);
  }, [load, searching]);

  // the onboarding opened from here goes Back to here, as it does to the Onboarding list
  const openOnboarding = (agencyId: string) => (embed
    ? embed.onOpen(agencyId)
    : navigate(`/onboarding?agency=${encodeURIComponent(agencyId)}`, { state: { fromList: true } }));
  const openAgency = (agencyId: string) => navigate(`/agencies/${encodeURIComponent(agencyId)}`);
  const open = (c: PipeCard) => (c.kind === 'onboarding' ? openOnboarding(c.agencyId) : openAgency(c.agencyId));

  const start = async (c: NewCard) => {
    setStarting(c.agencyId);
    try {
      await api.post(`/agency-onboarding/${encodeURIComponent(c.agencyId)}/start`, {});
      toast.success(`Onboarding started for ${c.agencyName}`);
      openOnboarding(c.agencyId);
    } catch (e) {
      toast.error(errMsg(e));
    } finally { setStarting(null); }
  };

  const columns = data?.columns ?? [];
  const attention = columns.reduce((n, c) => n + c.attention, 0);
  const firstDay = embedded ? (data?.since ?? '') : (since || data?.since || '');
  const filtered = embed ? Object.keys(embed.params).length > 0 : !!(q.trim() || seller || since);
  const hidden = !!data?.notStartedHidden;
  const addedDays = data?.until
    ? `from ${formatDate(firstDay)} to ${formatDate(data.until)}`
    : `since ${firstDay ? formatDate(firstDay) : 'two months ago'}`;

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap mb={0.5}>
        <RocketLaunchIcon color="primary" />
        <Typography variant="h5" fontWeight={700}>New Agency Pipeline</Typography>
        {data && <Chip size="small" label={`${data.total} agenc${data.total === 1 ? 'y' : 'ies'}`} />}
        {!!attention && <Chip size="small" color="warning" label={`${attention} waiting on somebody`} />}
        <Box sx={{ flex: 1 }} />
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
          <ToggleButton value="kanban" aria-label="Kanban view"><Tooltip title="Pipeline"><ViewKanbanIcon fontSize="small" /></Tooltip></ToggleButton>
          <ToggleButton value="list" aria-label="Table view"><Tooltip title="Table"><TableRowsIcon fontSize="small" /></Tooltip></ToggleButton>
        </ToggleButtonGroup>
        <Tooltip title="Refresh"><span><IconButton size="small" onClick={load} disabled={loading} aria-label="Refresh"><RefreshIcon fontSize="small" /></IconButton></span></Tooltip>
      </Stack>
      {embed ? (
        <Typography variant="body2" color="text.secondary" mb={1.5}>
          Every onboarding the filters above let through{hidden ? '' : `, and every agency added ${addedDays} with no onboarding yet`}.
          A card moves to the next phase when its onboarding checklist is ticked. Press a card to open its onboarding.
          {hidden && ' Not started stays empty while a Status or Phase is picked: an agency with no onboarding has neither.'}
        </Typography>
      ) : (
        <Typography variant="body2" color="text.secondary" mb={1.5}>
          Every agency still being onboarded, and every agency added since {firstDay ? formatDate(firstDay) : 'two months ago'}.
          A card moves to the next phase when its onboarding checklist is ticked. Press a card to open its onboarding.
        </Typography>
      )}

      {!embed && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} mb={1.5} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap>
          <TextField size="small" label="Search agency or seller" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 240 }} />
          <Autocomplete size="small" options={sellers} value={seller} onChange={(_, v) => setSeller(v)}
            getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => a.id === b.id}
            renderInput={(p) => <TextField {...p} label="Seller" />} sx={{ minWidth: 220 }} />
          <TextField size="small" type="date" label="Added since" InputLabelProps={{ shrink: true }}
            value={firstDay} onChange={(e) => setSince(e.target.value)}
            inputProps={{ max: data?.today }} sx={{ width: 180 }}
            helperText={since ? undefined : `Last ${data?.months ?? 2} months`} />
          {filtered && <Button size="small" onClick={() => { setQ(''); setSeller(null); setSince(''); }}>Clear</Button>}
        </Stack>
      )}

      {loading && <LinearProgress sx={{ mb: 1 }} />}
      {error && !data && <LoadError what="the new-agency pipeline" error={error} onRetry={load} />}
      {data?.truncated && (
        <Typography variant="caption" color="warning.main" display="block" mb={1}>
          More than 500 agencies were added since {formatDate(firstDay)}: Not started shows the newest 500. Pick a later {embed ? 'Active from day' : 'day'} to see the rest.
        </Typography>
      )}

      {data && data.total === 0 && !loading ? (
        <Paper variant="outlined">
          <EmptyState icon={<RocketLaunchIcon />}
            title={filtered ? 'No agency matches this selection' : 'No agency being onboarded'}
            message={filtered
              ? (embed ? 'Clear the search, status, phase or dates to see more.' : 'Clear the search, the seller or the date to see more.')
              : 'A new agency appears here as soon as it is added.'} />
        </Paper>
      ) : data && view === 'kanban' ? (
        <PipelineBoard columns={columns} onOpen={open} onStart={data.can.start ? start : undefined} starting={starting}
          notStartedNote={hidden ? 'Not shown while a Status or Phase is picked' : undefined} />
      ) : data ? (
        <PipelineTable columns={columns} onOpen={open} />
      ) : null}
    </Box>
  );
}

/**
 * The board itself: a coloured column per phase, a Leads card per agency. Drawn by New Acquisition
 * and, through it, by the Onboarding page's Pipeline view (owner, 2026-12-31: "its need to be look
 * like this … the same page just like it"), so the two always look and act the same. A press opens
 * the card; `onStart`, when given, puts Start onboarding on the cards that have none.
 */
export function PipelineBoard({ columns, onOpen, onStart, starting, notStartedNote }: {
  columns: PipeColumn[];
  onOpen: (c: PipeCard) => void;
  onStart?: (c: NewCard) => void;
  /** The agency whose onboarding is being started, if any. */
  starting: string | null;
  /** Said in an empty Not started column instead of "Empty" - why it is empty. */
  notStartedNote?: string;
}) {
  return (
    <Box sx={{ display: 'flex', gap: 1.5, overflowX: 'auto', pb: 1, alignItems: 'flex-start' }}>
      {columns.map((col) => (
        <Box key={col.key} sx={{ width: col.count ? { xs: 290, sm: 440 } : 250, flexShrink: 0 }}>
          <Box sx={{ bgcolor: col.color, color: '#fff', px: 1.5, py: 0.75, borderRadius: '8px 8px 0 0' }}>
            <Typography fontWeight={700} fontSize={13} noWrap title={col.label}>{col.label}</Typography>
            <Typography fontSize={11} sx={{ opacity: 0.9 }}>
              {col.count} agenc{col.count === 1 ? 'y' : 'ies'}
              {!!col.attention && ` · ${col.attention} waiting`}
              {col.key !== NOT_STARTED && !!col.added && ` · ${col.added} added lately`}
            </Typography>
          </Box>
          <Box sx={{
            bgcolor: 'background.paper', border: '1px solid', borderTop: 'none', borderColor: 'divider',
            borderRadius: '0 0 8px 8px', minHeight: 100, maxHeight: '68vh', overflowY: 'auto', p: 0.75,
          }}>
            {col.cards.map((c) => (
              <AgencyCard key={c.agencyId} card={c} onClick={() => onOpen(c)}
                onStart={onStart && c.kind === 'not_started' ? () => onStart(c) : undefined}
                starting={starting === c.agencyId} />
            ))}
            {!col.count && <Typography fontSize={12} color="text.disabled" sx={{ textAlign: 'center', py: 2, px: 1 }}>{col.key === NOT_STARTED && notStartedNote ? notStartedNote : 'Empty'}</Typography>}
          </Box>
        </Box>
      ))}
    </Box>
  );
}

/** One agency, laid out as a Leads card: the agency on the left, its seller and their last word on the right. */
function AgencyCard({ card: c, onClick, onStart, starting }: { card: PipeCard; onClick: () => void; onStart?: () => void; starting: boolean }) {
  const waits = c.kind === 'onboarding' && WAITS.has(c.status);
  return (
    <Card onClick={onClick} sx={{
      mb: 0.75, boxShadow: 0, cursor: 'pointer', border: '1px solid',
      borderColor: c.kind === 'onboarding' && c.status === 'need_attention' ? 'error.light' : waits ? 'warning.light' : 'divider',
      '&:hover': { borderColor: 'primary.main' },
    }}>
      <CardContent sx={{
        p: 1.25, '&:last-child': { pb: 1.25 },
        display: 'grid', gap: 1.25, alignItems: 'start', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'minmax(0, 1fr) 200px' },
      }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography fontWeight={600} fontSize={13} noWrap title={c.agencyName}>{c.agencyName}</Typography>
          <Typography fontSize={11} color="text.secondary" noWrap>{[c.agencyCode, c.province].filter(Boolean).join(' · ')}</Typography>
          <Stack direction="row" spacing={0.5} mt={0.5} flexWrap="wrap" useFlexGap>
            {c.kind === 'onboarding' ? (
              <>
                <Chip size="small" label={statusLabel(c.status)} color={statusColor(c.status)} sx={{ height: 18, fontSize: 10 }} />
                {!!c.openQuestions && <Chip size="small" color="error" variant="outlined" label={`${c.openQuestions} question${c.openQuestions === 1 ? '' : 's'} waiting`} sx={{ height: 18, fontSize: 10 }} />}
              </>
            ) : (
              <>
                <Chip size="small" variant="outlined" label="Onboarding not started" sx={{ height: 18, fontSize: 10 }} />
                {!['active', 'approved'].includes(c.approvalStatus) && (
                  <Chip size="small" color={statusColor(c.approvalStatus)} label={statusLabel(c.approvalStatus)} sx={{ height: 18, fontSize: 10 }} />
                )}
                {c.agencyStatus === 'inactive' && <Chip size="small" label="Inactive" sx={{ height: 18, fontSize: 10 }} />}
              </>
            )}
          </Stack>
          {c.kind === 'onboarding' ? (
            <Box sx={{ mt: 0.75 }}>
              <Stack direction="row" alignItems="center" spacing={1}>
                <Typography fontSize={11} fontWeight={700} color="text.secondary" sx={{ flex: 1 }}>{c.done} / {c.total} required items</Typography>
                <Typography fontSize={11} fontWeight={800}>{c.pct}%</Typography>
              </Stack>
              <LinearProgress variant="determinate" value={c.pct} color={statusBarColor(c.status)} sx={{ height: 6, borderRadius: 3, my: 0.25 }} />
              <Typography fontSize={11.5} title={c.nextAction}
                sx={{ mt: 0.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                <b>Next:</b> {c.nextAction}
              </Typography>
            </Box>
          ) : onStart ? (
            <Button size="small" variant="contained" sx={{ mt: 0.75, borderRadius: 999 }} disabled={starting}
              onClick={(e) => { e.stopPropagation(); onStart(); }}>
              {starting ? 'Starting…' : 'Start onboarding'}
            </Button>
          ) : (
            <Typography fontSize={11} color="text.secondary" sx={{ mt: 0.75 }}>A manager starts its onboarding.</Typography>
          )}
          <DealAdded at={c.addedAt ?? null} />
        </Box>
        <SellerSide card={c} />
      </CardContent>
    </Card>
  );
}

/** The right half of a Leads card, for an onboarding: the faces, and the last thing that happened. */
function SellerSide({ card: c }: { card: PipeCard }) {
  const photos = useStaffPhotos();
  const people = [
    ...(c.employeeName ? [{ id: c.employeeId, name: c.employeeName, role: 'Seller' as const }] : []),
    ...(c.kind === 'onboarding'
      ? (c.participantNames ?? []).map((name, i) => ({ id: c.participantIds?.[i] ?? null, name, role: 'Helping' as const }))
      : []),
  ].slice(0, 4);
  const last = c.kind === 'onboarding' ? c.lastEvent : null;
  return (
    <Box sx={{ p: 1, borderRadius: 1, bgcolor: 'action.hover', minWidth: 0 }}>
      {c.kind === 'onboarding' && c.lastActivityAt && (
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 0.5 }}>
          <DealLastActivity last={{ at: c.lastActivityAt, kind: 'onboarding', label: last?.text ?? 'Onboarding' }} />
        </Box>
      )}
      {people.length === 0
        ? <Typography fontSize={12} color="text.secondary">No seller assigned</Typography>
        : (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            {people.map((p) => (
              <Tooltip key={`${p.role}-${p.id ?? p.name}`} title={`${p.role}: ${p.name}`}>
                <Box sx={{ width: 56, textAlign: 'center' }}>
                  <Avatar src={staffPhotoFor(photos, { employeeId: p.id, name: p.name })} alt={p.name}
                    sx={{ width: 52, height: 52, mx: 'auto', fontSize: 18, border: '2px solid', borderColor: p.role === 'Seller' ? 'primary.main' : 'success.main' }}>
                    {initialsOf(p.name)}
                  </Avatar>
                  <Typography fontSize={11} fontWeight={700} noWrap sx={{ mt: 0.25 }}>{p.name.split(' ')[0]}</Typography>
                </Box>
              </Tooltip>
            ))}
          </Box>
        )}
      <Typography fontSize={12} fontWeight={800} sx={{ mt: 1 }}>Last activity</Typography>
      {last ? (
        <>
          <Typography fontSize={12.5} title={last.text}
            sx={{ mt: 0.25, lineHeight: 1.4, wordBreak: 'break-word', display: '-webkit-box', WebkitLineClamp: 6, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {last.text}
          </Typography>
          <Typography fontSize={11} color="text.secondary" sx={{ mt: 0.25 }}>
            {last.by?.name ? `by ${last.by.name} · ` : ''}{formatDateTime(last.at)}
          </Typography>
        </>
      ) : (
        <Typography fontSize={12} color="text.secondary" sx={{ mt: 0.25 }}>
          {c.kind === 'onboarding' ? 'Nothing yet. Open the onboarding to start.' : 'No onboarding yet.'}
        </Typography>
      )}
    </Box>
  );
}

/** The same agencies as rows, column by column. */
function PipelineTable({ columns, onOpen }: { columns: PipeColumn[]; onOpen: (c: PipeCard) => void }) {
  return (
    <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
      <Table size="small" sx={{ minWidth: 980 }}>
        <TableHead>
          <TableRow>
            <TableCell>Agency</TableCell>
            <TableCell>Pipeline</TableCell>
            <TableCell>Status</TableCell>
            <TableCell sx={{ minWidth: 140 }}>Progress</TableCell>
            <TableCell>Next action</TableCell>
            <TableCell>Seller</TableCell>
            <TableCell>Added</TableCell>
            <TableCell>Last activity</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {columns.flatMap((col) => col.cards.map((c) => (
            <TableRow key={c.agencyId} hover sx={{ cursor: 'pointer' }} onClick={() => onOpen(c)}>
              <TableCell>
                <Typography variant="body2" fontWeight={600}>{c.agencyName}</Typography>
                <Typography variant="caption" color="text.secondary">{[c.agencyCode, c.province].filter(Boolean).join(' · ')}</Typography>
              </TableCell>
              <TableCell><Chip size="small" label={col.label} sx={{ bgcolor: col.color, color: '#fff', fontWeight: 600 }} /></TableCell>
              <TableCell>
                {c.kind === 'onboarding'
                  ? <Chip size="small" label={statusLabel(c.status)} color={statusColor(c.status)} />
                  : <Chip size="small" variant="outlined" label="Not started" />}
              </TableCell>
              <TableCell>
                {c.kind === 'onboarding' ? (
                  <>
                    <LinearProgress variant="determinate" value={c.pct} color={statusBarColor(c.status)} sx={{ height: 6, borderRadius: 3 }} />
                    <Typography variant="caption" color="text.secondary">{c.done} / {c.total} · {c.pct}%</Typography>
                  </>
                ) : '—'}
              </TableCell>
              <TableCell sx={{ maxWidth: 260 }}><Typography variant="body2" noWrap title={c.kind === 'onboarding' ? c.nextAction : ''}>{c.kind === 'onboarding' ? c.nextAction : 'Start the onboarding'}</Typography></TableCell>
              <TableCell>{c.employeeName ? <StaffName name={c.employeeName} employeeId={c.employeeId} /> : <Typography variant="caption" color="text.secondary">No seller</Typography>}</TableCell>
              <TableCell>{c.addedAt ? formatDate(c.addedAt) : '—'}</TableCell>
              <TableCell>{c.kind === 'onboarding' && c.lastActivityAt ? formatDateTime(c.lastActivityAt) : '—'}</TableCell>
            </TableRow>
          )))}
        </TableBody>
      </Table>
    </Paper>
  );
}
