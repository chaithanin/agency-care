import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Collapse, Dialog, DialogActions, DialogContent, DialogTitle, Link, MenuItem, Paper, Stack,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import { RowNoCell, RowNoHead } from '../components/RowNo';
import { api, errMsg } from '../api/client';
import { toast } from '../components/toast';
import { TableSkeletonBlock } from '../components/Skeletons';
import StaffName from '../components/StaffName';
import { formatDate, formatDateTime, formatMoney } from '../utils/format';
import { businessToday, monthRange, shiftYmd } from '../utils/today';
import { usePageState } from '../hooks/usePageState';

/**
 * Mango Commission (owner, 2026-12-05: "in all agency need to show the commission amount, connected
 * to the Mango report, to collect and pull the data history, and collect day by day"; asked how:
 * "Export then import").
 *
 * Export the commission report from Mango, import it here - every day, or a week or a month at a
 * time. The file is read and shown first: which columns were read as what (they can be changed,
 * and are remembered), what it adds up to, which Mango agents are which agencies, and what it
 * replaces. Importing days already imported replaces them, so a day is never counted twice.
 *
 * Below: commission day by day across every agency, the agencies it went to, and Mango agents not
 * yet linked to an agency (linked on Agency Sales).
 */

type Mapping = Record<string, string | undefined>;
interface Field { key: string; label: string; required: boolean }
interface LinkInfo { status: 'linked' | 'ambiguous' | 'not_found'; agency?: { id: string; name: string; code: string }; count?: number; manual?: boolean }
interface Preview {
  fileName: string; headers: string[]; mapping: Mapping; fields: Field[];
  ready: boolean; problem: string | null;
  from?: string; to?: string; lines?: number; total?: number; fileTotal?: number | null;
  skipped: { count: number; total: number; lines: { line: number; why: string; amount: number | null; text: string }[] };
  replaces?: { rows: number; total: number };
  days?: { date: string; lines: number; total: number }[];
  agents?: { agentCode: string | null; name: string; lines: number; total: number; link: LinkInfo | null }[];
  sample?: { line: number; date: string; amount: number; agentName: string | null; agentCode: string | null; project: string | null; unit: string | null; customer: string | null }[];
}
interface DayLine { agencyId: string | null; name: string; code: string | null; total: number; lines: number }
interface Daily {
  definition: string; from: string; to: string; total: number; lines: number; importedAt: string | null; importedTo: string | null;
  days: { date: string; total: number; lines: number; agencies: DayLine[] }[];
  agencies: (DayLine & { lastDate: string; agents: string[] })[];
  notLinked: (DayLine & { lastDate: string; agentCode: string | null; why: string })[];
}
interface ImportRow {
  id: string; fileName: string; from: string; to: string; lines: number; total: number; skipped: number; skippedTotal: number;
  replaced: number; replacedTotal: number; uploadedBy: string | null; uploadedById: string | null; at: string; canRemove: boolean;
}

const money = (v: number | null | undefined) => formatMoney(v ?? 0, 2);
const NONE = '';

function LinkChip({ link }: { link: LinkInfo | null }) {
  if (!link) return <Chip size="small" variant="outlined" label="No agent" />;
  if (link.status === 'linked' && link.agency) {
    return (
      <Chip size="small" color="success" variant="outlined" clickable component={RouterLink}
        to={`/agencies/${link.agency.id}?tab=Commission`} label={`${link.agency.name}${link.manual ? ' (by hand)' : ''}`} />
    );
  }
  return <Chip size="small" color="warning" variant="outlined" label={link.status === 'ambiguous' ? `${link.count} agencies share this name` : 'No agency found'} />;
}

