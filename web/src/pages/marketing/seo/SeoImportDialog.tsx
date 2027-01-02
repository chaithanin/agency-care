import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import { errMsg } from '../../../api/client';
import { toast } from '../../../components/toast';
import { seoApi } from './seoApi';
import { NOT_IN_GOOGLE, pathOf, pos, spanText, type ImportPreview, type ImportSpans, type KeywordResult, type Summary } from './seoRanking';

/**
 * "Import report" (owner, 2027-01-02: "use it as a reference for this pages report interface so we can
 * see it clearly"): the SEO team's weekly Keywords Ranking sheet, as an Excel file, shown as a week of
 * the report, marked Imported, until Google Search Console's own figures for that week replace it.
 * Pick the file, see what was read (the two spans, which can be corrected; how many keywords and
 * rows; the first keywords), then Save. The server reads the file both times: nothing is kept here.
 */

const EMPTY: ImportSpans = { weekFrom: null, weekTo: null, prevFrom: null, prevTo: null };
const complete = (s: ImportSpans) => !!(s.weekFrom && s.weekTo && s.prevFrom && s.prevTo);
const MAX_MB = 20;
const when = (s: string) => new Date(s).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function SummaryChips({ s }: { s: Summary }) {
  const chips = [
    `${s.onPage1} on page 1`, `${s.up} moved up`, `${s.down} moved down`, `${s.gone} disappeared`, `${s.new} new`, `${s.notInGoogle} not in Google`,
  ];
  return (
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
      {chips.map((c) => <Chip key={c} label={c} variant="outlined" sx={{ fontWeight: 700 }} />)}
    </Stack>
  );
}

const posText = (n: number | null) => (n == null ? NOT_IN_GOOGLE : pos(n));

/** The first keywords as read: a small table on a computer, lines on a phone. */
function FirstRows({ list, phone }: { list: KeywordResult[]; phone: boolean }) {
  if (phone) {
    return (
      <Stack spacing={1}>
        {list.map((k) => (
          <Paper key={`${k.number}-${k.keyword}`} variant="outlined" sx={{ p: 1.25, borderRadius: 2 }}>
            <Typography fontWeight={800} sx={{ overflowWrap: 'anywhere' }}>#{k.number} {k.keyword}</Typography>
            {k.rows.map((r, i) => (
              <Typography key={i} variant="body2" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
                <b>{r.page}</b> · {posText(r.initial)} → {posText(r.current)}{r.url ? ` · ${pathOf(r.url)}` : ''}
              </Typography>
            ))}
          </Paper>
        ))}
      </Stack>
    );
  }
  const head = { fontWeight: 800, whiteSpace: 'nowrap' } as const;
  return (
    <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
      <Table size="small" aria-label="First keywords read from the file">
        <TableHead>
          <TableRow>
            <TableCell sx={head}>#</TableCell>
            <TableCell sx={head}>Keyword</TableCell>
            <TableCell sx={head} align="center">Initial</TableCell>
            <TableCell sx={head} align="center">Current</TableCell>
            <TableCell sx={head} align="right">Impressions</TableCell>
            <TableCell sx={head}>Page</TableCell>
            <TableCell sx={head}>URL</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {list.flatMap((k) => k.rows.map((r, i) => (
            <TableRow key={`${k.number}-${k.keyword}-${i}`}>
              {i === 0 && <TableCell rowSpan={k.rows.length} sx={{ verticalAlign: 'top', color: 'text.secondary', fontWeight: 700 }}>{k.number}</TableCell>}
              {i === 0 && <TableCell rowSpan={k.rows.length} sx={{ verticalAlign: 'top', fontWeight: 700, minWidth: 140 }}>{k.keyword}</TableCell>}
              <TableCell align="center">{posText(r.initial)}</TableCell>
              <TableCell align="center">{posText(r.current)}</TableCell>
              <TableCell align="right">{r.impressions}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.page}</TableCell>
              <TableCell sx={{ fontSize: 13, overflowWrap: 'anywhere', minWidth: 160 }}>{r.url ? pathOf(r.url) : ''}</TableCell>
            </TableRow>
          )))}
        </TableBody>
      </Table>
    </Paper>
  );
}

