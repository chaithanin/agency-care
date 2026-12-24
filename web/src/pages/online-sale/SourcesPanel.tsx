import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Chip, Collapse, Paper, Stack, Typography } from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { formatDateTime } from '../../utils/format';
import { ago } from './onlineLeads';
import { usePageState } from '../../hooks/usePageState';

/**
 * Where the leads come from, and how fresh each source is (2026-12-08). "Data is not synced" could not
 * be told from "nobody wrote today": nothing said when a source was last read or last sent something.
 * A problem is always written out; the rest opens on a click.
 */
interface Source {
  key: string; label: string; state: 'ok' | 'warning' | 'error' | 'off'; checkedAt: string | null; deliveredAt: string | null;
  leads7: number | null; messages7: number | null; note: string; problem: string | null;
}
const STATE: Record<Source['state'], { color: 'success' | 'warning' | 'error' | 'default'; word: string }> = {
  ok: { color: 'success', word: 'Working' }, warning: { color: 'warning', word: 'Look at this' }, error: { color: 'error', word: 'Not working' }, off: { color: 'default', word: 'Off' },
};
const count = (v: number | null, one: string) => (v === null ? `${one}s could not be counted` : `${v.toLocaleString('en-US')} new ${v === 1 ? one : `${one}s`}`);

export default function SourcesPanel({ startOpen = false }: { startOpen?: boolean }) {
  const [data, setData] = useState<{ sources: Source[]; incomplete: boolean; missing: string[] } | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = usePageState('sources.open', startOpen);
  const load = useCallback(() => {
    setError('');
    api.get('/online-sale/sources').then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(load, [load]);

  if (error) return <LoadError compact what="when each source was last read" error={error} onRetry={load} />;
  if (!data) return null;
  const troubled = data.sources.filter((s) => s.problem && s.state !== 'off');
  return (
    <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
      <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
        <Typography variant="body1" fontWeight={700}>Where they come from</Typography>
        {data.sources.map((s) => (
          // on a phone only what needs attention; the rest is in Details
          <Chip key={s.key} size="small" variant="outlined" color={STATE[s.state].color} sx={{ display: { xs: troubled.includes(s) ? 'inline-flex' : 'none', sm: 'inline-flex' } }}
            label={`${s.label}: ${s.state === 'off' ? 'off' : s.deliveredAt ? `last ${ago(s.deliveredAt)}` : 'nothing yet'}`} />
        ))}
        <Box sx={{ flex: 1 }} />
        <Button size="small" onClick={() => setOpen((o) => !o)} aria-expanded={open} endIcon={<ExpandMoreRoundedIcon sx={{ transform: open ? 'rotate(180deg)' : 'none' }} />}>
          {open ? 'Hide' : 'Details'}
        </Button>
      </Stack>
      {!open && troubled.map((s) => <Typography key={s.key} variant="body2" color={s.state === 'error' ? 'error.main' : 'warning.dark'} sx={{ mt: 0.75 }}><b>{s.label}.</b> {s.problem}</Typography>)}
      {data.incomplete && <Typography variant="body2" color="warning.dark" sx={{ mt: 0.75 }}>Could not be read just now: {data.missing.join(', ')}.</Typography>}
      <Collapse in={open} unmountOnExit>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(3, 1fr)' }, gap: 1.5, mt: 1.5 }}>
          {data.sources.map((s) => (
            <Box key={s.key} sx={{ borderTop: 1, borderColor: 'divider', pt: 1, minWidth: 0 }}>
              <Stack direction="row" alignItems="center" gap={1}>
                <Typography variant="body1" fontWeight={700}>{s.label}</Typography>
                <Chip size="small" color={STATE[s.state].color} label={STATE[s.state].word} />
              </Stack>
              {s.problem && <Typography variant="body2" color={s.state === 'error' ? 'error.main' : 'text.primary'} sx={{ overflowWrap: 'anywhere' }}>{s.problem}</Typography>}
              <Typography variant="body2">Last one came: {s.deliveredAt ? `${formatDateTime(s.deliveredAt)} (${ago(s.deliveredAt)})` : 'nothing yet'}</Typography>
              {s.checkedAt && <Typography variant="body2">Last read: {formatDateTime(s.checkedAt)} ({ago(s.checkedAt)})</Typography>}
              <Typography variant="body2">7 days: {count(s.leads7, 'lead')}, {count(s.messages7, 'message contact')}</Typography>
              <Typography variant="body2" color="text.secondary">{s.note}</Typography>
            </Box>
          ))}
        </Box>
      </Collapse>
    </Paper>
  );
}
