import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, ButtonBase, Chip, Dialog, DialogContent, DialogTitle, IconButton, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
  useMediaQuery, useTheme,
} from '@mui/material';
import AssessmentRoundedIcon from '@mui/icons-material/AssessmentRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import ImageRoundedIcon from '@mui/icons-material/ImageRounded';
import PaletteRoundedIcon from '@mui/icons-material/PaletteRounded';
import { Link as RouterLink } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import SearchField from '../../components/SearchField';
import { CardSkeleton } from '../../components/Skeletons';
import StaffName from '../../components/StaffName';
import { usePageState } from '../../hooks/usePageState';
import { SHORT_STATUS, STATUS_COLOR, monthRange, shortDay, todayBkk, type PersonRef, type PlannerMeta, type Status } from './contentPlanner';
import { WORK_STAGES, postLinks, stageLists } from './contentStages';
import { Picture } from './ContentFiles';

/**
 * The Marketing reports (owner, 2026-12-31): "we need to have ads reports, design report, seo blog
 * report, seo reports, video design reports - what task is done and what is pending, whom is delay
 * ... every section need to have owner of the section ... if he delay he need to give reason".
 * Each section: open, late, going out, posted, posted after its day, finished steps and how many late,
 * with the reasons. Each person: their own finished steps, on time, average delay, open work. Every
 * figure opens the items it counts. All from the planner's own records.
 */

interface Reason { stepId: string; itemId: string; step: string; userId: string; daysLate: number; reason: string | null; dueOn: string | null; at: string }
interface SectionReport {
  code: string | null; name: string; role: string | null; roleName: string | null; ownerId: string | null; routesToId: string | null;
  owners: { userId: string; from: string; to: string | null }[];
  open: string[]; late: string[]; toPost: string[]; posted: string[]; postedLate: string[];
  steps: number; stepsLate: number; stepItems: string[]; lateStepItems: string[]; reasons: Reason[];
}
interface PersonReport {
  person: PersonRef; roles: { code: string; name: string }[]; steps: number; onTime: number; late: number;
  onTimeRate: number | null; avgDelay: number | null; open: string[]; lateNow: string[]; stepItems: string[]; lateItems: string[]; reasons: Reason[];
}
interface ReportItem { id: string; title: string; status: Status; statusLabel: string; section: string | null; publishDay: string | null; owner: PersonRef | null; designer: PersonRef | null; publishedUrl?: string | null;
  /** what its list line shows to guide (api report-line.rules.ts); optional: an older server sends none */
  category?: string | null; channels?: string[]; guide?: string | null; guideIs?: 'copy' | 'brief' | null; files?: number;
  cover?: { id: string; name: string } | null; canva?: boolean;
}
interface ReportResult {
  from: string; to: string; today: string; sections: SectionReport[]; people: PersonReport[]; items: Record<string, ReportItem>;
  who: Record<string, PersonRef>; recordedFrom: string | null;
}
interface Snapshot { dataFrom?: string; dataThrough?: string }

type By = 'section' | 'person';
const isBy = (v: unknown): v is By => v === 'section' || v === 'person';
const STEP_WORD: Record<string, string> = {
  write_copy: 'Writing', design: 'Design', send_for_approval: 'Sending for approval', fix_changes: 'Changes', approve: 'Approval', publish: 'Going out',
};
const longDate = (d: string | undefined) => (d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

/** A figure: its number and what it counts; pressing it opens those items. */
function Num({ n, label, color, onClick, hint }: { n: number; label: string; color?: string; onClick: () => void; hint?: string }) {
  return (
    <ButtonBase onClick={onClick} disabled={!n} aria-label={`${label}: ${n}`} title={hint} sx={{ flexDirection: 'column', alignItems: 'flex-start', minWidth: 0, borderRadius: 1, px: 1, py: 0.5, '&:hover': { bgcolor: 'action.hover' } }}>
      <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.1, color: n && color ? color : n ? 'text.primary' : 'text.disabled' }}>{n}</Typography>
      <Typography variant="caption" color="text.secondary" noWrap sx={{ fontSize: 11, lineHeight: 1.2, maxWidth: '100%' }}>{label}</Typography>
    </ButtonBase>
  );
}