export default function SeoImportDialog({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: (weekTo: string) => void }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [spans, setSpans] = useState<ImportSpans>(EMPTY);
  const [edited, setEdited] = useState(0);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  // a fresh start each time it opens
  useEffect(() => {
    if (open) { setFile(null); setPreview(null); setSpans(EMPTY); setEdited(0); setErr(''); }
  }, [open]);

  const read = async (f: File, typed?: ImportSpans) => {
    setReading(true); setErr('');
    try {
      const p = await seoApi.previewImport(f, typed);
      setPreview(p);
      if (!typed) setSpans(p.week);
    } catch (e) {
      setErr(errMsg(e));
      if (!typed) setPreview(null);
    } finally { setReading(false); }
  };

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) {
      setErr('Pick the Excel file (.xlsx). A PDF or an older .xls file cannot be read: open it in Excel and save it as .xlsx.');
      return;
    }
    if (f.size > MAX_MB * 1024 * 1024) { setErr(`The file is larger than ${MAX_MB} MB`); return; }
    setFile(f); setPreview(null); setEdited(0);
    void read(f);
  };

  // a changed date is checked again (the spans, and whether that week is in already) a moment after typing
  useEffect(() => {
    if (!edited || !file || !complete(spans)) return undefined;
    const t = setTimeout(() => void read(file, spans), 450);
    return () => clearTimeout(t);
  }, [edited]); // eslint-disable-line react-hooks/exhaustive-deps

  const setDay = (k: keyof ImportSpans, v: string) => { setSpans((s) => ({ ...s, [k]: v || null })); setEdited((n) => n + 1); };

  const save = async () => {
    if (!file || !complete(spans)) return;
    setSaving(true); setErr('');
    try {
      const out = await seoApi.saveImport(file, spans);
      toast.success(`Imported: ${spanText(spans.weekFrom as string, spans.weekTo as string)}${out.replaced === 'imported' ? ' (the earlier import of it is replaced)' : ''}`);
      onImported(out.weekTo);
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  const size = phone ? 'medium' : 'small';
  const day = (k: keyof ImportSpans, text: string, min?: string | null, max?: string | null) => (
    <TextField size={size} type="date" label={text} value={spans[k] ?? ''} onChange={(e) => setDay(k, e.target.value)}
      InputLabelProps={{ shrink: true }} inputProps={{ min: min || undefined, max: max || undefined }} sx={{ flex: 1, minWidth: 0 }} />
  );
  const canSave = !!preview && preview.canSave && !preview.problem && complete(spans) && !reading && !saving;
  const existing = preview?.existing ?? null;

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullScreen={phone} fullWidth maxWidth="md" aria-labelledby="seo-import-title">
      <DialogTitle id="seo-import-title" sx={{ fontWeight: 800 }}>Import a report</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body1" color="text.secondary">
            The SEO team's weekly Keywords Ranking sheet, as an Excel file (.xlsx). Its week shows on this page marked <b>Imported</b>,
            in the same layout, until Google Search Console's own figures for that week replace it.
          </Typography>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
            <Button component="label" variant={file ? 'outlined' : 'contained'} size={phone ? 'large' : 'medium'} startIcon={<UploadFileRoundedIcon />}
              disabled={reading || saving} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 999 }}>
              {file ? 'Choose another file' : 'Choose the Excel file'}
              <input type="file" hidden accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
            </Button>
            {file && <Chip icon={<DescriptionRoundedIcon />} label={file.name} sx={{ maxWidth: '100%', fontWeight: 600 }} />}
          </Stack>

          {reading && (
            <Box>
              <LinearProgress aria-label="Reading the file" />
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Reading the file…</Typography>
            </Box>
          )}
          {err && <Alert severity="error">{err}</Alert>}

          {preview && (
            <>
              <Box>
                <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.25 }}>
                  {preview.keywordCount} keywords · {preview.rowCount} URL rows
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  From the sheet "{preview.sheetName}" about {preview.site}.{preview.blankRows > 0 ? ` ${preview.blankRows} empty rows were left out.` : ''}
                </Typography>
              </Box>

              <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                <Typography sx={{ fontWeight: 800 }}>The two spans</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>Read from the sheet's headings. Correct them here if the headings are wrong.</Typography>
                <Stack spacing={2}>
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.75 }}>Current Ranking: this report's week</Typography>
                    <Stack direction="row" spacing={1}>
                      {day('weekFrom', 'From', spans.prevTo, spans.weekTo)}
                      {day('weekTo', 'To', spans.weekFrom, null)}
                    </Stack>
                    {preview.fromFile.currentText && <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>In the file: {preview.fromFile.currentText}</Typography>}
                  </Box>
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.75 }}>Initial Ranking: the time before, compared with</Typography>
                    <Stack direction="row" spacing={1}>
                      {day('prevFrom', 'From', null, spans.prevTo)}
                      {day('prevTo', 'To', spans.prevFrom, spans.weekFrom)}
                    </Stack>
                    {preview.fromFile.previousText && <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>In the file: {preview.fromFile.previousText}</Typography>}
                  </Box>
                </Stack>
              </Paper>

              {preview.problem && <Alert severity="warning">{preview.problem}</Alert>}
              {existing?.status === 'ready' && (
                <Alert severity="error">Google Search Console's figures for this week are in already. They are kept, so this report cannot replace them.</Alert>
              )}
              {existing?.status === 'imported' && <Alert severity="info">A report for this week was imported on {when(existing.ranAt)}. Saving replaces it.</Alert>}
              {existing?.status === 'failed' && <Alert severity="info">Fetching this week from Google did not work. Saving puts this report in its place.</Alert>}
              {preview.notInList > 0 && (
                <Alert severity="info">
                  {preview.notInList === preview.keywordCount
                    ? 'None of these keywords are in the Keywords list.'
                    : `${preview.notInList} of these keywords ${preview.notInList === 1 ? 'is' : 'are'} not in the Keywords list.`}
                  {' '}They show in this week; the weekly fetch from Google only asks about the list.
                </Alert>
              )}

              <SummaryChips s={preview.summary} />

              <Box>
                <Typography sx={{ fontWeight: 800, mb: 1 }}>
                  {preview.keywords.length < preview.keywordCount ? `The first ${preview.keywords.length} keywords` : 'The keywords'}, as read
                </Typography>
                <FirstRows list={preview.keywords} phone={phone} />
              </Box>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 2, py: 1.5 }}>
        <Button onClick={onClose} disabled={saving} size={phone ? 'large' : 'medium'} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
        <Button variant="contained" onClick={() => void save()} disabled={!canSave} size={phone ? 'large' : 'medium'}
          startIcon={saving ? undefined : <UploadFileRoundedIcon />} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 999 }}>
          {saving ? 'Saving…' : 'Save as imported week'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
