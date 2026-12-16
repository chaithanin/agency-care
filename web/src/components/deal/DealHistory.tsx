import { useState } from 'react';
import { Alert, Avatar, Box, Button, Dialog, IconButton, Paper, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { formatDate, formatDateTime } from '../../utils/format';
import { initialsOf } from '../PersonChip';
import SearchField from '../SearchField';
import StaffName from '../StaffName';
import WrittenReport from '../WrittenReport';
import PhotoStrip from '../PhotoStrip';
import { AuthPhoto } from '../LeadPhotosTab';
import { HISTORY_SHOWS, findActivity, lastReportOf, type ActivityEntry, type DealActivityData, type HistoryShow } from './dealActivity';

const FEW = 8;
const EDGE: Record<ActivityEntry['type'], string> = { report: '#2563EB', stage: '#7C3AED', change: '#9CA3AF', record: '#0891B2', edits: '#D1D5DB' };

/**
 * What the sellers wrote about this deal and everything that happened to it, directly under its key
 * facts (owner, 2026-12-08: "need to show more upper in the page of the interface and bigger text").
 * The last report in full, then the history in plain words with a search. `unreported` are visits that
 * took place and were never written up: without them a deal only looks quiet.
 */
export default function DealHistory({ activity, unreported = 0 }: { activity: DealActivityData; unreported?: number }) {
  const [query, setQuery] = useState('');
  const [show, setShow] = useState<HistoryShow>('all');
  const [all, setAll] = useState(false);
  const last = lastReportOf(activity.entries);
  const found = findActivity(activity.entries, query, show);
  const searching = !!query.trim() || show !== 'all';
  const rows = all || searching ? found : found.slice(0, FEW);
  const visits = `${unreported} visit${unreported === 1 ? '' : 's'}`;

  return (
    <Box sx={{ mb: 3 }}>
      <Typography component="h3" sx={{ fontSize: 20, fontWeight: 800, mb: 1 }}>Last report</Typography>
      {last ? (
        <Paper variant="outlined" sx={{ p: 2, borderLeft: `6px solid ${EDGE.report}`, borderRadius: 1.5 }}>
          <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 1 }}>
            <StaffName name={last.byName ?? 'Unknown'} userId={last.byId} photoUrl={last.byPhoto} size={48} variant="body1" bold sub={formatDateTime(last.at)} />
            <Typography sx={{ fontSize: 16, fontWeight: 700 }} color="text.secondary">{last.title}</Typography>
          </Stack>
          <WrittenReport text={last.text} lines={12} fontSize={18} />
        </Paper>
      ) : (
        <Typography variant="body1" color="text.secondary">{unreported > 0 ? `No report written yet. ${visits} recorded with nothing written.` : 'No report written yet.'}</Typography>
      )}
      {last && unreported > 0 && <Typography variant="body1" sx={{ mt: 1, color: (th) => (th.palette.mode === 'dark' ? '#FDBA74' : '#9A3412'), fontWeight: 700 }}>{visits} with nothing written up</Typography>}

      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 3, mb: 1.5 }}>
        <Typography component="h3" sx={{ fontSize: 20, fontWeight: 800 }}>History ({activity.entries.length}{activity.cut ? '+' : ''})</Typography>
        <SearchField value={query} onChange={setQuery} placeholder="Search the history" width="min(240px, 100%)" />
        <ToggleButtonGroup exclusive size="small" value={show} onChange={(_, v) => v && setShow(v)} aria-label="Show in the history">
          {HISTORY_SHOWS.map((s) => (
            <ToggleButton key={s.key} value={s.key} sx={{ textTransform: 'none', fontSize: 15, fontWeight: 700, px: 1.5 }}>{s.key === 'reports' ? `Reports (${activity.reports})` : s.label}</ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Stack>
      {activity.missing.length > 0 && <Alert severity="warning" sx={{ mb: 1.5, fontSize: 16 }}>Some of the history could not be read: {activity.missing.join(', ')}. Close the deal and open it again to retry.</Alert>}
      {activity.cut && <Alert severity="info" sx={{ mb: 1.5, fontSize: 16 }}>This deal has a long history. The oldest entries are not shown here.</Alert>}

      <Stack spacing={1.25}>
        {rows.map((e) => <HistoryEntryRow key={e.id} e={e} query={query} above={e.id === last?.id && !searching} />)}
        {activity.entries.length === 0 && <Typography variant="body1" color="text.secondary">Nothing has happened on this deal yet.</Typography>}
        {activity.entries.length > 0 && rows.length === 0 && (
          <Typography variant="body1" color="text.secondary">
            Nothing here matches. <Button size="small" onClick={() => { setQuery(''); setShow('all'); }} sx={{ textTransform: 'none', fontWeight: 700 }}>Show everything</Button>
          </Typography>
        )}
        {!searching && found.length > FEW && (
          <Button variant="outlined" onClick={() => setAll((v) => !v)} sx={{ alignSelf: 'flex-start', textTransform: 'none', fontSize: 16, fontWeight: 700 }}>{all ? 'Show less' : `Show all ${found.length}`}</Button>
        )}
      </Stack>
    </Box>
  );
}

/** A customer's photo: private, so fetched with the viewer's login; opens larger on a tap. */
function PrivatePhoto({ recordId }: { recordId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Box sx={{ width: 120, height: 90, my: 0.5, borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
        <AuthPhoto recordId={recordId} onClick={() => setOpen(true)} />
      </Box>
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="lg">
        <Box sx={{ position: 'relative', bgcolor: 'background.paper' }}>
          <IconButton aria-label="Close" onClick={() => setOpen(false)} sx={{ position: 'absolute', top: 4, right: 4, zIndex: 1, bgcolor: 'rgba(0,0,0,0.4)', color: '#fff' }}><CloseRoundedIcon /></IconButton>
          {open && <AuthPhoto large recordId={recordId} style={{ objectFit: 'contain', maxWidth: '90vw', maxHeight: '85vh', width: 'auto', height: 'auto', cursor: 'default' }} />}
        </Box>
      </Dialog>
    </>
  );
}

/** One thing that happened. `above`: the last report, whose words are already in full over the history. */
export function HistoryEntryRow({ e, query, above }: { e: ActivityEntry; query: string; above: boolean }) {
  const quiet = e.type === 'edits';
  return (
    <Stack direction="row" spacing={1.5} sx={{ pl: 1.5, py: 0.5, borderLeft: `4px solid ${EDGE[e.type]}` }}>
      {e.byName
        ? <StaffName name={e.byName} userId={e.byId} photoUrl={e.byPhoto} size={quiet ? 28 : 40} dense />
        : <Avatar alt="" sx={{ width: 40, height: 40, fontSize: 16, bgcolor: 'grey.300', color: 'grey.800' }}>{initialsOf('?')}</Avatar>}
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{ fontSize: quiet ? 15 : 17, fontWeight: quiet ? 400 : 700, lineHeight: 1.35, overflowWrap: 'anywhere' }} color={quiet ? 'text.secondary' : 'text.primary'}>{e.title}</Typography>
        {e.lines.map((l, i) => <Typography key={i} variant="body1" sx={{ overflowWrap: 'anywhere' }}>{l}</Typography>)}
        {/* the photos themselves, not their file names (owner, 2026-12-10, 59.jpg) */}
        {!!e.photos?.length && <Box sx={{ my: 0.5 }}><PhotoStrip photos={e.photos} size={88} limit={6} label={e.title} wrap /></Box>}
        {e.photoRecordId && <PrivatePhoto recordId={e.photoRecordId} />}
        {above ? <Typography variant="body2" color="text.secondary">This is the last report, shown above.</Typography>
          : e.text && <Box sx={{ my: 0.25 }}><WrittenReport text={e.text} lines={5} query={query} fontSize={16} /></Box>}
        <Typography variant="body2" color="text.secondary">
          {e.byName ?? 'The system'}, {formatDateTime(e.at)}{e.since ? ` (the first on ${formatDate(e.since)})` : ''}
        </Typography>
      </Box>
    </Stack>
  );
}
