import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, AlertTitle, Box, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import EmptyState from '../components/EmptyState';
import { CardSkeleton } from '../components/Skeletons';
import { formatDate } from '../utils/format';
import DrillDown from '../components/DrillDown';

/**
 * Incomplete Deals — who has to fix what, before the grace period runs out (owner, 2026-10-29).
 *
 * On 26 October the hourly job stamped **541 of 541 open deals** incomplete — every open deal there
 * was. Fourteen days later they leave the grace period together and every seller with one is
 * reminded hourly from 09:00 to 18:00. Three days of logs said `0 completed` on every run.
 *
 * The board could already list those deals one at a time. What nobody could see was the SHAPE of
 * the work: whether 541 deals are short of one field or ten, and whether that is three people or
 * twenty. A list you cannot divide is a list nobody starts, which is what the logs were showing.
 *
 * So this page answers two questions and then gets out of the way:
 *   - which blank is the most common (the one worth a decision rather than 541 keystrokes)
 *   - who owns the work
 *
 * Every row is a link into the board, already filtered. The numbers come from the same rules as
 * the reminder, so the page and the notification cannot tell different stories.
 */

interface FieldCount { key: string; label: string; on: 'deal' | 'customer'; deals: number; onlyBlank: number }
interface DropScenario { key: string; label: string; drops: string[]; frees: number; remaining: number }
interface SellerRow {
  saleId: string;
  saleName: string;
  deals: number;
  byField: Record<string, number>;
  worstDeal: number;
  oldestIncompleteSince: string | null;
}
interface BudgetBreakdown {
  band: number; convertible: number; unreadable: number; empty: number;
  legacyWithText: number;
  unreadableValues: { text: string; customers: number }[];
}
interface Summary {
  grace: number;
  waveOn: string | null;
  summary: {
    openDeals: number; incomplete: number; complete: number;
    unassigned: number; totalBlanks: number; byField: FieldCount[];
    scenarios: DropScenario[];
  };
  budgets: BudgetBreakdown;
  budgetAdvice: string;
  sellers: SellerRow[];
}

const daysUntil = (iso: string | null): number | null => {
  if (!iso) return null;
  const ms = Date.parse(`${iso}T00:00:00+07:00`) - Date.now();
  return Math.ceil(ms / 86_400_000);
};

/**
 * `onClick` is only passed where the figure's rows are provably on this page.
 *
 * "Sellers affected" is `data.sellers.length` and the table far below renders `data.sellers` —
 * one array, so the number and the rows cannot disagree. The other four tiles on this page count
 * things with no row list at all: "Blanks to fill" is a number of empty FIELDS, and nothing
 * anywhere lists blanks. Those keep no affordance, which is DrillDown's `undefined` path.
 */
