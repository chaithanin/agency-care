import { type ReactNode, useEffect, useState } from 'react';
import { Alert, Box, Chip, LinearProgress, Stack, Typography } from '@mui/material';
import { errMsg } from '../api/client';
import { OfficeVisit, nextPlanStatusLabel, officeVisitsApi } from '../api/officeVisits';
import { formatDate, formatDateTime } from '../utils/format';
import LoadError from './LoadError';
import StaffName from './StaffName';

/** One labelled line of the report; nothing when it is empty. */
function Line({ label, children }: { label: string; children?: ReactNode }) {
  if (children == null || children === '' || children === false) return null;
  return (
    <>
      <Typography variant="caption" color="text.secondary" sx={{ pt: '2px' }}>{label}</Typography>
      <Typography variant="body2" component="div" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{children}</Typography>
    </>
  );
}

/**
 * The visit report of an arrived appointment, inside its box (owner, 2026-12-30: "when we click it need
 * to show us the data information and if report have how report also clear and smart view").
 *
 * An arrival creates an office visit and its salesperson completes the report on My Day. The box used
 * to say only "report completed"; this shows what it says. It is read from the visit itself
 * (GET /office-visits/:id), so the visit page's rule decides who may read it — the people on the
 * visit, managers, Agency Support Manager and Businessman — and anybody else is told so, not shown it.
 */
export default function AppointmentVisitReport({ visitId }: { visitId: string }) {
  const [v, setV] = useState<OfficeVisit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const [again, setAgain] = useState(0);

  useEffect(() => {
    let live = true;
    setV(null); setError(null); setRefused(false);
    officeVisitsApi.get(visitId)
      .then((d) => { if (live) setV(d); })
      .catch((e) => {
        if (!live) return;
        const status = (e as { response?: { status?: number } })?.response?.status;
        if (status === 403) setRefused(true); else setError(errMsg(e));
      });
    return () => { live = false; };
  }, [visitId, again]);

  if (refused) {
    return <Typography variant="body2" color="text.secondary">Only the salespeople on this visit and managers can read its report.</Typography>;
  }
  if (error) return <LoadError compact what="the visit report" error={error} onRetry={() => setAgain((n) => n + 1)} />;
  if (!v) return <LinearProgress aria-label="Loading the visit report" />;

  const done = v.status === 'completed';
  const topics = v.discussionTopics?.length ? v.discussionTopics.join(', ') : v.note;
  const next = [
    v.nextAction,
    v.nextVisitDate ? `${formatDate(v.nextVisitDate)}${v.nextVisitTime ? ` ${v.nextVisitTime}` : ''}` : null,
    v.nextPlanStatus ? nextPlanStatusLabel(v.nextPlanStatus) : null,
  ].filter(Boolean).join(' · ');
  const empty = !topics?.trim() && !v.result?.trim() && !next && !(v.photos?.length);

  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Chip size="small" label={done ? '✓ Report done' : 'Report waiting'} color={done ? 'success' : 'warning'} variant="outlined" sx={{ fontWeight: 700 }} />
        <Typography variant="caption" color="text.secondary">{v.visitNo} · {formatDateTime(v.visitAt)}</Typography>
      </Stack>
      {empty ? (
        <Alert severity={done ? 'info' : 'warning'} sx={{ py: 0.25 }}>
          {done ? 'The report was completed with nothing written in it.' : 'Nothing written yet: the salesperson completes this report on My Day.'}
        </Alert>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(84px, auto) 1fr', columnGap: 1.5, rowGap: 0.75 }}>
          <Line label="Talked about">{topics?.trim()}</Line>
          <Line label="Notes">{v.discussionTopics?.length ? v.note?.trim() : null}</Line>
          <Line label="Result">{v.result?.trim()}</Line>
          <Line label="Next plan">{next}</Line>
          <Line label="Interested in">{[v.interestedProjects?.join(', '), v.interestedQuota].filter(Boolean).join(' · ')}</Line>
          <Line label="Written by">{v.createdByName ? <StaffName name={v.createdByName} userId={v.createdById} inline size={20} /> : null}</Line>
        </Box>
      )}
      {v.photos?.length > 0 && (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 1 }}>
          {v.photos.map((ph, i) => (
            <Box key={`${ph.url}-${i}`} component="a" href={ph.url} target="_blank" rel="noreferrer" aria-label={`Open photo ${i + 1}`}
              sx={{ display: 'block', position: 'relative', pt: '100%', borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
              <Box component="img" src={ph.url} alt={ph.name ?? `Visit photo ${i + 1}`} loading="lazy"
                sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
            </Box>
          ))}
        </Box>
      )}
    </Stack>
  );
}
