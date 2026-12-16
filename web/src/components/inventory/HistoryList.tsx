import { useCallback, useEffect, useState } from 'react';
import { Box, Chip, CircularProgress, Stack, Typography } from '@mui/material';
import { errMsg } from '../../api/client';
import type { HistoryRow } from '../../api/materialsInventory';
import LoadError from '../LoadError';
import { formatDateTime } from '../../utils/format';

/** The history of an item or an asset (#34: "history"): every change and, for an item, every stock movement. */
export default function HistoryList({ load }: { load: () => Promise<HistoryRow[]> }) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [err, setErr] = useState('');
  const run = useCallback(() => {
    setErr('');
    load().then(setRows).catch((e) => { setRows([]); setErr(errMsg(e)); });
    // `load` is a new arrow on each render of the parent: read it once, when the panel opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(run, [run]);
  if (err) return <LoadError compact what="the history" error={err} onRetry={run} />;
  if (!rows) return <CircularProgress size={22} />;
  if (!rows.length) return <Typography variant="body2" color="text.secondary">Nothing recorded yet.</Typography>;
  return (
    <Stack spacing={1}>
      {rows.map((r) => (
        <Box key={`${r.kind}-${r.id}`} sx={{ borderLeft: 3, borderColor: r.kind === 'move' ? 'info.main' : 'primary.main', pl: 1.5 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="caption" color="text.secondary">{formatDateTime(r.at)}</Typography>
            <Chip size="small" label={r.kind === 'move' ? 'Stock' : 'Change'} sx={{ height: 18, fontSize: 10 }} />
            {r.by && <Typography variant="caption" fontWeight={600}>{r.by}</Typography>}
          </Stack>
          <Typography variant="body2">{r.text}</Typography>
        </Box>
      ))}
    </Stack>
  );
}