function Tile({ label, value, hint, tone, onClick }: {
  label: string; value: string; hint?: string; tone?: 'warn' | 'bad'; onClick?: () => void;
}) {
  const color = tone === 'bad' ? 'error.main' : tone === 'warn' ? 'warning.main' : 'text.primary';
  return (
    <DrillDown onClick={onClick} label={onClick ? `Go to ${label}` : undefined}>
      <Paper variant="outlined" sx={{ p: 2, flex: '1 1 200px', minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary" display="block" noWrap>{label}</Typography>
        <Typography variant="h5" sx={{ fontVariantNumeric: 'tabular-nums', my: 0.25, color }}>{value}</Typography>
        {hint && <Typography variant="caption" color="text.disabled" display="block">{hint}</Typography>}
      </Paper>
    </DrillDown>
  );
}

export default function IncompleteDealsPage() {
  // The sellers table is far below the tiles; "Sellers affected" takes the reader to it.
  const sellersRef = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    api.get<Summary>('/deals/incomplete-summary')
      .then((r) => setData(r.data))
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  if (error) return <LoadError what="the incomplete-deals summary" error={error} onRetry={load} />;
  if (loading || !data) return <CardSkeleton count={4} height={92} />;

  const s = data.summary;
  const left = daysUntil(data.waveOn);
  const pctIncomplete = s.openDeals ? Math.round((100 * s.incomplete) / s.openDeals) : 0;

  if (!s.openDeals) {
    return <EmptyState title="No open deals" message="Nothing to chase — there are no open deals in the pipeline." />;
  }

  return (
    <Stack spacing={2} sx={{ minWidth: 0 }}>
      <Box>
        <Typography variant="h5" fontWeight={700}>Incomplete Deals</Typography>
        <Typography variant="body2" color="text.secondary">
          What is still blank on the open pipeline, and who has to fill it in
        </Typography>
      </Box>

      {s.incomplete > 0 && data.waveOn && (
        <Alert severity={left !== null && left <= 3 ? 'error' : 'warning'}>
          <AlertTitle>
            {left === null ? 'Reminders are due' : left <= 0
              ? 'Reminders have started'
              : `${left} day${left === 1 ? '' : 's'} until the reminders start`}
          </AlertTitle>
          On <strong>{formatDate(data.waveOn)}</strong> every deal still incomplete passes the{' '}
          {data.grace}-day grace period at the same time, and each seller who owns one is reminded{' '}
          <strong>every hour from 09:00 to 18:00</strong> until it is filled in. Extending the grace
          moves this date; only filling the blanks removes it.
        </Alert>
      )}

      <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
        <Tile label="Open deals" value={String(s.openDeals)} />
        <Tile
          label="Incomplete"
          value={String(s.incomplete)}
          hint={`${pctIncomplete}% of the open pipeline`}
          tone={pctIncomplete >= 50 ? 'bad' : 'warn'}
        />
        <Tile label="Complete" value={String(s.complete)} />
        <Tile
          label="Blanks to fill"
          value={String(s.totalBlanks)}
          hint={s.incomplete ? `${(s.totalBlanks / s.incomplete).toFixed(1)} per incomplete deal` : undefined}
        />
        <Tile
          label="Sellers affected"
          value={String(data.sellers.length)}
          onClick={() => sellersRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        />
      </Stack>

      {s.unassigned > 0 && (
        <Alert severity="info">
          <AlertTitle>{s.unassigned} of them have no salesperson</AlertTitle>
          The hourly reminder can only chase a deal that names someone, so these are never stamped,
          never chased, and are <strong>not</strong> in any seller's row below. They are the group
          that will not fix itself.
        </Alert>
      )}

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="subtitle1" fontWeight={600}>Which blank, and how often</Typography>
        <Typography variant="caption" color="text.secondary">
          The field at the top is the one worth a decision — filling it everywhere, or dropping it
          from the required list — rather than {s.totalBlanks} separate keystrokes
        </Typography>
        {/* Empty today: budget left the required list on 2026-10-30, so only one customer-side
            field remains and a one-field scenario would restate the column below. It renders
            again the moment a second such field exists. */}
        {s.scenarios.map((sc) => (
          <Alert key={sc.key} severity="info" sx={{ mt: 1.5 }}>
            <AlertTitle sx={{ mb: 0 }}>{sc.label}</AlertTitle>
            <strong>{sc.frees}</strong> of {s.incomplete} deals would be complete at once;{' '}
            <strong>{sc.remaining}</strong> would still need work.{' '}
            Dropping a field does not make the answer appear — it changes what the system insists on
            before it starts reminding people.
          </Alert>
        ))}
        <TableContainer sx={{ mt: 1.5 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Field</TableCell>
                <TableCell>On</TableCell>
                <TableCell align="right">Deals missing it</TableCell>
                <TableCell align="right">
                  <Tooltip title="Deals whose ONLY blank is this field — they would be complete if it stopped being required. Usually far smaller than the column on the left, because most deals are short of several things.">
                    <span>Freed if dropped</span>
                  </Tooltip>
                </TableCell>
                <TableCell sx={{ width: '30%' }}>Share of incomplete deals</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {s.byField.map((f) => {
                const pct = s.incomplete ? (100 * f.deals) / s.incomplete : 0;
                return (
                  <TableRow
                    key={f.key} hover sx={{ cursor: 'pointer' }}
                    onClick={() => nav(`/deals?missing=${f.on}`)}
                  >
                    <TableCell>{f.label}</TableCell>
                    <TableCell>
                      <Chip size="small" variant="outlined" label={f.on === 'deal' ? 'Deal' : 'Customer'} />
                    </TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{f.deals}</TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', color: f.onlyBlank ? 'text.primary' : 'text.disabled' }}>
                      {f.onlyBlank}
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <LinearProgress
                          variant="determinate" value={Math.min(100, pct)}
                          sx={{ flex: 1, height: 6, borderRadius: 1 }}
                        />
                        <Typography variant="caption" color="text.secondary" sx={{ width: 36, textAlign: 'right' }}>
                          {Math.round(pct)}%
                        </Typography>
                      </Stack>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      {/* Budget is the one blank a statement could fix instead of typing, so it gets its own
          breakdown: "missing" covers both a blank and "3M THB", and those need opposite work. */}
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="subtitle1" fontWeight={600}>Budget range — what is actually wrong with it</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{data.budgetAdvice}</Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
          <Chip variant="outlined" label={`Already a range: ${data.budgets.band}`} />
          <Chip
            variant="outlined"
            color={data.budgets.convertible ? 'primary' : 'default'}
            label={`Convertible by script: ${data.budgets.convertible}`}
          />
          <Chip variant="outlined" label={`Needs a person: ${data.budgets.unreadable}`} />
          <Chip variant="outlined" label={`Never filled in: ${data.budgets.empty}`} />
          {data.budgets.legacyWithText > 0 && (
            <Tooltip title="The September conversion deliberately skipped imported customers">
              <Chip variant="outlined" label={`Imported, still free text: ${data.budgets.legacyWithText}`} />
            </Tooltip>
          )}
        </Stack>
        {data.budgets.unreadableValues.length > 0 && (
          <Box sx={{ mt: 1.5 }}>
            <Typography variant="caption" color="text.secondary">
              What was typed, where the rule cannot tell what it means
            </Typography>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
              {data.budgets.unreadableValues.map((v) => (
                <Chip key={v.text} size="small" label={`${v.text} · ${v.customers}`} />
              ))}
            </Stack>
          </Box>
        )}
        <Typography variant="caption" color="text.disabled" display="block" sx={{ mt: 1.5 }}>
          The conversion rule is the one reviewed with the owner in September and already run once;
          nothing here re-reads a budget a person has already decided. Converting the rest is a
          separate, deliberate step — see prisma/backfill-budget-bands.ts, which is a dry run until
          it is told otherwise.
        </Typography>
      </Paper>

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography ref={sellersRef} variant="subtitle1" fontWeight={600}>Who has to fix it</Typography>
        <Typography variant="caption" color="text.secondary">
          Click a row to open that seller's incomplete deals on the board
        </Typography>
        {data.sellers.length === 0 ? (
          <Typography variant="body2" color="text.disabled" sx={{ mt: 1.5 }}>
            Nothing assigned — every incomplete deal is in the no-salesperson group above.
          </Typography>
        ) : (
          <TableContainer sx={{ mt: 1.5 }}>
            <Table size="small" sx={{ minWidth: 720 }}>
              <TableHead>
                <TableRow>
                  <TableCell>Salesperson</TableCell>
                  <TableCell align="right">Incomplete deals</TableCell>
                  <TableCell align="right">Worst deal</TableCell>
                  <TableCell>Waiting since</TableCell>
                  <TableCell>Most common blank</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.sellers.map((r) => {
                  const top = Object.entries(r.byField).sort((a, b) => b[1] - a[1])[0];
                  const label = top ? s.byField.find((f) => f.key === top[0])?.label ?? top[0] : '—';
                  return (
                    <TableRow
                      key={r.saleId} hover sx={{ cursor: 'pointer' }}
                      onClick={() => nav(`/deals?saleId=${r.saleId}&missing=any`)}
                    >
                      {/* saleId is Booking.saleId - a USER id (deals.service names it from prisma.user). */}
                      <TableCell>{r.saleName === 'Unknown' ? r.saleName : <StaffName name={r.saleName} userId={r.saleId} />}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.deals}</TableCell>
                      <TableCell align="right">
                        <Tooltip title="The single deal that is short of the most fields">
                          <span>{r.worstDeal} blank{r.worstDeal === 1 ? '' : 's'}</span>
                        </Tooltip>
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {r.oldestIncompleteSince ? formatDate(r.oldestIncompleteSince) : '—'}
                      </TableCell>
                      <TableCell>
                        {label}{top ? ` (${top[1]})` : ''}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>

      <Typography variant="caption" color="text.disabled">
        Counted with the same rules as the hourly reminder — the open-deal set and the list of
        required fields each have one definition, shared — so this page and the notification can
        never tell different stories. Won, lost and deleted deals are not chased.
      </Typography>
    </Stack>
  );
}
