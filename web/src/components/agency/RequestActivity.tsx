import { useEffect, useState, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Box, Button, Chip, Divider, Drawer, Grid, IconButton, LinearProgress, Stack, Tooltip, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import { errMsg } from '../../api/client';
import { agencyRequestsApi, type RequestActivity, type UnifiedKind, type UnifiedRequest } from '../../api/agencyRequests';
import { UNIFIED_KIND_LABEL, contactText, stageColor, telHref, workPathFor } from '../../utils/agencyRequests';
import { agoText, bangkokDateTime } from '../../utils/activityHistory';
import LoadError from '../LoadError';
import StaffName from '../StaffName';
import { AgeCell, AnswerCell, AskedByCell, UrgencyCell } from './RequestCells';

/**
 * One request's activity record - the same for every kind (owner, 2026-12-10: "opening one shows
 * the same activity record: a timeline of who did what and when"). The facts the list shows (who
 * asked, who must answer, age, urgency, stage) and then every step, oldest first, from the
 * request's own trail and the audit log, put together on the server (GET /agency-requests/:kind/:id/activity).
 */

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Grid item xs={6}>
      <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
      <Box sx={{ minHeight: 24, display: 'flex', alignItems: 'center' }}>{children}</Box>
    </Grid>
  );
}

/**
 * Who asked, who must answer, how long, how urgent - and (2026-12-15) when it was opened, who to
 * contact about it and what the requester wrote.
 */
export function RequestFacts({ r }: { r: UnifiedRequest }) {
  const phone = r.contactPhone ? telHref(r.contactPhone) : null;
  return (
    <Grid container spacing={1.25}>
      <Fact label="Asked by"><AskedByCell person={r.askedBy} /></Fact>
      <Fact label={r.open ? 'Must answer' : 'Answered by'}><AnswerCell r={r} /></Fact>
      <Fact label={r.open ? 'Waiting' : 'Took'}><AgeCell r={r} /></Fact>
      <Fact label="Urgency">
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
          <UrgencyCell r={r} />
          {r.urgency && <Typography variant="caption" color="text.secondary" sx={{ minWidth: 0 }}>{r.urgencyWhy}</Typography>}
        </Stack>
      </Fact>
      <Fact label="Opened"><Typography variant="body2">{bangkokDateTime(r.createdAt)}</Typography></Fact>
      {contactText(r) && (
        <Fact label={r.contactFrom === 'agency' ? 'Contact (from the agency record)' : 'Contact'}>
          <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>
            {r.contactName}{r.contactName && r.contactPhone ? ' · ' : ''}
            {r.contactPhone && (phone ? <a href={phone}>{r.contactPhone}</a> : r.contactPhone)}
          </Typography>
        </Fact>
      )}
      {r.details && (
        <Grid item xs={12}>
          <Typography variant="caption" color="text.secondary" display="block">Details</Typography>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{r.details}</Typography>
        </Grid>
      )}
    </Grid>
  );
}

/** The steps, oldest first. */
export function ActivityTimeline({ entries }: { entries: RequestActivity['entries'] }) {
  if (!entries.length) return <Typography variant="body2" color="text.secondary">Nothing recorded yet.</Typography>;
  return (
    <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {entries.map((e, i) => (
        <Box component="li" key={i} sx={{ display: 'flex', gap: 1.25, pb: 1.25, position: 'relative' }}>
          {/* the line joining the steps */}
          <Box sx={{ width: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', pt: 0.75 }}>
            <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: e.source === 'comment' ? 'info.main' : 'primary.main', flexShrink: 0 }} />
            {i < entries.length - 1 && <Box sx={{ width: 2, flex: 1, bgcolor: 'divider', mt: 0.5 }} />}
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Stack direction="row" alignItems="center" spacing={1}>
              {e.actor
                ? <StaffName name={e.actor.name} userId={e.actor.userId} employeeId={e.actor.employeeId} bold size={20} />
                : <Typography variant="body2" fontWeight={700}>System</Typography>}
              <Box sx={{ flex: 1 }} />
              {e.at
                ? <Tooltip title={bangkokDateTime(e.at)}><Typography variant="caption" color="text.secondary" noWrap>{agoText(e.at)}</Typography></Tooltip>
                : <Typography variant="caption" color="text.disabled" noWrap>time not recorded</Typography>}
            </Stack>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{e.text}</Typography>
            {e.at && <Typography variant="caption" color="text.secondary">{bangkokDateTime(e.at)}</Typography>}
          </Box>
        </Box>
      ))}
    </Box>
  );
}