/**
 * One line of a list a figure opens, made to be read without opening it (owner, 2027-01-02: "show
 * some data list report to guide, and the photo if something is attached ... look smart, view list
 * easy information"): its visual, its title and stage, the kind of content, where and when it goes
 * out, who writes and designs it, a piece of its copy or brief, its files, and the post's link.
 */
function ReportLine({ it, meta, late, onOpen }: { it: ReportItem; meta: PlannerMeta; late: boolean; onOpen: (id: string) => void }) {
  const cat = it.category ? meta.categories.find((c) => c.code === it.category) : undefined;
  const channels = (it.channels ?? []).map((c) => meta.channels.find((x) => x.code === c)?.name ?? c);
  const links = postLinks(it.publishedUrl);
  const people = [it.owner, it.designer && it.designer.id !== it.owner?.id ? it.designer : null].filter((p): p is PersonRef => !!p);
  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden', borderColor: late ? 'error.light' : 'divider', borderLeft: 4, borderLeftColor: cat?.color ?? 'divider' }}>
      <ButtonBase onClick={() => onOpen(it.id)} sx={{ display: 'flex', alignItems: 'flex-start', width: '100%', textAlign: 'left', gap: 1.25, p: 1.25, '&:hover': { bgcolor: 'action.hover' } }}>
        {/* the visual: the first photo, else the Canva mark, else a quiet "no visual yet" */}
        <Box sx={{ width: { xs: 64, sm: 84 }, height: { xs: 64, sm: 84 }, borderRadius: 1.5, overflow: 'hidden', flexShrink: 0, bgcolor: 'action.hover', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          aria-label={it.cover ? `Visual of ${it.title}` : it.canva ? 'Canva design' : 'No visual yet'} role="img">
          {it.cover ? <Picture id={it.cover.id} alt={`Visual of ${it.title}`} />
            : it.canva ? <PaletteRoundedIcon sx={{ fontSize: 28, color: '#00C4CC' }} />
              : <ImageRoundedIcon sx={{ fontSize: 26, color: 'text.disabled' }} />}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="flex-start">
            <Typography variant="body2" sx={{ fontWeight: 800, flex: 1, minWidth: 0, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{it.title}</Typography>
            <Chip size="small" label={SHORT_STATUS[it.status] ?? it.statusLabel} sx={{ flexShrink: 0, height: 20, fontSize: 11, bgcolor: STATUS_COLOR[it.status], color: '#fff', fontWeight: 700 }} />
          </Stack>
          <Typography variant="caption" color="text.secondary" component="div" noWrap>
            {[cat?.name, channels.join(', ') || null, it.publishDay ? shortDay(it.publishDay) : 'No day yet'].filter(Boolean).join(' · ')}
          </Typography>
          {people.length > 0 && (
            <Stack direction="row" spacing={1.25} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
              {people.map((p) => <StaffName key={p.id} name={p.name} userId={p.id} photoUrl={p.photoUrl} size={20} variant="caption" />)}
            </Stack>
          )}
          {it.guide && (
            <Typography variant="caption" component="div" sx={{ mt: 0.5, color: 'text.primary', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              <Box component="span" sx={{ fontWeight: 700, color: 'text.secondary' }}>{it.guideIs === 'brief' ? 'Brief: ' : 'Copy: '}</Box>{it.guide}
            </Typography>
          )}
          {((it.files ?? 0) > 0 || late) && (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
              {(it.files ?? 0) > 0 && (
                <Stack direction="row" alignItems="center" spacing={0.25} sx={{ color: 'text.secondary' }}>
                  <AttachFileRoundedIcon sx={{ fontSize: 14 }} /><Typography variant="caption">{it.files} file{it.files === 1 ? '' : 's'}</Typography>
                </Stack>
              )}
              {late && <Typography variant="caption" sx={{ color: 'error.main', fontWeight: 700 }}>Late now</Typography>}
            </Stack>
          )}
        </Box>
      </ButtonBase>
      {/* the post on the social media, beside the line and not inside its button */}
      {links.length > 0 && (
        <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" justifyContent="flex-end" sx={{ px: 1.25, pb: 1 }}>
          {links.map((href, n) => (
            <Button key={href} component="a" href={href} target="_blank" rel="noopener noreferrer" size="small" variant="outlined" endIcon={<OpenInNewRoundedIcon />}
              sx={{ textTransform: 'none', fontWeight: 700 }}>
              {links.length > 1 ? `Open post ${n + 1}` : 'Open post'}
            </Button>
          ))}
        </Stack>
      )}
    </Paper>
  );
}

function ReasonLine({ r, who, item, onOpen }: { r: Reason; who: PersonRef | undefined; item: ReportItem | undefined; onOpen: (id: string) => void }) {
  return (
    <ButtonBase onClick={() => onOpen(r.itemId)} sx={{ display: 'block', textAlign: 'left', width: '100%', borderRadius: 1, p: 0.75, '&:hover': { bgcolor: 'action.hover' } }}>
      <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>
        <Box component="span" sx={{ color: 'error.main' }}>{r.daysLate} day{r.daysLate === 1 ? '' : 's'} late</Box> · {STEP_WORD[r.step] ?? r.step} · {item?.title ?? 'An item'}
      </Typography>
      <Typography variant="caption" color="text.secondary" component="div">
        {who ? `${who.name}: ` : ''}“{r.reason ?? 'No reason'}”
      </Typography>
    </ButtonBase>
  );
}

export default function ReportsView({ meta, onOpen }: { meta: PlannerMeta; onOpen: (id: string) => void }) {
  const month = monthRange(todayBkk().slice(0, 7));
  const [by, setBy] = usePageState<By>('content.reportBy', 'section');
  const [q, setQ] = usePageState('content.reportQ', '');
  const [from, setFrom] = usePageState('content.reportFrom', month.from);
  const [to, setTo] = usePageState('content.reportTo', month.to);
  const [section, setSection] = usePageState('content.reportSection', '');
  const [personId, setPersonId] = usePageState('content.reportPerson', '');
  // one channel (Email is its own since 2026-12-31: "Yes, add Email")
  const [channel, setChannel] = usePageState('content.reportChannel', '');
  // the items behind a figure: a box you read, so a step
  const [shown, setShown] = usePageState<{ title: string; ids: string[]; links?: boolean } | null>('content.reportItems', null, { step: true });
  const [data, setData] = useState<ReportResult | null>(null);
  const [err, setErr] = useState('');
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [needle, setNeedle] = useState(q);
  useEffect(() => { const t = setTimeout(() => setNeedle(q), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    let live = true;
    api.get<ReportResult>('/marketing-content/reports', { params: { from, to, q: needle || undefined, section: section || undefined, personId: personId || undefined, channel: channel || undefined } })
      .then((r) => { if (live) { setData(r.data); setErr(''); } })
      .catch((e) => { if (live) setErr(errMsg(e)); });
    return () => { live = false; };
  }, [from, to, needle, section, personId, channel]);
  // the Ads section points at the Meta Ads figures we have: a snapshot, and its own dates say which
  useEffect(() => {
    let live = true;
    api.get<Snapshot>('/marketing-report/snapshot').then((r) => { if (live) setSnap(r.data); }).catch(() => { if (live) setSnap(null); });
    return () => { live = false; };
  }, []);

  const view: By = isBy(by) ? by : 'section';
  const people = useMemo(() => new Map([...(meta.people ?? []).map((p) => [p.id, p as PersonRef] as const), ...Object.entries(data?.who ?? {})]), [meta, data]);
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  // what is late now, in any section: a list line says so
  const lateIds = useMemo(() => new Set((data?.sections ?? []).flatMap((s) => s.late)), [data]);
  const open = (title: string, ids: string[], links = false) => { if (ids.length) setShown({ title, ids, ...(links ? { links } : {}) }); };
  // each section's items by stage of the work
  const stages = useMemo(() => new Map((data?.sections ?? []).map((s) => [s.code ?? 'none', stageLists(s.open, s.posted, data?.items ?? {})] as const)), [data]);
  const name = (id: string | null) => (id ? people.get(id)?.name ?? 'Someone' : '');

  return (
    <Stack spacing={1.5}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} useFlexGap flexWrap="wrap" alignItems={{ md: 'center' }}>
        <SearchField value={q} onChange={setQ} placeholder="Search titles or projects" width={260} />
        <Stack direction="row" spacing={1}>
          <TextField size="small" type="date" label="From" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ flex: 1, minWidth: 140 }} />
          <TextField size="small" type="date" label="To" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ flex: 1, minWidth: 140 }} />
        </Stack>
        <Stack direction="row" spacing={1}>
          <TextField select size="small" label="Section" value={section} onChange={(e) => setSection(e.target.value)} sx={{ flex: 1, minWidth: 150 }}>
            <MenuItem value="">All sections</MenuItem>
            {(meta.sections ?? []).map((s) => <MenuItem key={s.code} value={s.code}>{s.name}</MenuItem>)}
            <MenuItem value="none">No type yet</MenuItem>
          </TextField>
          <TextField select size="small" label="Person" value={personId} onChange={(e) => setPersonId(e.target.value)} sx={{ flex: 1, minWidth: 170 }}
            SelectProps={{ displayEmpty: true, renderValue: (v) => { const p = meta.people.find((x) => x.id === v); return p ? <StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={20} /> : 'Everyone'; } }} InputLabelProps={{ shrink: true }}>
            <MenuItem value="">Everyone</MenuItem>
            {meta.people.map((p) => <MenuItem key={p.id} value={p.id}><StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={22} /></MenuItem>)}
          </TextField>
        </Stack>
        <TextField select size="small" label="Channel" value={channel} onChange={(e) => setChannel(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">All channels</MenuItem>
          {meta.channels.map((c) => <MenuItem key={c.code} value={c.code}>{c.name}</MenuItem>)}
        </TextField>
        <ToggleButtonGroup exclusive size="small" value={view} onChange={(_, v) => { if (isBy(v)) setBy(v); }} aria-label="Report by" sx={{ '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 700, px: 1.75 } }}>
          <ToggleButton value="section">By section</ToggleButton>
          <ToggleButton value="person">By person</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      {data?.recordedFrom && (
        <Typography variant="caption" color="text.secondary">Step times and delay reasons are kept from {longDate(data.recordedFrom)}; before that an item counts by its publish day only.</Typography>
      )}
      {data && !data.recordedFrom && (
        <Typography variant="caption" color="text.secondary">Step times and delay reasons are kept from the first step pressed from now on; until then an item counts by its publish day.</Typography>
      )}

      {err && <LoadError what="the marketing reports" error={err} />}
      {!data && !err && <CardSkeleton count={4} height={160} />}

      {data && view === 'section' && (
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))', xl: 'repeat(3, minmax(0, 1fr))' } }}>
          {data.sections.map((s) => {
            const owner = s.ownerId ? people.get(s.ownerId) : null;
            return (
              <Paper key={s.code ?? 'none'} variant="outlined" sx={{ p: 1.5, borderRadius: 2, borderColor: s.late.length ? 'error.light' : 'divider' }}>
                <Stack direction="row" alignItems="flex-start" spacing={1}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="subtitle1" sx={{ fontWeight: 800, lineHeight: 1.3 }}>{s.name}</Typography>
                    {s.roleName && (owner
                      ? <StaffName name={owner.name} userId={owner.id} photoUrl={owner.photoUrl} size={22} sub={s.roleName} />
                      : <Typography variant="caption" sx={{ color: 'warning.dark', fontWeight: 700 }}>{s.roleName}: open{s.routesToId ? ` · with ${name(s.routesToId)} for now` : ''}</Typography>)}
                    {s.owners.length > 1 && <Typography variant="caption" color="text.secondary" display="block">In this time: {s.owners.map((o) => name(o.userId)).join(' → ')}</Typography>}
                  </Box>
                  {s.steps > 0 && <Chip size="small" label={`${Math.round(((s.steps - s.stepsLate) / s.steps) * 100)}% on time`} color={s.stepsLate ? 'warning' : 'success'} sx={{ fontWeight: 700 }} />}
                </Stack>
                {/* the stages of the work, in the order it moves (owner, 2027-01-02) - web/.../contentStages.ts */}
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', mt: 1, py: 0.5, borderRadius: 1.5, bgcolor: 'action.hover' }}>
                  {WORK_STAGES.map((st) => {
                    const ids = stages.get(s.code ?? 'none')?.[st.key] ?? [];
                    return (
                      <Num key={st.key} n={ids.length} label={st.label} hint={st.hint}
                        color={st.key === 'published' || st.key === 'postReport' ? 'success.main' : st.key === 'approval' ? 'warning.dark' : undefined}
                        onClick={() => open(`${s.name}: ${st.label.toLowerCase()}`, ids, st.key === 'postReport')} />
                    );
                  })}
                </Box>
                {/* how late it runs: the figures that were boxes before, now one line under the stages */}
                {(s.late.length > 0 || s.postedLate.length > 0 || s.steps > 0) && (
                  <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mt: 0.75 }}>
                    {s.late.length > 0 && <Chip size="small" color="error" variant="outlined" label={`${s.late.length} late now`} onClick={() => open(`${s.name}: late now`, s.late)} />}
                    {s.postedLate.length > 0 && <Chip size="small" color="warning" variant="outlined" label={`${s.postedLate.length} out after its day`} onClick={() => open(`${s.name}: out after its day`, s.postedLate)} />}
                    {s.steps > 0 && <Chip size="small" variant="outlined" label={`Late steps ${s.stepsLate} of ${s.steps}`} onClick={s.stepsLate ? () => open(`${s.name}: items with late steps`, s.lateStepItems) : undefined} />}
                    {s.toPost.length > 0 && <Chip size="small" variant="outlined" label={`${s.toPost.length} due to go out in these dates`} onClick={() => open(`${s.name}: due to go out in these dates`, s.toPost)} />}
                  </Stack>
                )}
                {s.reasons.length > 0 && (
                  <Box sx={{ mt: 1 }}>
                    <Typography variant="overline" sx={{ fontWeight: 800, color: 'text.secondary', lineHeight: 1.6 }}>Why late</Typography>
                    {s.reasons.slice(-3).reverse().map((r) => <ReasonLine key={r.stepId} r={r} who={people.get(r.userId)} item={data.items[r.itemId]} onOpen={onOpen} />)}
                    {s.reasons.length > 3 && <Button size="small" onClick={() => open(`${s.name}: items with late steps`, s.lateStepItems)} sx={{ textTransform: 'none' }}>All {s.reasons.length} reasons</Button>}
                  </Box>
                )}
                {s.code === 'ads' && (
                  <Button component={RouterLink} to="/reports?section=marketing" size="small" endIcon={<OpenInNewRoundedIcon />} sx={{ textTransform: 'none', mt: 1, fontWeight: 700 }}>
                    Meta Ads snapshot{snap?.dataFrom && snap?.dataThrough ? ` · ${shortDay(snap.dataFrom)} – ${longDate(snap.dataThrough)}` : ''} (not live)
                  </Button>
                )}
              </Paper>
            );
          })}
          {!data.sections.length && <EmptyState icon={<AssessmentRoundedIcon />} title="Nothing in this time" message="Pick other dates, or give items a type of work so they show under their section." />}
        </Box>
      )}

      {data && view === 'person' && (
        <Stack spacing={1}>
          {data.people.map((p) => (
            <Paper key={p.person.id} variant="outlined" sx={{ p: 1.5, borderRadius: 2, borderColor: p.lateNow.length ? 'error.light' : 'divider' }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <StaffName name={p.person.name} userId={p.person.id} photoUrl={p.person.photoUrl} size={34} bold sub={p.roles.map((r) => r.name).join(' · ') || 'On items'} />
                </Box>
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', flex: { sm: 1.6 }, py: 0.25, borderRadius: 1.5, bgcolor: 'action.hover' }}>
                  <Num n={p.onTimeRate ?? 0} label={p.onTimeRate == null ? 'No steps yet' : '% on time'} color={p.onTimeRate != null && p.onTimeRate < 80 ? 'warning.dark' : 'success.main'} onClick={() => open(`${p.person.name}: steps done`, p.stepItems)} />
                  <Num n={p.avgDelay ?? 0} label="Avg days late" color="error.main" onClick={() => open(`${p.person.name}: late steps`, p.lateItems)} />
                  <Num n={p.late} label={`Late of ${p.steps}`} color="error.main" onClick={() => open(`${p.person.name}: late steps`, p.lateItems)} />
                  <Num n={p.open.length} label="Open now" onClick={() => open(`${p.person.name}: open now`, p.open)} />
                  <Num n={p.lateNow.length} label="Late now" color="error.main" onClick={() => open(`${p.person.name}: late now`, p.lateNow)} />
                </Box>
              </Stack>
              {p.reasons.length > 0 && (
                <Box sx={{ mt: 0.75 }}>
                  {p.reasons.slice(-2).reverse().map((r) => <ReasonLine key={r.stepId} r={r} who={undefined} item={data.items[r.itemId]} onOpen={onOpen} />)}
                  {p.reasons.length > 2 && <Button size="small" onClick={() => open(`${p.person.name}: late steps`, p.lateItems)} sx={{ textTransform: 'none' }}>All {p.reasons.length} reasons</Button>}
                </Box>
              )}
            </Paper>
          ))}
          {!data.people.length && <EmptyState icon={<AssessmentRoundedIcon />} title="Nobody with work in this time" message="People in the five roles, and anyone with a finished step or open work, show here." />}
        </Stack>
      )}

      {shown && data && (
        <Dialog open onClose={() => setShown(null)} fullWidth maxWidth="md" fullScreen={phone} scroll="paper" aria-labelledby="report-items-title">
          <DialogTitle id="report-items-title" sx={{ pr: 6 }}>{shown.title} · {shown.ids.length}</DialogTitle>
          <IconButton aria-label="Close" onClick={() => setShown(null)} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
          <DialogContent dividers sx={{ p: { xs: 1, sm: 1.5 } }}>
            <Stack spacing={1}>
              {shown.ids.map((id) => data.items[id]).filter(Boolean).map((it) => (
                <ReportLine key={it.id} it={it} meta={meta} late={lateIds.has(it.id)} onOpen={onOpen} />
              ))}
            </Stack>
            {shown.links && (
              <Typography variant="caption" color="text.secondary" component="div" sx={{ p: 1 }}>
                Figures for each post (reactions, comments, messages) are not connected yet: the planner keeps each post's link, and Open post shows it on the social media.
              </Typography>
            )}
          </DialogContent>
        </Dialog>
      )}
    </Stack>
  );
}
