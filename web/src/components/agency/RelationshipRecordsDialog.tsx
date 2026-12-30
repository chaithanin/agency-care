import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, LinearProgress, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { api, errMsg } from '../../api/client';
import LoadError from '../LoadError';
import { StaffNames } from '../StaffName';
import { RowsTable, num } from '../reportBlocks';
import { formatDate, formatMoney } from '../../utils/format';
import { businessToday } from '../../utils/today';
import type { AgencyTask } from '../../utils/agencyProfile';
import {
  COMMISSION_BASIS, TASKS_BASIS, commissionRecords, isServerFigure, recordHref, taskRecords,
  type CommissionEntry, type Figure, type RecordsAnswer, type RelRecord,
} from '../../utils/relationshipRecords';
import TaskQuickUpdate from '../task/TaskQuickUpdate';

export interface OpenFigure {
  figure: Figure;
  /** The card's label and number, for the title: "Units sold: 3". */
  label: string;
  value: string;
  /** The tab this figure used to open, still offered below the list. */
  tabLabel?: string;
  onTab?: () => void;
}

/**
 * The records behind one "History with us" figure, with what was written on each (owner, 15 Dec).
 *
 * Every card opens this. The rows come from the server for the figures it counts (read with the
 * figure's own conditions), and from the Tasks and Commission tabs' answers for the three the page
 * counts itself - so the list holds as many rows as the card says. A row about another seller's
 * customer is listed, named and dated, without a link or its words (the agency history's rule).
 */
export default function RelationshipRecordsDialog({ agencyId, open, tasks, onClose }: {
  agencyId: string;
  open: OpenFigure | null;
  /** The Tasks tab's own answer, which the task figures were counted from. */
  tasks: AgencyTask[] | null;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [answer, setAnswer] = useState<{ basis: string; total: number; truncated: boolean; rows: RelRecord[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const figure = open?.figure;

  const load = useCallback(() => {
    if (!figure) return () => {};
    let alive = true;
    setAnswer(null); setError('');
    if (figure === 'tasksDone' || figure === 'tasksPending') {
      const rows = taskRecords(tasks ?? [], figure, businessToday());
      setAnswer({ basis: TASKS_BASIS[figure], total: rows.length, truncated: false, rows });
      return () => {};
    }
    setLoading(true);
    const ask = isServerFigure(figure)
      ? api.get<RecordsAnswer>(`/agencies/${agencyId}/relationship/records`, { params: { figure } })
        .then((r) => ({ basis: r.data.basis, total: r.data.total, truncated: r.data.truncated, rows: r.data.rows ?? [] }))
      // the Commission tab's own request, which the figure is the sum of
      : api.get<CommissionEntry[]>(`/agencies/${agencyId}/commissions`)
        .then((r) => { const rows = commissionRecords(r.data ?? []); return { basis: COMMISSION_BASIS, total: rows.length, truncated: false, rows }; });
    ask.then((a) => { if (alive) setAnswer(a); })
      .catch((e) => { if (alive) setError(errMsg(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [agencyId, figure, tasks]);
  useEffect(() => load(), [load]);

  const rows = answer?.rows ?? [];
  const no = useMemo(() => new Map(rows.map((r, i) => [r, i + 1])), [rows]);
  const units = rows.reduce((n, r) => n + (r.units ?? 0), 0);
  const showUnits = figure === 'won' || figure === 'open';
  const showValue = showUnits || figure === 'commission';

  return (
    <Dialog open={!!open} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        {open ? `${open.label}: ${open.value}` : ''}
        <Typography variant="body2" color="text.secondary">
          {answer
            ? `${num(answer.total)} record${answer.total === 1 ? '' : 's'}${showUnits ? `, ${num(units)} unit${units === 1 ? '' : 's'}` : ''}`
            : 'Reading the records…'}
        </Typography>
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {answer?.basis && <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>What is counted: {answer.basis}</Typography>}
        {loading && <LinearProgress />}
        {error && <LoadError what="the records" error={error} compact onRetry={() => load()} />}
        {answer?.truncated && <Alert severity="info" sx={{ mb: 1 }}>Only the newest {num(rows.length)} of {num(answer.total)} are listed.</Alert>}
        {answer && (
          <RowsTable
            rows={rows}
            max={100}
            total={answer.total}
            empty="No records behind this figure."
            search={{ placeholder: 'Search these records', fields: (r) => [r.type, r.title, r.report, r.outcome, r.date, ...r.who.map((p) => p.name)] }}
            onRow={(r) => { const to = recordHref(r); if (to) navigate(to); }}
            cards={[5, 6]}
            cols={[
              { label: 'No.', w: '1px', align: 'right', render: (r) => <Typography variant="body2" color="text.secondary">{no.get(r)}</Typography> },
              { label: 'Date', render: (r) => <Box sx={{ whiteSpace: 'nowrap' }}>{r.date ? formatDate(r.date) : '—'}{r.time && <Typography variant="caption" color="text.secondary" component="div">{r.time}</Typography>}</Box> },
              { label: 'Who', render: (r) => <StaffNames people={r.who} /> },
              { label: 'Type', render: (r) => r.type },
              {
                label: 'What', render: (r) => (
                  <Box sx={{ maxWidth: 360 }}>
                    <Typography variant="body2" fontWeight={600}>{r.title}</Typography>
                    {r.outcome && <Typography variant="caption" color="text.secondary" component="div">{r.outcome}</Typography>}
                    {/* a task's row: its status is in the line above, and it is updated from here */}
                    {r.source === 'task' && <Box sx={{ mt: 0.5 }}><TaskQuickUpdate taskId={r.id} title={r.title} /></Box>}
                  </Box>
                ),
              },
              {
                label: 'Report', render: (r) => (
                  r.masked
                    ? <Chip size="small" variant="outlined" label={r.maskedLabel ?? "Another seller's customer"} />
                    : r.report
                      ? <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', maxWidth: 460 }}>{r.report}</Typography>
                      : <Typography variant="caption" color="text.disabled" sx={{ fontStyle: 'italic' }}>Nothing written</Typography>
                ),
              },
              ...(showUnits ? [{ label: 'Units', align: 'right' as const, render: (r: RelRecord) => num(r.units ?? 1) }] : []),
              ...(showValue ? [{ label: 'Value', align: 'right' as const, render: (r: RelRecord) => (r.value ? formatMoney(r.value) : '—') }] : []),
            ]}
          />
        )}
      </DialogContent>
      <DialogActions>
        {open?.onTab && open.tabLabel && (
          <Button onClick={() => { open.onTab?.(); onClose(); }}>Show on the {open.tabLabel} tab</Button>
        )}
        <Button variant="contained" onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