/** Load one request's activity. `refreshKey` reloads it after the request changed. */
export function useRequestActivity(kind: UnifiedKind | null, id: string | null, refreshKey: unknown = 0) {
  const key = kind && id ? `${kind}:${id}` : '';
  // kept with the request it belongs to, so another row never shows the last one's record while it loads
  const [got, setGot] = useState<{ key: string; data: RequestActivity } | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!kind || !id) { setGot(null); setError(''); return; }
    let alive = true;
    setError('');
    agencyRequestsApi.activity(kind, id)
      .then((d) => { if (alive) setGot({ key: `${kind}:${id}`, data: d }); })
      .catch((e) => { if (alive) { setGot(null); setError(errMsg(e)); } });
    return () => { alive = false; };
  }, [kind, id, refreshKey, retry]);
  const data = got && got.key === key ? got.data : null;
  return { data, error, loading: !!key && !data && !error, retry: () => setRetry((n) => n + 1) };
}

/**
 * The activity section of a request's own dialog (Advertising Support, Marketing Materials): the
 * same facts and timeline the combined list opens, under the request's details.
 */
export function RequestActivitySection({ kind, id, refreshKey }: { kind: UnifiedKind; id: string; refreshKey?: unknown }) {
  const { data, error, loading, retry } = useRequestActivity(kind, id, refreshKey);
  return (
    <Box>
      {loading && <LinearProgress sx={{ my: 1 }} />}
      {error && <LoadError what="the activity" error={error} compact onRetry={retry} />}
      {data && (
        <Stack spacing={1.5}>
          <RequestFacts r={data.request} />
          <ActivityTimeline entries={data.entries} />
        </Stack>
      )}
    </Box>
  );
}

/**
 * A row of the combined list, opened: its facts, its timeline, and the way to where it is worked
 * on. The actions stay there - approve and send back on the approvals tab, the stage buttons on the
 * request's own dialog - so this never offers a button that page would not.
 */
export function RequestActivityDrawer({ target, onClose, onLeave, actions }: {
  target: Pick<UnifiedRequest, 'kind' | 'id'> | null;
  onClose: () => void;
  /**
   * Closes it where it is, for a link that leaves the page: a box opened as a step of the history
   * (usePageState's `step`) would otherwise step Back in the same click and undo the link. The
   * caller passes its third setter, e.g. `onLeave={() => setOpenedHere(null)}`.
   */
  onLeave?: () => void;
  /** Extra buttons for this kind, e.g. Approve / Send back on an agency waiting for approval. */
  actions?: (r: UnifiedRequest) => ReactNode;
}) {
  const { data, error, loading, retry } = useRequestActivity(target?.kind ?? null, target?.id ?? null);
  const r = data?.request;
  return (
    <Drawer anchor="right" open={!!target} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 480 }, display: 'flex', flexDirection: 'column' } }}>
      <Stack direction="row" alignItems="flex-start" spacing={1} sx={{ p: 2, pb: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
            {target && <Chip size="small" variant="outlined" label={UNIFIED_KIND_LABEL[target.kind]} />}
            {r?.typeName && <Chip size="small" variant="outlined" color="primary" label={r.typeName} />}
            {r && <Chip size="small" color={stageColor(r)} label={r.stageLabel} />}
            {r?.historyMatch && <Chip size="small" variant="outlined" color="info" label="Found in its history" />}
          </Stack>
          <Typography variant="h6" fontWeight={800} sx={{ mt: 0.5, wordBreak: 'break-word' }}>
            {r ? (r.requestNo ? `${r.requestNo} · ${r.what || r.agencyName}` : r.what || r.agencyName) : 'Request'}
          </Typography>
          {r?.agencyName && (
            <Typography variant="body2" color="text.secondary">{r.agencyName}{r.agencyCode && r.kind !== 'approval' ? ` (${r.agencyCode})` : ''}</Typography>
          )}
        </Box>
        <IconButton aria-label="Close" onClick={onClose}><CloseRoundedIcon /></IconButton>
      </Stack>
      <Divider />
      {loading && <LinearProgress />}
      <Box sx={{ overflowY: 'auto', p: 2, flex: 1 }}>
        {error && <LoadError what="the activity" error={error} compact onRetry={retry} />}
        {r && data && (
          <Stack spacing={2}>
            <RequestFacts r={r} />
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {actions?.(r)}
              {r.canOpen ? (
                <Button size="small" variant="outlined" endIcon={<OpenInNewRoundedIcon />} component={RouterLink} to={workPathFor(r)} onClick={onLeave ?? onClose}>
                  {r.kind === 'approval' ? 'Open the agency approvals' : r.kind === 'team' ? 'Open on Team Requests' : 'Open the request'}
                </Button>
              ) : (
                <Typography variant="caption" color="text.secondary">
                  Only the people working on it can open the request itself. Its history is here.
                </Typography>
              )}
              {r.kind === 'approval' && r.canOpen && (
                <Button size="small" component={RouterLink} to={r.path} onClick={onLeave ?? onClose}>Agency profile</Button>
              )}
            </Stack>
            <Divider textAlign="left"><Typography variant="caption" color="text.secondary">Activity · oldest first · times in Bangkok</Typography></Divider>
            <ActivityTimeline entries={data.entries} />
          </Stack>
        )}
      </Box>
    </Drawer>
  );
}
