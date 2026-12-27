import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Paper, Stack, TextField,
  Tooltip, Typography,
} from '@mui/material';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import AssignmentTurnedInRoundedIcon from '@mui/icons-material/AssignmentTurnedInRounded';
import { api, errMsg } from '../../api/client';
import { formatDateTime } from '../../utils/format';
import { toast } from '../toast';

/**
 * The completion report (owner, 2026-12-24): "When a salesperson completes an activity, they must
 * submit a completion report explaining what happened and the result." The owner chose "Every manual
 * Done": every screen that marks a task done opens THIS dialog, and the server refuses Done without the
 * report (api/src/task/task-completion.rules.ts - the rule and its words live there; the limits below
 * only keep Save closed until the server would accept it).
 *
 *   What happened   required: any text (owner, 2026-12-27 "Accept any text"; it was 5 characters) - spaces alone are not text
 *   Result          required, the same
 *   Files           optional; uploaded to the task's Files (POST /attachments/task/:id) once it is saved
 *
 * A screen hands in `save`, the call it already makes for Done, with `completion` in its body - one
 * task (`completeTask`) or several (POST /tasks/bulk-status, one report written on each). If the server
 * refuses, its words are shown here and nothing closes. Undo / reopen is unchanged: it needs no report.
 */

export const COMPLETION_MIN = 1;
export const COMPLETION_MAX = 2000;

/** What the person writes. */
export interface CompletionDraft { whatHappened: string; result: string }
/** What a task keeps, under `report.completion`. */
export interface CompletionReport extends CompletionDraft { at?: string; byUserId?: string; byName?: string | null }

/** Characters that are not spaces. */
const solid = (s: string) => s.replace(/\s/g, '').length;
const ready = (s: string) => solid(s) >= COMPLETION_MIN && s.trim().length <= COMPLETION_MAX;
/** Both parts written well enough for the server to keep them. */
export const completionReady = (d: CompletionDraft) => ready(d.whatHappened) && ready(d.result);

/** The completion report a task carries (its `report.completion`), or null. */
export function completionOf(report: unknown): CompletionReport | null {
  const c = report && typeof report === 'object' ? (report as { completion?: unknown }).completion : null;
  if (!c || typeof c !== 'object') return null;
  const r = c as Record<string, unknown>;
  if (typeof r.whatHappened !== 'string' || typeof r.result !== 'string' || !r.whatHappened.trim() || !r.result.trim()) return null;
  return {
    whatHappened: r.whatHappened, result: r.result,
    at: typeof r.at === 'string' ? r.at : undefined, byUserId: typeof r.byUserId === 'string' ? r.byUserId : undefined,
    byName: typeof r.byName === 'string' ? r.byName : null,
  };
}

/**
 * The tasks whose Done is the DECISION of the request they were opened for (approval, PR, expense claim,
 * leave, agency request): the request's own rule decides it - only its approver. That Done asks for the
 * report too (owner, 2026-12-25), and it starts blank: each decision writes its own, never the one an
 * earlier stage of an agency request left. The server's list: api/src/task/task-completion.rules.ts
 * DECIDES_REQUEST (kept in step by api/test/web/task-completion-report-web.spec.ts).
 */
export const DECIDES_REQUEST: readonly string[] = ['approval_request', 'purchase_request', 'expense_claim', 'leave_request', 'agency_request'];
export const decidesRequest = (managedIn?: string | null) => DECIDES_REQUEST.includes(managedIn ?? '');

/** Done for one task, with its report - PATCH /tasks/:id. `extra`: anything else the screen saves with it. */
export async function completeTask(taskId: string, completion: CompletionDraft, extra: Record<string, unknown> = {}) {
  await api.patch(`/tasks/${taskId}`, { ...extra, status: 'done', completion });
}

const MAX_FILE_MB = 20;

