import { forwardRef, useState } from 'react';
import {
  Box, Paper, Typography, Table, TableHead, TableRow, TableCell, TableBody, TableSortLabel, LinearProgress, Chip, Tooltip,
  ToggleButton, ToggleButtonGroup, IconButton, Stack,
} from '@mui/material';
import LeaderboardRoundedIcon from '@mui/icons-material/LeaderboardRounded';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { PERIOD_KINDS, byPerson, fmtTalk, minutesOf, type CallGroup, type PeriodKind, type PersonSort } from '../utils/callStats';

/**
 * "Who calls the most" (owner, 2026-11-19): every person / device in the date range, with how many
 * calls, outbound / inbound / missed, and the talk time in minutes. Counted from the server's groups,
 * so it covers every call in the range, not the newest 5,000 the list shows. A row filters the list
 * to that person; clicking it again clears the filter.
 */
interface Props {
  groups: CallGroup[];
  selected: string;
  onPick: (person: string) => void;
  sort: PersonSort;
  onSort: (s: PersonSort) => void;
  loading?: boolean;
  error?: string;
  /** The period shown (owner, 2026-11-19: day / week / month / year). 'custom' = From / To typed by hand. */
  period: { kind: PeriodKind | 'custom'; label: string; canPrev: boolean; canNext: boolean };
  onPeriodKind: (k: PeriodKind) => void;
  onPeriodShift: (dir: -1 | 1) => void;
}

const COLUMNS: { key: PersonSort; label: string; hint: string }[] = [
  { key: 'calls', label: 'Calls', hint: 'Every call, in and out' },
  { key: 'outbound', label: 'Outbound', hint: 'Calls this person made' },
  { key: 'inbound', label: 'Inbound', hint: 'Calls this person received' },
  { key: 'missed', label: 'Missed / rejected', hint: 'Missed, rejected or failed' },
  { key: 'talkSec', label: 'Talk time (min)', hint: 'Total minutes on the phone' },
];

const CallStatsPanel = forwardRef<HTMLDivElement, Props>(function CallStatsPanel(
  { groups, selected, onPick, sort, onSort, loading, error, period, onPeriodKind, onPeriodShift }, ref,
) {
  const [showAll, setShowAll] = useState(false);
  const rows = byPerson(groups, sort);
  const top = rows[0]?.[sort] || 1;
  const shown = showAll ? rows : rows.slice(0, 10);

  return (
    <Paper ref={ref} variant="outlined" sx={{ mb: 2, overflowX: 'auto' }}>
      <Box sx={{ px: 2, pt: 1.5, pb: 1, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <LeaderboardRoundedIcon fontSize="small" color="primary" />
        <Typography variant="subtitle1" fontWeight={800}>Call statistics - who calls the most</Typography>
        <Box flexGrow={1} />
        <ToggleButtonGroup size="small" exclusive value={period.kind === 'custom' ? null : period.kind}
          onChange={(_, k: PeriodKind | null) => { if (k) onPeriodKind(k); }} aria-label="Statistics period">
          {PERIOD_KINDS.map((p) => <ToggleButton key={p.kind} value={p.kind} sx={{ px: 1.5, py: 0.25, textTransform: 'none' }}>{p.label}</ToggleButton>)}
        </ToggleButtonGroup>
      </Box>
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ px: 2, pb: 1 }}>
        {period.kind !== 'all' && period.kind !== 'custom' && (
          <IconButton size="small" aria-label="Previous period" disabled={!period.canPrev} onClick={() => onPeriodShift(-1)}>
            <ChevronLeftRoundedIcon fontSize="small" />
          </IconButton>
        )}
        <Typography variant="subtitle2" fontWeight={700} sx={{ minWidth: 150, textAlign: 'center' }} aria-live="polite">{period.label}</Typography>
        {period.kind !== 'all' && period.kind !== 'custom' && (
          <IconButton size="small" aria-label="Next period" disabled={!period.canNext} onClick={() => onPeriodShift(1)}>
            <ChevronRightRoundedIcon fontSize="small" />
          </IconButton>
        )}
        <Box flexGrow={1} />
        <Typography variant="caption" color="text.secondary">
          {rows.length} {rows.length === 1 ? 'person' : 'people'} · click a name to filter the list
        </Typography>
      </Stack>
      {loading && <LinearProgress />}
      {error ? (
        <Typography color="error" variant="body2" sx={{ px: 2, pb: 1.5 }}>Call statistics could not be loaded: {error}</Typography>
      ) : !loading && rows.length === 0 ? (
        <Typography color="text.secondary" variant="body2" sx={{ px: 2, pb: 1.5 }}>No calls in {period.kind === 'custom' || period.kind === 'all' ? 'this range' : period.label}.</Typography>
      ) : (
        <Table size="small" sx={{ minWidth: 760 }}>
          <TableHead>
            <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              <TableCell sx={{ width: 40 }}>#</TableCell>
              <TableCell>Person / Device</TableCell>
              {COLUMNS.map((c) => (
                <TableCell key={c.key} align="right">
                  <Tooltip title={c.hint}>
                    <TableSortLabel active={sort === c.key} direction="desc" onClick={() => onSort(c.key)}>{c.label}</TableSortLabel>
                  </Tooltip>
                </TableCell>
              ))}
              <TableCell align="right">Avg per call</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.map((r, i) => {
              const on = selected === r.person;
              return (
                <TableRow key={r.person} hover selected={on} sx={{ cursor: 'pointer' }} onClick={() => onPick(on ? '' : r.person)}>
                  <TableCell sx={{ color: 'text.secondary' }}>{i + 1}</TableCell>
                  <TableCell sx={{ minWidth: 200 }}>
                    <Typography variant="body2" fontWeight={on ? 800 : 600}>{r.person}</Typography>
                    <LinearProgress variant="determinate" value={Math.round((r[sort] / top) * 100)}
                      sx={{ height: 4, borderRadius: 2, mt: 0.5, maxWidth: 220 }} aria-label={`${r.person} share`} />
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{r.calls.toLocaleString()}</TableCell>
                  <TableCell align="right">{r.outbound.toLocaleString()}</TableCell>
                  <TableCell align="right">{r.inbound.toLocaleString()}</TableCell>
                  <TableCell align="right" sx={{ color: r.missed ? 'error.main' : undefined }}>{r.missed.toLocaleString()}</TableCell>
                  <TableCell align="right">
                    <Typography variant="body2" fontWeight={700} component="span">{minutesOf(r.talkSec).toLocaleString()}</Typography>
                    <Typography variant="caption" color="text.secondary" component="span"> ({fmtTalk(r.talkSec)})</Typography>
                  </TableCell>
                  <TableCell align="right" sx={{ color: 'text.secondary' }}>{fmtTalk(r.avgSec)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {rows.length > 10 && (
        <Box sx={{ px: 2, py: 1 }}>
          <Chip size="small" clickable variant="outlined" onClick={() => setShowAll((v) => !v)}
            label={showAll ? 'Show the top 10' : `Show all ${rows.length}`} />
        </Box>
      )}
    </Paper>
  );
});

export default CallStatsPanel;
