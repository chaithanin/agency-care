import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box, Button, Chip, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Link, Stack, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { errMsg } from '../../api/client';
import { getCustomerReports, type CustomerReportsAnswer, type CustomerTalk, type IntelRow } from '../../api/intelligence';
import { usePageState } from '../../hooks/usePageState';
import { formatDate, formatDateTime } from '../../utils/format';
import LoadError from '../LoadError';
import SearchField from '../SearchField';
import { StaffNames } from '../StaffName';
import { num } from '../reportBlocks';

/**
 * What salespeople keyed in about a customer, on the Management Dashboard's lists (owner, 2026-12-27:
 * "show the report data keyed by sales person, here and in every place in this page, we need to see the
 * data of the customer in the report"; chosen: the newest report on every row, all of them when it is
 * pressed). The server reads them (api/src/intelligence/intelligence.reports.ts) from every place a
 * report is keyed in: notes, calls, office visits, conversations, meetings, deal follow-ups.
 */

/** The customer whose reports are open, and the list that opened them: one box for the whole page (back-forward skill). */
export type ReportsOpen = { id: string; name: string; from: string };

export function useReportsOpen() {
  return usePageState<ReportsOpen | null>('intel.reportsOf', null, { step: true });
}

/** When, who and how, on one line. */
function ReportHead({ r, small }: { r: CustomerTalk; small?: boolean }) {
  return (
    <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ minWidth: 0 }}>
      <Typography component="span" sx={{ fontWeight: 700, fontSize: small ? 12 : 13, whiteSpace: 'nowrap' }}>{formatDate(r.at)}</Typography>
      {r.by && <StaffNames people={[{ name: r.by }]} size={small ? 16 : 20} variant={small ? 'caption' : 'body2'} />}
      <Typography component="span" color="text.secondary" sx={{ fontSize: small ? 12 : 13 }}>{r.how}</Typography>
    </Stack>
  );
}

/** The words, a few lines of them; pressing the row's link shows them whole. */
const clamp = (lines: number) => ({
  display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical' as const, overflow: 'hidden', whiteSpace: 'pre-line' as const, overflowWrap: 'anywhere' as const,
});

/**
 * The "Latest report" cell of a records table. A row whose reports could not be read shows a dash, not
 * "nothing written": the table says why above it. On a deal that names no customer the report is what
 * was written on the deal itself (2026-12-30), and its link opens the deal.
 */
export function ReportCell({ row, onOpen }: { row: IntelRow; onOpen: (row: IntelRow) => void }) {
  const r = row.report;
  if (r === undefined || (!r && !row.leadId)) return <Typography component="span" color="text.disabled">—</Typography>;
  if (!r) return <Typography component="span" variant="body2" color="text.secondary">Nothing written yet</Typography>;
  return (
    <Box sx={{ minWidth: 240, maxWidth: 360 }}>
      <ReportHead r={r} />
      <Typography variant="body2" sx={{ mt: 0.25, ...clamp(3) }}>{r.text}</Typography>
      <Link component="button" type="button" variant="body2" underline="hover" sx={{ mt: 0.25, fontWeight: 600 }}
        onClick={(e) => { e.stopPropagation(); onOpen(row); }} onKeyDown={(e) => e.stopPropagation()}>
        {row.leadId ? (r.total > 1 ? `All ${num(r.total)} reports` : 'Open the report') : r.total > 1 ? `All ${num(r.total)} notes on the deal` : 'Open the deal'}
      </Link>
    </Box>
  );
}

/** The same in the box a number opens under the mouse: shorter, and nothing to press. */
export function ReportBrief({ row }: { row: IntelRow }) {
  const r = row.report;
  if (!r) return <>—</>;
  return (
    <Box sx={{ minWidth: 0 }}>
      <ReportHead r={r} small />
      <Box sx={{ fontSize: 12, ...clamp(2) }}>{r.text}</Box>
      {r.total > 1 && <Typography component="span" color="text.secondary" sx={{ fontSize: 11.5 }}>{num(r.total)} reports in all</Typography>}
    </Box>
  );
}

/** Every report on one customer, newest first, in a box over the list (full screen on a phone). */
export function CustomerReportsDialog({ open, onClose }: { open: ReportsOpen | null; onClose: () => void }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [data, setData] = useState<CustomerReportsAnswer | null>(null);
  const [error, setError] = useState('');
  const [nonce, setNonce] = useState(0);
  const [q, setQ] = useState('');
  const id = open?.id ?? null;
  // read on the open value, so a box brought back by Back reads its reports again (back-forward skill)
  useEffect(() => {
    if (!id) return undefined;
    const ctl = new AbortController();
    setData(null); setError(''); setQ('');
    getCustomerReports(id, ctl.signal).then(setData, (e) => { if (!ctl.signal.aborted) setError(errMsg(e)); });
    return () => ctl.abort();
  }, [id, nonce]);

  const words = q.trim().toLowerCase();
  const shown = (data?.reports ?? []).filter((r) => !words || `${r.how} ${r.by ?? ''} ${r.text}`.toLowerCase().includes(words));
  const name = data?.customer.name ?? open?.name ?? 'the customer';

  return (
    <Dialog open={!!open} onClose={onClose} fullScreen={phone} maxWidth="md" fullWidth aria-labelledby="intel-reports-title">
      <DialogTitle id="intel-reports-title" sx={{ pr: 6 }}>
        Reports on {name}
        <Typography variant="body2" color="text.secondary">What our salespeople keyed in about this customer, newest first.</Typography>
        <Tooltip title="Close">
          <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
        </Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        {error ? <LoadError what="the reports" error={error} compact onRetry={() => setNonce((n) => n + 1)} />
          : !data ? <LinearProgress />
            : (
              <>
                <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                  {data.reports.length > 3 && <SearchField value={q} onChange={setQ} placeholder="Search the reports" width="min(280px, 100%)" />}
                  <Typography variant="body2" color="text.secondary" role="status" sx={{ flex: 1 }}>
                    {words ? `${num(shown.length)} of ${num(data.reports.length)}` : `${num(data.reports.length)} report${data.reports.length === 1 ? '' : 's'}`}
                  </Typography>
                  <Button size="small" variant="outlined" component={RouterLink} to={`/customers/${encodeURIComponent(data.customer.id)}`}>Open the customer</Button>
                </Stack>
                <Stack spacing={1.25}>
                  {shown.map((r, i) => (
                    <Box key={`${r.at}-${i}`} sx={{ p: 1.25, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
                      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Typography sx={{ fontWeight: 700, fontSize: 14 }}>{formatDateTime(r.at)}</Typography>
                        <Chip size="small" variant="outlined" label={r.how} />
                        {r.by ? <StaffNames people={[{ name: r.by }]} size={22} /> : <Typography variant="body2" color="text.secondary">Not named</Typography>}
                      </Stack>
                      <Typography variant="body2" sx={{ mt: 0.75, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{r.text}</Typography>
                    </Box>
                  ))}
                  {!data.reports.length && <Typography color="text.secondary">Nothing has been written about this customer yet.</Typography>}
                  {data.reports.length > 0 && !shown.length && (
                    <Typography color="text.secondary">No report matches. <Button size="small" onClick={() => setQ('')}>Show them all</Button></Typography>
                  )}
                </Stack>
              </>
            )}
      </DialogContent>
    </Dialog>
  );
}