export default function CompleteTaskDialog({
  open, onClose, onDone, save, taskIds, title, count = 1, initial,
}: {
  open: boolean;
  onClose: () => void;
  /** After the Done was saved (and its files sent). */
  onDone?: () => void;
  /**
   * The screen's own Done, with the report in it. Throws the server's refusal. May return the ids that
   * were really closed (several at once: some may be refused), which is where the files go.
   */
  save: (completion: CompletionDraft) => Promise<string[] | void>;
  /** The task (or tasks) being completed - where the files go when `save` does not say. */
  taskIds: string[];
  /** The task's title, under the heading. */
  title?: string | null;
  /** Several tasks at once: the same report is written on each. */
  count?: number;
  /** A report the task already has (it was completed before and reopened). */
  initial?: CompletionDraft | null;
}) {
  const [whatHappened, setWhatHappened] = useState('');
  const [result, setResult] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const many = count > 1;

  useEffect(() => {
    if (!open) return;
    setWhatHappened(initial?.whatHappened ?? ''); setResult(initial?.result ?? '');
    setFiles([]); setErr(''); setBusy(false);
  }, [open, initial?.whatHappened, initial?.result]);

  const ok = completionReady({ whatHappened, result });
  const pick = (list: FileList | null) => {
    const chosen = Array.from(list ?? []);
    const big = chosen.filter((f) => f.size > MAX_FILE_MB * 1024 * 1024);
    if (big.length) toast.error(`Each file must be under ${MAX_FILE_MB} MB: ${big.map((f) => f.name).join(', ')}`);
    setFiles((fs) => [...fs, ...chosen.filter((f) => f.size <= MAX_FILE_MB * 1024 * 1024)]);
  };

  const submit = async () => {
    if (!ok || busy) return;
    setBusy(true); setErr('');
    let closed: string[];
    try {
      closed = (await save({ whatHappened: whatHappened.trim(), result: result.trim() })) ?? taskIds;
    } catch (e) {
      setErr(errMsg(e)); setBusy(false);
      return;
    }
    // the task is done now; a file that does not go up is said, and can be added on the task's page
    let failed = 0;
    for (const id of files.length ? closed : []) {
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        await api.post(`/attachments/task/${id}`, fd).catch(() => { failed += 1; });
      }
    }
    if (failed) toast.error(`The task is done, but ${failed} file${failed === 1 ? '' : 's'} could not be attached. Add ${failed === 1 ? 'it' : 'them'} on the task's page.`);
    setBusy(false);
    onDone?.();
    onClose();
  };

  return (
    <Dialog open={open} onClose={() => !busy && onClose()} maxWidth="sm" fullWidth onClick={(e) => e.stopPropagation()}>
      <DialogTitle sx={{ fontWeight: 800 }}>
        {many ? `Complete ${count} tasks` : 'Complete this task'}
        {!many && title && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>{title}</Typography>}
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {err && <Alert severity="error">{err}</Alert>}
          <Typography variant="body2" color="text.secondary">
            {many
              ? `Write what happened and the result. The same report is written on each of the ${count} tasks, and Management sees it on every one.`
              : 'Write what happened and the result. Management sees this report on the task.'}
          </Typography>
          <CompletionFields value={{ whatHappened, result }} disabled={busy} autoFocus
            onChange={(v) => { setWhatHappened(v.whatHappened); setResult(v.result); }} />
          {many ? (
            <Typography variant="caption" color="text.secondary">Files are added on each task's own page.</Typography>
          ) : (
            <Box>
              <Button component="label" size="small" variant="outlined" startIcon={<AttachFileRoundedIcon />} disabled={busy}>
                Attach files (optional)
                <input hidden type="file" multiple onChange={(e) => { pick(e.target.files); e.currentTarget.value = ''; }} />
              </Button>
              {files.length > 0 && (
                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                  {files.map((f, i) => (
                    <Chip key={`${f.name}-${i}`} size="small" label={f.name} disabled={busy}
                      onDelete={() => setFiles((fs) => fs.filter((_, j) => j !== i))} />
                  ))}
                </Stack>
              )}
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Back</Button>
        <Button color="success" variant="contained" disabled={busy || !ok} onClick={() => void submit()}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}>
          {many ? `Mark ${count} as done` : 'Mark as done'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * The report's two fields, with their limits - this dialog's, and the task page's "Approve the request"
 * (a request's Done, which asks the report too).
 */
export function CompletionFields({ value, onChange, disabled, autoFocus = false }: {
  value: CompletionDraft; onChange: (v: CompletionDraft) => void; disabled?: boolean; autoFocus?: boolean;
}) {
  const field = (key: keyof CompletionDraft, label: string, hint: string, focus = false) => {
    const text = value[key];
    const short = text.length > 0 && solid(text) < COMPLETION_MIN;
    const long = text.trim().length > COMPLETION_MAX;
    return (
      <TextField
        label={label} required fullWidth multiline minRows={3} autoFocus={focus} value={text}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })} disabled={disabled} error={short || long}
        placeholder={hint}
        helperText={long ? `At most ${COMPLETION_MAX} characters` : short ? 'Write something here' : `${text.trim().length} / ${COMPLETION_MAX}`}
        inputProps={{ maxLength: COMPLETION_MAX + 200 }}
      />
    );
  };
  return (
    <>
      {field('whatHappened', 'What happened', 'e.g. Called the customer and went through the payment plan', autoFocus)}
      {field('result', 'Result', 'e.g. The customer will visit the show unit on Saturday')}
    </>
  );
}

/** The report on a task's page: what happened, the result, who wrote it and when. Nothing when there is none. */
export function CompletionReportView({ report, sx }: { report: unknown; sx?: object }) {
  const c = completionOf(report);
  if (!c) return null;
  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, borderLeft: '4px solid', borderLeftColor: 'success.main', ...sx }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        <AssignmentTurnedInRoundedIcon color="success" fontSize="small" />
        <Typography fontWeight={800}>Completion report</Typography>
      </Stack>
      <Stack spacing={1} sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        <Box>
          <Typography variant="caption" color="text.secondary">What happened</Typography>
          <Typography variant="body2">{c.whatHappened}</Typography>
        </Box>
        <Box>
          <Typography variant="caption" color="text.secondary">Result</Typography>
          <Typography variant="body2">{c.result}</Typography>
        </Box>
        {(c.byName || c.at) && (
          <Typography variant="caption" color="text.secondary">
            {c.byName ? `By ${c.byName}` : ''}{c.byName && c.at ? ' · ' : ''}{c.at ? formatDateTime(c.at) : ''}
          </Typography>
        )}
      </Stack>
    </Paper>
  );
}

/** A small "Report" mark for a done task in a list; the report itself on hover. Nothing when there is none. */
export function CompletionMark({ report }: { report: unknown }) {
  const c = completionOf(report);
  if (!c) return null;
  return (
    <Tooltip title={<Box sx={{ whiteSpace: 'pre-wrap' }}><b>What happened:</b> {c.whatHappened}{'\n'}<b>Result:</b> {c.result}{c.byName ? `\n${c.byName}` : ''}</Box>}>
      <Chip size="small" variant="outlined" color="success" icon={<AssignmentTurnedInRoundedIcon />} label="Report"
        aria-label={`Completion report: ${c.result}`} sx={{ height: 20, '& .MuiChip-label': { px: 0.75 }, '& .MuiChip-icon': { fontSize: 14 } }} />
    </Tooltip>
  );
}
