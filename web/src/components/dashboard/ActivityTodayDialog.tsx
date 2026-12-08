import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, ButtonBase, Typography } from '@mui/material';
import { api, errMsg } from '../../api/client';
import { ACTIVITY_LINES, countActivities, type ActivityKind, type ActivityNumbers } from '../../utils/activityToday';
import ActivityPlanTable, { type ActivityPlanRow } from '../ActivityPlanTable';
import ListDialog from './ListDialog';

type Row = ActivityPlanRow & { kind: ActivityKind; officeVisitId?: string | null };

/**
 * Total Salespeople Activity Today (2026-12-08: "if we click the data it will open the data, so we can
 * see the report of the seller, we can search also"). The numbers are buttons over the list: each
 * shows its own records, and the first all of them. Once the list is there the numbers are counted
 * from it, and `onCounted` gives them to the tile on the page, so the three cannot differ.
 */
export default function ActivityTodayDialog({ open, figures, query, onClose, onCounted, onOpenPlan }: {
  open: boolean;
  /** What the tile says until the list is read. */
  figures: ActivityNumbers;
  /** The Dashboard's team and seller, as a query string. */
  query: string;
  onClose: () => void;
  onCounted: (n: ActivityNumbers) => void;
  onOpenPlan: (planId: string) => void;
}) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [kind, setKind] = useState<ActivityKind | ''>('');

  useEffect(() => { if (open) setKind(''); }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    let current = true; // a slow answer must not land under another seller's numbers
    setRows(null); setError('');
    api.get<Row[]>(`/dashboard/activity-today?${query}`)
      .then((r) => { if (current) { setRows(r.data); onCounted(countActivities(r.data)); } })
      .catch((e) => { if (current) setError(errMsg(e)); });
    return () => { current = false; };
  }, [open, query, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const n = rows ? countActivities(rows) : figures;
  const shown = (rows ?? []).filter((r) => !kind || r.kind === kind);
  const openRow = (r: ActivityPlanRow) => {
    const x = r as Row;
    if (x.officeVisitId) navigate(`/office-visits?open=${x.officeVisitId}`);
    else if (x.planId) onOpenPlan(x.planId);
  };
  const tile = (key: ActivityKind | '', label: string, value: number, hint: string) => (
    <ButtonBase key={label} onClick={() => setKind(key)} aria-pressed={kind === key} aria-label={`Show ${label}: ${value}`}
      sx={{
        display: 'block', textAlign: 'left', px: 1.5, py: 1, borderRadius: 1.5, border: '1px solid',
        borderColor: kind === key ? 'primary.main' : 'divider', bgcolor: kind === key ? 'action.selected' : 'transparent', '&:hover': { borderColor: 'primary.main' },
      }}>
      <Typography variant="h5" component="span" fontWeight={800} sx={{ color: 'success.main' }}>{value}</Typography>
      <Typography variant="body2" fontWeight={700}>{label}</Typography>
      <Typography variant="body2" color="text.secondary">{hint}</Typography>
    </ButtonBase>
  );

  return (
    <ListDialog open={open} onClose={onClose} title="Total Salespeople Activity Today" count={n.total} what="today's activities"
      note="Click a number to see its records. Click a record to read the whole report." loading={!rows && !error} error={error} onRetry={() => setAttempt((a) => a + 1)}>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(5, minmax(0, 1fr))' }, gap: 1, mb: 2 }}>
        {tile('', 'All activities', n.total, 'Everything below')}
        {ACTIVITY_LINES.map((l) => tile(l.kind, l.label, l.of(n), l.hint))}
      </Box>
      {rows && (
        // a new kind starts with its own search and filters
        <ActivityPlanTable key={kind || 'all'} rows={shown} showSeller onOpen={openRow} opens={(r) => !!(r.planId || (r as Row).officeVisitId)} empty="Nothing recorded yet today" />
      )}
    </ListDialog>
  );
}
