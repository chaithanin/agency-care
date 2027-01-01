import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { errMsg } from '../api/client';
import { usePageState } from '../hooks/usePageState';
import { reports, type ReportKind, type ReportSummary } from './api';
import { baht, stageColor } from './format';
import { useM } from './text';
import { ExportOnly } from '../auth/exportAccess';

const day = (d: Date) => d.toISOString().slice(0, 10);
const KINDS: { kind: ReportKind; label: string }[] = [
  { kind: 'requests', label: 'rep.requests' }, { kind: 'lines', label: 'rep.lines' }, { kind: 'payments', label: 'rep.payments' }, { kind: 'handovers', label: 'rep.handovers' },
];

/** The dashboard and the spreadsheets, for management and Finance. Every figure is the server's; the spreadsheet is generated there too. */
export default function ReportsPanel() {
  const { m } = useM();
  const [to, setTo] = usePageState('mrReports.to', () => day(new Date()));
  const [from, setFrom] = usePageState('mrReports.from', () => day(new Date(Date.now() - 29 * 86_400_000)));
  const [data, setData] = useState<ReportSummary | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setData(null); setErr('');
    reports.summary(from, to).then((d) => live && setData(d)).catch((e) => live && setErr(errMsg(e)));
    return () => { live = false; };
  }, [from, to]);

  const get = async (kind: ReportKind) => {
    setBusy(kind); setErr('');
    try { await reports.download(kind, from, to); } catch (e) { setErr(errMsg(e)); } finally { setBusy(null); }
  };

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
        <TextField id="rep-from" size="small" type="date" label={m('rep.from')} value={from} onChange={(e) => setFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField id="rep-to" size="small" type="date" label={m('rep.to')} value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <Box sx={{ flex: 1 }} />
        <ExportOnly>{KINDS.map((k) => <Button key={k.kind} variant="outlined" size="small" disabled={busy !== null} onClick={() => get(k.kind)}>{busy === k.kind ? '…' : `${m('rep.download')} ${m(k.label)}`}</Button>)}</ExportOnly>
      </Stack>
      {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}
      {!data && !err && <CircularProgress />}
      {data && (
        <>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
            <Paper variant="outlined" sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">{m('rep.total')}</Typography><Typography variant="h4">{data.total}</Typography></Paper>
            <Paper variant="outlined" sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">{m('rep.billed')}</Typography><Typography variant="h5" sx={{ fontVariantNumeric: 'tabular-nums' }}>฿{baht(data.money?.billed)}</Typography></Paper>
            <Paper variant="outlined" sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">{m('rep.paid')}</Typography><Typography variant="h5" sx={{ fontVariantNumeric: 'tabular-nums' }}>฿{baht(data.money?.paid)}</Typography></Paper>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="caption" color="text.secondary">{m('rep.paymentStatus')}</Typography>
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                <Chip size="small" color="error" variant="outlined" label={`${m('rep.unpaid')} ${data.money?.unpaid ?? 0}`} />
                <Chip size="small" color="warning" variant="outlined" label={`${m('rep.partial')} ${data.money?.partial ?? 0}`} />
                <Chip size="small" color="success" variant="outlined" label={`${m('rep.settled')} ${data.money?.settled ?? 0}`} />
              </Stack>
            </Paper>
          </Box>

          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>{m('rep.byStage')}</Typography>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
              {Object.entries(data.byStage).length === 0 && <Typography color="text.secondary">{m('staff.empty')}</Typography>}
              {Object.entries(data.byStage).map(([s, n]) => <Chip key={s} color={stageColor(s)} label={`${s} · ${n}`} />)}
            </Stack>
          </Paper>

          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle2">{m('rep.open')}</Typography>
            <Typography variant="caption" color="text.secondary">{m('rep.openNote')}</Typography>
            <Stack spacing={0.5} sx={{ mt: 1 }}>
              {data.open.length === 0 && <Typography color="text.secondary">{m('staff.empty')}</Typography>}
              {data.open.map((o) => (
                <Stack key={o.stage} direction="row" spacing={1} alignItems="center">
                  <Chip size="small" color={stageColor(o.stage)} label={o.stage} /><Typography variant="body2">{o.count}</Typography>
                  <Typography variant="body2" color={o.oldestDays >= 3 ? 'error' : 'text.secondary'}>{m('rep.oldest')} {o.oldestDays} {m('rep.days')}</Typography>
                </Stack>
              ))}
            </Stack>
          </Paper>

          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
            <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>{m('rep.topItems')}</TableCell><TableCell align="right">{m('portal.requested')}</TableCell><TableCell align="right">{m('portal.approvedQty')}</TableCell><TableCell align="right">{m('portal.issuedQty')}</TableCell></TableRow></TableHead>
                <TableBody>{data.topItems.map((i) => <TableRow key={i.itemId}><TableCell>{i.name}</TableCell><TableCell align="right">{i.requested}</TableCell><TableCell align="right">{i.approved}</TableCell><TableCell align="right">{i.issued}</TableCell></TableRow>)}</TableBody>
              </Table>
            </Paper>
            <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>{m('rep.topAgencies')}</TableCell><TableCell align="right">{m('rep.requestsCount')}</TableCell></TableRow></TableHead>
                <TableBody>{data.topAgencies.map((a) => <TableRow key={a.agency}><TableCell>{a.agency}</TableCell><TableCell align="right">{a.n}</TableCell></TableRow>)}</TableBody>
              </Table>
            </Paper>
          </Box>
        </>
      )}
    </Stack>
  );
}