export default function MangoCommissionPage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [reading, setReading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [readError, setReadError] = useState('');
  const [showSkipped, setShowSkipped] = useState(false);

  const today = businessToday();
  const [range, setRange] = usePageState('mangoComm.range', () => monthRange(today));
  const [daily, setDaily] = useState<Daily | null>(null);
  const [dailyError, setDailyError] = useState('');
  const [openDay, setOpenDay] = usePageState<string | null>('mangoComm.openDay', null);
  const [imports, setImports] = useState<ImportRow[] | null>(null);
  const [removing, setRemoving] = useState<ImportRow | null>(null);

  const loadDaily = useCallback(() => {
    setDailyError('');
    api.get<Daily>('/mango-commission/daily', { params: range })
      .then((r) => setDaily(r.data)).catch((e) => setDailyError(errMsg(e)));
  }, [range]);
  const loadImports = useCallback(() => {
    api.get<ImportRow[]>('/mango-commission/imports').then((r) => setImports(r.data)).catch(() => setImports([]));
  }, []);
  useEffect(() => { loadDaily(); }, [loadDaily]);
  useEffect(() => { loadImports(); }, [loadImports]);

  const read = async (f: File, cols?: Mapping) => {
    setReading(true); setReadError('');
    const fd = new FormData();
    fd.append('file', f);
    if (cols) fd.append('mapping', JSON.stringify(cols));
    try {
      const { data } = await api.post<Preview>('/mango-commission/preview', fd);
      setPreview(data);
      setMapping(data.mapping ?? {});
      setShowSkipped(false);
    } catch (e) { setReadError(errMsg(e)); setPreview(null); } finally { setReading(false); }
  };

  const pick = (f: File | null) => {
    setFile(f); setPreview(null); setReadError('');
    if (f) void read(f);
  };

  const doImport = async () => {
    if (!file || !preview?.ready) return;
    setImporting(true);
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mapping', JSON.stringify(mapping));
    try {
      const { data } = await api.post<{ lines: number; total: number; from: string; to: string; replaced: { rows: number } }>('/mango-commission/upload', fd);
      toast.success(`Imported ${data.lines} lines, ${money(data.total)}, ${formatDate(data.from)} – ${formatDate(data.to)}${data.replaced.rows ? ` (replaced ${data.replaced.rows} lines imported before)` : ''}`);
      setFile(null); setPreview(null);
      if (fileRef.current) fileRef.current.value = '';
      loadDaily(); loadImports();
    } catch (e) { toast.error(errMsg(e)); } finally { setImporting(false); }
  };

  const remove = async () => {
    if (!removing) return;
    try {
      await api.delete(`/mango-commission/imports/${removing.id}`);
      toast.success('Import removed');
      setRemoving(null); loadDaily(); loadImports();
    } catch (e) { toast.error(errMsg(e)); }
  };

  const mappingChanged = preview && JSON.stringify(mapping) !== JSON.stringify(preview.mapping ?? {});
  const presets: { label: string; from: string; to: string }[] = [
    { label: 'This month', ...monthRange(today) },
    { label: 'Last month', ...monthRange(today, -1) },
    { label: 'Last 7 days', from: shiftYmd(today, -6), to: today },
    { label: 'This year', from: `${today.slice(0, 4)}-01-01`, to: today },
  ];

  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap" sx={{ mb: 0.5 }}>
        <Typography variant="h6" fontWeight={800}>Mango Commission</Typography>
        {daily?.importedAt && (
          <Typography variant="body2" color="text.secondary">
            Imported up to {formatDate(daily.importedTo)} · last import {formatDateTime(daily.importedAt)}
          </Typography>
        )}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Export the commission report from Mango and import it here - each day, or a week or month at a time.
        Importing days already imported replaces them, so nothing is counted twice.
      </Typography>

      {/* ── import ── */}
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          <Button variant="contained" startIcon={<UploadFileRoundedIcon />} onClick={() => fileRef.current?.click()} disabled={reading || importing}>
            Choose the Mango report
          </Button>
          <input ref={fileRef} type="file" hidden accept=".xls,.xlsx,.csv,.html,.htm"
            onChange={(e) => pick(e.target.files?.[0] ?? null)} />
          <Typography variant="body2" color="text.secondary">
            {file ? file.name : 'The file exactly as Mango exported it (.xls), or .xlsx / .csv'}
          </Typography>
          {reading && <Typography variant="body2">Reading…</Typography>}
        </Stack>
        {readError && <Alert severity="error" sx={{ mt: 1.5 }}>{readError}</Alert>}

        {preview && (
          <Box sx={{ mt: 2 }}>
            {preview.problem && <Alert severity={preview.ready ? 'info' : 'warning'} sx={{ mb: 1.5 }}>{preview.problem}</Alert>}

            <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>Columns read from this file</Typography>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
              {preview.fields.map((f) => (
                <TextField key={f.key} select size="small" sx={{ minWidth: 190 }}
                  label={`${f.label}${f.required ? ' *' : ''}`} value={mapping[f.key] ?? NONE}
                  onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value || undefined }))}>
                  <MenuItem value={NONE}><em>Not in this file</em></MenuItem>
                  {preview.headers.map((h) => <MenuItem key={h} value={h}>{h}</MenuItem>)}
                </TextField>
              ))}
            </Stack>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
              * needed, and the agent code or the agent name. The columns chosen are remembered for the next import.
            </Typography>
            {(mappingChanged || !preview.ready) && file && (
              <Button size="small" variant="outlined" onClick={() => read(file, mapping)} disabled={reading} sx={{ mb: 1.5 }}>
                Read the file with these columns
              </Button>
            )}

            {preview.lines != null && preview.lines > 0 && (
              <>
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                  <Chip color="success" label={`${money(preview.total)} commission`} />
                  <Chip variant="outlined" label={`${preview.lines} lines`} />
                  <Chip variant="outlined" label={`${formatDate(preview.from)} – ${formatDate(preview.to)}`} />
                  {preview.fileTotal != null && <Chip variant="outlined" color={preview.ready ? 'success' : 'error'} label={`File total ${money(preview.fileTotal)}`} />}
                </Stack>
                {preview.replaces && preview.replaces.rows > 0 && (
                  <Alert severity="warning" sx={{ mb: 1 }}>
                    {preview.replaces.rows} lines ({money(preview.replaces.total)}) were already imported for {formatDate(preview.from)} – {formatDate(preview.to)}.
                    Importing this file replaces them with the {preview.lines} lines in it.
                  </Alert>
                )}
                {preview.skipped.count > 0 && (
                  <Alert severity="warning" sx={{ mb: 1 }} action={<Button color="inherit" size="small" onClick={() => setShowSkipped((v) => !v)}>{showSkipped ? 'Hide' : 'Show'}</Button>}>
                    {preview.skipped.count} {preview.skipped.count === 1 ? 'line' : 'lines'} with an amount could not be read ({money(preview.skipped.total)}) and will be left out.
                  </Alert>
                )}
                <Collapse in={showSkipped}>
                  <Paper variant="outlined" sx={{ mb: 1, maxHeight: 220, overflowY: 'auto' }}>
                    <Table size="small">
                      <TableBody>
                        {preview.skipped.lines.map((s) => (
                          <TableRow key={s.line}>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>Line {s.line}</TableCell>
                            <TableCell>{s.why}</TableCell>
                            <TableCell align="right">{s.amount == null ? '—' : money(s.amount)}</TableCell>
                            <TableCell sx={{ color: 'text.secondary' }}>{s.text}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Paper>
                </Collapse>

                <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems="flex-start" sx={{ mb: 1.5 }}>
                  <Paper variant="outlined" sx={{ flex: 2, minWidth: 0, maxHeight: 320, overflow: 'auto' }}>
                    <Table size="small" stickyHeader>
                      <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                        <TableCell>Mango agent</TableCell><TableCell>Agency</TableCell><TableCell align="right">Lines</TableCell><TableCell align="right">Commission</TableCell>
                      </TableRow></TableHead>
                      <TableBody>
                        {(preview.agents ?? []).map((a) => (
                          <TableRow key={`${a.agentCode}:${a.name}`}>
                            <TableCell>{a.name}{a.agentCode ? <Typography variant="caption" color="text.secondary" display="block">{a.agentCode}</Typography> : null}</TableCell>
                            <TableCell><LinkChip link={a.link} /></TableCell>
                            <TableCell align="right">{a.lines}</TableCell>
                            <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(a.total)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Paper>
                  <Paper variant="outlined" sx={{ flex: 1, minWidth: 220, maxHeight: 320, overflow: 'auto' }}>
                    <Table size="small" stickyHeader>
                      <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                        <TableCell>Day</TableCell><TableCell align="right">Lines</TableCell><TableCell align="right">Commission</TableCell>
                      </TableRow></TableHead>
                      <TableBody>
                        {(preview.days ?? []).map((d) => (
                          <TableRow key={d.date}>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(d.date)}</TableCell>
                            <TableCell align="right">{d.lines}</TableCell>
                            <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(d.total)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Paper>
                </Stack>
                {(preview.agents ?? []).some((a) => a.link?.status !== 'linked') && (
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                    Agents without an agency are imported too, and count for the agency as soon as they are linked on{' '}
                    <Link component={RouterLink} to="/agencies?section=sales">Agency Sales</Link>.
                  </Typography>
                )}
              </>
            )}

            <Stack direction="row" spacing={1}>
              <Button variant="contained" color="success" onClick={doImport} disabled={!preview.ready || !!mappingChanged || importing || reading}>
                {importing ? 'Importing…' : `Import ${preview.lines ?? 0} lines`}
              </Button>
              <Button onClick={() => pick(null)} disabled={importing}>Cancel</Button>
            </Stack>
          </Box>
        )}
      </Paper>

      {/* ── day by day ── */}
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
          <Typography variant="subtitle1" fontWeight={800}>Day by day</Typography>
          {daily && <Chip color="success" label={money(daily.total)} />}
          {daily && <Chip variant="outlined" size="small" label={`${daily.lines} lines`} />}
          <Box sx={{ flex: 1 }} />
          {presets.map((p) => (
            <Chip key={p.label} size="small" label={p.label} clickable
              color={range.from === p.from && range.to === p.to ? 'primary' : 'default'}
              onClick={() => setRange({ from: p.from, to: p.to })} />
          ))}
          <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={range.from}
            onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} />
          <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={range.to}
            onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} />
        </Stack>
        {dailyError && <Alert severity="error">{dailyError}</Alert>}
        {!daily && !dailyError && <TableSkeletonBlock rows={5} />}
        {daily && !daily.importedAt && <Alert severity="info">Nothing imported yet. Choose the Mango report above.</Alert>}
        {daily && daily.importedAt && !daily.days.length && <Alert severity="info">No commission in Mango for {formatDate(daily.from)} – {formatDate(daily.to)}.</Alert>}
        {daily && daily.days.length > 0 && (
          <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} alignItems="flex-start">
            <Paper variant="outlined" sx={{ flex: 1, minWidth: 0, overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                  <TableCell>Day</TableCell><TableCell align="right">Commission</TableCell><TableCell align="right">Lines</TableCell><TableCell>Agencies</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {daily.days.map((d) => (
                    <Fragment key={d.date}>
                      <TableRow hover sx={{ cursor: 'pointer' }} onClick={() => setOpenDay(openDay === d.date ? null : d.date)} selected={openDay === d.date}>
                        <TableCell sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{formatDate(d.date, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}</TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{money(d.total)}</TableCell>
                        <TableCell align="right">{d.lines}</TableCell>
                        <TableCell>
                          <Typography variant="caption" color="text.secondary">
                            {d.agencies.slice(0, 3).map((a) => a.name).join(', ')}{d.agencies.length > 3 ? ` +${d.agencies.length - 3}` : ''}
                          </Typography>
                        </TableCell>
                      </TableRow>
                      {openDay === d.date && d.agencies.map((a) => (
                        <TableRow key={`${d.date}:${a.agencyId ?? a.name}`} sx={{ bgcolor: 'action.hover' }}>
                          <TableCell sx={{ pl: 4 }} colSpan={1}>
                            {a.agencyId
                              ? <Link component={RouterLink} to={`/agencies/${a.agencyId}?tab=Commission`} underline="hover">{a.name}</Link>
                              : <Typography variant="body2" color="warning.main">{a.name} (not linked)</Typography>}
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(a.total)}</TableCell>
                          <TableCell align="right">{a.lines}</TableCell>
                          <TableCell />
                        </TableRow>
                      ))}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
            </Paper>
            <Box sx={{ flex: 1, minWidth: 0, width: '100%' }}>
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>By agency, {formatDate(daily.from)} – {formatDate(daily.to)}</Typography>
              <Paper variant="outlined" sx={{ overflowX: 'auto', mb: 2 }}>
                <Table size="small">
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                    <RowNoHead /><TableCell>Agency</TableCell><TableCell align="right">Commission</TableCell><TableCell align="right">Lines</TableCell><TableCell>Last</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {daily.agencies.map((a, i) => (
                      <TableRow key={a.agencyId} hover>
                        <RowNoCell n={i + 1} />
                        <TableCell>
                          <Link component={RouterLink} to={`/agencies/${a.agencyId}?tab=Commission`} underline="hover">{a.name}</Link>
                          <Typography variant="caption" color="text.secondary" display="block">{a.code}{a.agents.length ? ` · Mango: ${a.agents.join(', ')}` : ''}</Typography>
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{money(a.total)}</TableCell>
                        <TableCell align="right">{a.lines}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(a.lastDate)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Paper>
              {daily.notLinked.length > 0 && (
                <>
                  <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>
                    Not linked to an agency yet ({money(daily.notLinked.reduce((s, a) => s + a.total, 0))})
                  </Typography>
                  <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
                    <Table size="small">
                      <TableBody>
                        {daily.notLinked.map((a, i) => (
                          <TableRow key={`${a.agentCode}:${a.name}`}>
                            <RowNoCell n={i + 1} />
                            <TableCell>{a.name}{a.agentCode ? <Typography variant="caption" color="text.secondary" display="block">{a.agentCode}</Typography> : null}</TableCell>
                            <TableCell><Typography variant="caption" color="warning.main">{a.why}</Typography></TableCell>
                            <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(a.total)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Paper>
                  <Typography variant="caption" color="text.secondary">
                    Link them on <Link component={RouterLink} to="/agencies?section=sales">Agency Sales</Link>; their commission then counts for the agency.
                  </Typography>
                </>
              )}
            </Box>
          </Stack>
        )}
      </Paper>

      {/* ── imports ── */}
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="subtitle1" fontWeight={800} sx={{ mb: 1 }}>Imports</Typography>
        {!imports ? <TableSkeletonBlock rows={3} /> : !imports.length ? (
          <Typography variant="body2" color="text.secondary">No imports yet.</Typography>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={{ '& td': { whiteSpace: 'nowrap' } }}>
              <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
                <TableCell>When</TableCell><TableCell>By</TableCell><TableCell>File</TableCell><TableCell>Days</TableCell>
                <TableCell align="right">Lines</TableCell><TableCell align="right">Commission</TableCell><TableCell>Replaced</TableCell><TableCell>Left out</TableCell><TableCell />
              </TableRow></TableHead>
              <TableBody>
                {imports.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>{formatDateTime(i.at)}</TableCell>
                    <TableCell>{i.uploadedBy ? <StaffName name={i.uploadedBy} userId={i.uploadedById} /> : '—'}</TableCell>
                    <TableCell sx={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis' }}>{i.fileName}</TableCell>
                    <TableCell>{formatDate(i.from)} – {formatDate(i.to)}</TableCell>
                    <TableCell align="right">{i.lines}</TableCell>
                    <TableCell align="right">{money(i.total)}</TableCell>
                    <TableCell>{i.replaced ? `${i.replaced} lines (${money(i.replacedTotal)})` : '—'}</TableCell>
                    <TableCell>{i.skipped ? `${i.skipped} lines (${money(i.skippedTotal)})` : '—'}</TableCell>
                    <TableCell>{i.canRemove && <Button size="small" color="error" onClick={() => setRemoving(i)}>Remove</Button>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Paper>

      <Dialog open={!!removing} onClose={() => setRemoving(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Remove this import?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Its {removing?.lines} lines ({money(removing?.total)}, {formatDate(removing?.from)} – {formatDate(removing?.to)}) stop counting
            {removing?.replaced ? `, and the ${removing.replaced} lines it replaced count again` : ''}. The file can be imported again later.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRemoving(null)}>Keep it</Button>
          <Button color="error" variant="contained" onClick={remove}>Remove</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
