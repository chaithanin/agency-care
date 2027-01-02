import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, ListItemText, Menu, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import AddCircleOutlineRoundedIcon from '@mui/icons-material/AddCircleOutlineRounded';
import PostAddRoundedIcon from '@mui/icons-material/PostAddRounded';
import RepeatRoundedIcon from '@mui/icons-material/RepeatRounded';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import PersonAddAltRoundedIcon from '@mui/icons-material/PersonAddAltRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import { api, errMsg } from '../../api/client';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import { CardSkeleton } from '../../components/Skeletons';
import StaffName from '../../components/StaffName';
import { toast } from '../../components/toast';
import { usePageState } from '../../hooks/usePageState';
import { DUTY_ICON } from './ContentDuties';
import AddWorkMenu from './AddWorkMenu';
import { PositionDialog, RetireDialog } from './PositionDialogs';
import type { Form as ItemForm } from './ContentItemDialog';
import type { Form as PlanForm } from './ContentPlanDialog';
import {
  categoryLook, monthRange, repeatWords, sectionSeed, shortDay,
  type Duty, type Plan, type PersonRef, type PlannerMeta, type Status, type TeamLine, type TeamResult,
} from './contentPlanner';

/**
 * The Team tab (owner, 2026-12-31): "My team here need to be Marketing team: Freya - Marketing manager,
 * Thom - SEO Website Email marketing, Pook - Online analyst reports and admin, Graphic Designer, Video
 * Creation" · "the position for the marketing role person can be changed but the role will stay".
 * The five role slots first, each with its person (or where its work goes while it is open), then
 * anyone else with work. Managers change any slot, the Marketing manager the other four.
 *
 * An open position's work is its own (owner, 2027-01-02: "Show it under their place. But yes she need to
 * approve it"): its card has its figures and list like a person's, and says the Marketing manager
 * approves it; her own card counts her own work, with what waits for her decision apart.
 */

/** Which of a card's duties a figure opens. */
type Which = 'today' | 'late' | 'approve' | 'all';
const WHICH_LABEL: Record<Which, string> = { today: 'Today', late: 'Late', approve: 'To approve', all: 'Open duties' };
const dutiesIn = (duties: Duty[], which: Which) =>
  duties.filter((d) => (which === 'today' ? d.today : which === 'late' ? d.overdue : which === 'approve' ? d.kind === 'approve' : true));

const MONTH_LABEL = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};

/** A figure on a person's card; pressing it opens what it counts. */
function Stat({ n, label, color, onClick }: { n: number; label: string; color?: string; onClick: () => void }) {
  return (
    <ButtonBase onClick={onClick} aria-label={`${label}: ${n}`} sx={{ flexDirection: 'column', minWidth: 0, flex: 1, borderRadius: 1, py: 0.25 }}>
      <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.1, color: n && color ? color : 'text.primary' }}>{n}</Typography>
      <Typography variant="caption" color="text.secondary" noWrap sx={{ lineHeight: 1.2, display: 'block', fontSize: 11, maxWidth: '100%' }}>{label}</Typography>
    </ButtonBase>
  );
}

/**
 * A card's figures and first duties. `onDuties` opens their duties (a person's My duties; an open
 * position's list, which has no page of its own). `approvals`: the Marketing manager's card, whose Open
 * is her own work and whose decisions to make are a figure of their own (2027-01-02).
 */
function PersonWork({ l, onOpen, onDuties, onBoard, approvals }: {
  l: TeamLine; onOpen: (id: string) => void; onDuties: (id: string, which?: Which) => void; onBoard: (personId: string, status: Status | '') => void;
  approvals?: boolean;
}) {
  const toApprove = approvals ? l.toApprove ?? 0 : 0;
  return (
    <>
      <Stack direction="row" spacing={0.5} sx={{ mt: 1.25, py: 1, borderRadius: 1.5, bgcolor: 'action.hover' }}>
        <Stat n={l.today} label="Today" color="primary.main" onClick={() => onDuties(l.person.id, 'today')} />
        <Stat n={l.overdue} label="Late" color="error.main" onClick={() => onDuties(l.person.id, 'late')} />
        <Stat n={l.open - toApprove} label="Open" onClick={() => onBoard(l.person.id, '')} />
        <Stat n={l.published} label="Published" color="success.main" onClick={() => onBoard(l.person.id, 'published')} />
        <Stat n={l.onTime} label="On time" color="success.main" onClick={() => onBoard(l.person.id, 'published')} />
      </Stack>
      {approvals && (
        <ButtonBase onClick={() => onDuties(l.person.id, 'approve')} aria-label={`To approve: ${toApprove}`}
          sx={{ mt: 0.75, width: '100%', justifyContent: 'space-between', px: 1, py: 0.5, borderRadius: 1.5, bgcolor: 'action.hover', minHeight: 36 }}>
          <Typography variant="body2" sx={{ fontWeight: 700 }}>To approve</Typography>
          <Typography variant="body2" sx={{ fontWeight: 800, color: toApprove ? 'warning.dark' : 'text.secondary' }}>{toApprove}</Typography>
        </ButtonBase>
      )}
      <Stack spacing={0.5} sx={{ mt: 1 }}>
        {l.duties.slice(0, 3).map((d) => (
          <Stack key={`${d.itemId}:${d.kind}`} direction="row" spacing={1} alignItems="center" role="button" tabIndex={0} onClick={() => onOpen(d.itemId)}
            onKeyDown={(e) => { if (e.key === 'Enter') onOpen(d.itemId); }} sx={{ cursor: 'pointer', borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}>
            <Box sx={{ color: d.overdue ? 'error.main' : 'text.secondary', display: 'flex', '& svg': { fontSize: 16 } }}>{DUTY_ICON[d.kind]}</Box>
            <Typography variant="body2" noWrap sx={{ flex: 1, minWidth: 0 }}><b>{d.label}</b> · {d.title}</Typography>
            {d.due && <Typography variant="caption" sx={{ flexShrink: 0, color: d.overdue ? 'error.main' : 'text.secondary', fontWeight: d.overdue || d.today ? 700 : 400 }}>{d.today ? 'Today' : shortDay(d.due)}</Typography>}
          </Stack>
        ))}
        {l.duties.length > 3 && <ButtonBase onClick={() => onDuties(l.person.id, 'all')} sx={{ alignSelf: 'flex-start', borderRadius: 1 }}><Typography variant="caption" color="primary" sx={{ fontWeight: 700 }}>+{l.duties.length - 3} more</Typography></ButtonBase>}
        {!l.duties.length && <Typography variant="caption" color="text.secondary">No open duties</Typography>}
      </Stack>
    </>
  );
}

interface HistoryRow { id: string; role: string; roleName: string; person: PersonRef | null; from: string; to: string | null; setBy: PersonRef | null; endedBy: PersonRef | null }

/** Who held a role, newest first. */
function RoleHistory({ role, label, onClose }: { role: string; label: string; onClose: () => void }) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    api.get<{ history: HistoryRow[] }>('/marketing-content/roles', { params: { role } })
      .then((r) => { if (live) setRows(r.data.history); }).catch((e) => { if (live) setErr(errMsg(e)); });
    return () => { live = false; };
  }, [role]);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="role-history-title">
      <DialogTitle id="role-history-title" sx={{ pr: 6 }}>{label}: who held it</DialogTitle>
      <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      <DialogContent dividers>
        {err && <LoadError what="the role history" error={err} compact />}
        {!rows && !err && <CardSkeleton count={2} height={48} />}
        {rows && !rows.length && <Typography variant="body2" color="text.secondary">Nobody has held it yet.</Typography>}
        <Stack spacing={1.25}>
          {rows?.map((h) => (
            <Box key={h.id}>
              {h.person && <StaffName name={h.person.name} userId={h.person.id} photoUrl={h.person.photoUrl} size={28} bold sub={`${shortDay(h.from.slice(0, 10))} – ${h.to ? shortDay(h.to.slice(0, 10)) : 'now'}`} />}
              <Typography variant="caption" color="text.secondary" display="block" sx={{ pl: 4.5 }}>
                Set by {h.setBy?.name ?? 'someone'}{h.endedBy ? ` · changed by ${h.endedBy.name}` : ''}
              </Typography>
            </Box>
          ))}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

/** An open position's duties (or the Marketing manager's decisions to make): a list, each opening its item. */
function DutyList({ title, duties, onOpen, onClose }: { title: string; duties: Duty[]; onOpen: (id: string) => void; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="team-duties-title">
      <DialogTitle id="team-duties-title" sx={{ pr: 6 }}>{title}</DialogTitle>
      <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      <DialogContent dividers>
        {!duties.length && <Typography variant="body2" color="text.secondary">Nothing here.</Typography>}
        <Stack spacing={0.5}>
          {duties.map((d) => (
            <ButtonBase key={`${d.itemId}:${d.kind}`} onClick={() => onOpen(d.itemId)}
              sx={{ justifyContent: 'flex-start', textAlign: 'left', gap: 1, px: 0.5, py: 0.75, borderRadius: 1, minHeight: 40, '&:hover': { bgcolor: 'action.hover' } }}>
              <Box sx={{ color: d.overdue ? 'error.main' : 'text.secondary', display: 'flex', '& svg': { fontSize: 18 } }}>{DUTY_ICON[d.kind]}</Box>
              <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}><b>{d.label}</b> · {d.title}</Typography>
              {d.due && <Typography variant="caption" sx={{ flexShrink: 0, color: d.overdue ? 'error.main' : 'text.secondary', fontWeight: d.overdue || d.today ? 700 : 400 }}>{d.today ? 'Today' : shortDay(d.due)}</Typography>}
            </ButtonBase>
          ))}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

export default function TeamView({ meta, meId, month, tick, onOpen, onDuties, onBoard, onChanged, onNewItem, onNewPlan, onOpenPlan, onAdd }: {
  meta: PlannerMeta; meId: string; month: string; tick: number; onOpen: (id: string) => void; onDuties: (id: string) => void;
  onBoard: (personId: string, status: Status | '') => void; onChanged: () => void;
  /** New content or a new repeat plan opened for a position, and one of its plans opened (owner, 2027-01-01). */
  onNewItem: (seed: Partial<ItemForm>) => void; onNewPlan: (seed: Partial<PlanForm>) => void; onOpenPlan: (plan: Plan) => void;
  /** '+ Team member' and '+ Position' here too, where the page's tab bar has no room for them (a phone). */
  onAdd?: (kind: 'member' | 'position') => void;
}) {
  const [data, setData] = useState<TeamResult | null>(null);
  const [err, setErr] = useState('');
  const range = useMemo(() => monthRange(month), [month]);
  // the history box is read, and a step: Back closes it
  const [history, setHistory] = usePageState<{ role: string; label: string } | null>('content.roleHistory', null, { step: true });
  // the duties a figure opens where there is no My duties page for them: an open position's, or her decisions to make
  const [dutyList, setDutyList] = usePageState<{ id: string; which: Which } | null>('content.teamDuties', null, { step: true });
  // changing the person: a form, so plain state
  const [assignRole, setAssignRole] = useState<{ role: string; label: string; userId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState<{ title: string; why: string }[]>([]);
  // the position card pressed (owner, 2027-01-01: "if I click in the position it will open for me to add task or plan")
  const [roleMenu, setRoleMenu] = useState<{ role: string; el: HTMLElement } | null>(null);
  const [plans, setPlans] = useState<Plan[] | null>(null);
  // a manager's ⋯ on a position: Change or Retire (owner, 2027-01-01)
  const [posMenu, setPosMenu] = useState<{ role: string; el: HTMLElement } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [retiring, setRetiring] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.get<{ plans: Plan[] }>('/marketing-content/plans').then((r) => { if (live) setPlans(r.data.plans); }).catch(() => { if (live) setPlans([]); });
    return () => { live = false; };
  }, [tick]);
  const categories = useMemo(() => new Map(meta.categories.map((c) => [c.code, c])), [meta.categories]);
  useEffect(() => {
    let live = true;
    api.get<TeamResult>('/marketing-content/team', { params: range })
      .then((r) => { if (live) { setData(r.data); setErr(''); } })
      .catch((e) => { if (live) setErr(errMsg(e)); });
    return () => { live = false; };
  }, [range, tick]);

  const lineOf = useMemo(() => new Map([
    ...(data?.lines ?? []).map((l) => [l.person.id, l] as const),
    // an open position's own line (2027-01-02): its figures open its list here, its items on the Board
    ...(data?.roles ?? []).flatMap((r) => (r.openLine ? [[r.openLine.person.id, r.openLine] as const] : [])),
  ]), [data]);
  const personOf = (id: string | null) => (id ? lineOf.get(id)?.person ?? meta.people.find((p) => p.id === id) ?? null : null);
  const staff = meta.people;

  const save = async () => {
    if (!assignRole) return;
    setBusy(true);
    try {
      const r = await api.put<{ moved: number; plans: number; left: { title: string; why: string }[] }>(`/marketing-content/roles/${assignRole.role}`, { userId: assignRole.userId || null });
      const who = personOf(assignRole.userId)?.name;
      toast.success(`${assignRole.label}: ${who ?? 'open'} · ${r.data.moved} open item${r.data.moved === 1 ? '' : 's'} and ${r.data.plans} repeat plan${r.data.plans === 1 ? '' : 's'} moved`);
      setLeft(r.data.left);
      setAssignRole(null);
      onChanged();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  if (err) return <LoadError what="the team" error={err} />;
  if (!data) return <CardSkeleton count={5} height={150} />;
  const roles = data.roles ?? [];
  const others = (data.others ?? []).map((id) => lineOf.get(id)).filter(Boolean) as TeamLine[];
  const can = new Set(data.canChangeRoles ?? []);
  const managerId = roles.find((x) => x.role === 'marketing_manager')?.holderId ?? null;
  // an open position's duties, and her decisions to make, open here; anyone else's open My duties
  const dutiesOf = (id: string, which: Which = 'all') => {
    const isOpen = roles.some((x) => x.openLine?.person.id === id);
    if (isOpen || (which === 'approve' && id === managerId)) setDutyList({ id, which });
    else onDuties(id);
  };

  return (
    <Stack spacing={1.5}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          The marketing positions: the position stays, the person in it can change. Each person's duties today, and their work in {MONTH_LABEL(month)}. Press a figure to see its items.
        </Typography>
        {onAdd && data.canAddPositions && (
          <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
            <Button size="small" variant="outlined" startIcon={<PersonAddAltRoundedIcon />} onClick={() => onAdd('member')} sx={{ textTransform: 'none', fontWeight: 700, minHeight: 40 }}>Team member</Button>
            <Button size="small" variant="outlined" startIcon={<AddRoundedIcon />} onClick={() => onAdd('position')} sx={{ textTransform: 'none', fontWeight: 700, minHeight: 40 }}>Position</Button>
          </Stack>
        )}
      </Stack>
      {left.length > 0 && (
        <Alert severity="warning" onClose={() => setLeft([])}>
          <b>{left.length} open item{left.length === 1 ? '' : 's'} stayed with the person before</b>, to hand over by hand: {left.slice(0, 6).map((x) => `${x.title} (${x.why})`).join('; ')}{left.length > 6 ? '…' : ''}
        </Alert>
      )}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' } }}>
        {roles.map((r) => {
          const holder = personOf(r.holderId);
          // who approves its work while it is open: the Marketing manager (an older server says where its work goes)
          const approver = personOf(r.approverId ?? r.routesToId);
          const l = r.holderId ? lineOf.get(r.holderId) : r.openLine ?? undefined;
          return (
            <Paper key={r.role} variant="outlined"
              // a press on the card itself, not on its buttons or figures (they do what they say)
              onClick={(e) => { if (!(e.target as HTMLElement).closest('button, a, [role="button"]')) setRoleMenu({ role: r.role, el: e.currentTarget }); }}
              sx={{ p: 1.5, borderRadius: 2, cursor: 'pointer', borderColor: l?.overdue ? 'error.light' : 'divider', borderTop: 3, borderTopColor: holder ? 'primary.main' : 'warning.main', '&:hover': { boxShadow: 2 } }}>
              <Stack direction="row" alignItems="flex-start" spacing={1}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="overline" sx={{ fontWeight: 800, lineHeight: 1.4, display: 'block', color: 'text.secondary' }}>{r.label}</Typography>
                  {holder ? (
                    <StaffName name={holder.name} userId={holder.id} photoUrl={holder.photoUrl} size={36} bold />
                  ) : (
                    <Stack spacing={0.25}>
                      <Typography variant="body2" sx={{ fontWeight: 800, color: 'warning.dark' }}>Open: nobody in this role</Typography>
                      <Typography variant="caption" color="text.secondary">{approver ? `Its work stays here · ${approver.name} approves` : 'Its work waits for a Marketing manager'}</Typography>
                    </Stack>
                  )}
                </Box>
                <IconButton size="small" aria-label={`Add work for ${r.label}`} onClick={(e) => setRoleMenu({ role: r.role, el: e.currentTarget })}><AddCircleOutlineRoundedIcon fontSize="small" /></IconButton>
                <IconButton size="small" aria-label={`Who held ${r.label}`} onClick={() => setHistory({ role: r.role, label: r.label })}><HistoryRoundedIcon fontSize="small" /></IconButton>
                {data.canEditPositions && (
                  <IconButton size="small" aria-label={`Change or retire ${r.label}`} aria-haspopup="menu" onClick={(e) => setPosMenu({ role: r.role, el: e.currentTarget })}><MoreVertRoundedIcon fontSize="small" /></IconButton>
                )}
                {can.has(r.role) && (
                  <Button size="small" startIcon={<SwapHorizRoundedIcon />} onClick={() => setAssignRole({ role: r.role, label: r.label, userId: r.holderId ?? '' })} sx={{ textTransform: 'none', fontWeight: 700, flexShrink: 0 }}>
                    {holder ? 'Change' : 'Set'}
                  </Button>
                )}
              </Stack>
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                {r.sections.map((s) => <Chip key={s.code} size="small" variant="outlined" label={s.name} sx={{ height: 22, fontSize: 11 }} />)}
              </Stack>
              {l ? <PersonWork l={l} onOpen={onOpen} onDuties={dutiesOf} onBoard={onBoard} approvals={r.role === 'marketing_manager' && !!holder} /> : null}
            </Paper>
          );
        })}
      </Box>

      {others.length > 0 && (
        <>
          <Typography variant="overline" sx={{ fontWeight: 800, color: 'text.secondary', pt: 1 }}>Others with work · {others.length}</Typography>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' } }}>
            {others.map((l) => (
              <Paper key={l.person.id} variant="outlined" sx={{ p: 1.5, borderRadius: 2, borderColor: l.overdue ? 'error.light' : 'divider' }}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <Box sx={{ flex: 1, minWidth: 0 }}><StaffName name={l.person.name} userId={l.person.id} photoUrl={l.person.photoUrl} size={36} bold sub={l.team ? 'Marketing' : 'On items'} /></Box>
                  <Button size="small" onClick={() => onDuties(l.person.id)} sx={{ textTransform: 'none', fontWeight: 700 }}>Duties</Button>
                </Stack>
                <PersonWork l={l} onOpen={onOpen} onDuties={dutiesOf} onBoard={onBoard} />
              </Paper>
            ))}
          </Box>
        </>
      )}
      {!roles.length && !others.length && <EmptyState icon={<GroupsRoundedIcon />} title="Nobody on the team yet" message="The five marketing roles show here once the server has them." />}

      {roleMenu && (() => {
        const r = roles.find((x) => x.role === roleMenu.role);
        if (!r) return null;
        const holder = personOf(r.holderId);
        const approver = personOf(r.approverId ?? r.routesToId);
        const codes = r.sections.map((x) => x.code);
        const first = codes[0];
        // its own active plans: of its types of work, and those it makes the pictures of (not the work that only
        // reaches its person while another position is open)
        const designsOn = meta.roles?.find((x) => x.code === r.role)?.designsOn ?? [];
        const mine = (plans ?? []).filter((p) => p.active && !!p.section && (codes.includes(p.section) || (designsOn.includes(p.section) && !!p.designerId)));
        return (
          <AddWorkMenu open anchorEl={roleMenu.el} onClose={() => setRoleMenu(null)} title={r.label}
            subtitle={holder ? `${holder.name} holds it` : approver ? `Open: its work stays here, ${approver.name} approves it` : 'Open: its work waits for a Marketing manager'}
            actions={[
              { key: 'item', label: 'New content for this position', icon: <PostAddRoundedIcon />, onClick: () => onNewItem(first ? sectionSeed(meta, first) : {}) },
              { key: 'plan', label: 'New repeat plan for this position', icon: <RepeatRoundedIcon />, onClick: () => onNewPlan(first ? { ...sectionSeed(meta, first), ownerId: sectionSeed(meta, first).ownerId ?? meId } : {}) },
            ]}
            work={mine.map((p) => {
              const look = categoryLook(categories, p.category);
              return { key: p.id, label: p.title, sub: designsOn.includes(p.section ?? '') ? `${repeatWords(p)} · its pictures` : repeatWords(p), color: look.color, onClick: () => onOpenPlan(p) };
            })}
            workTitle={`Its active repeat plans${mine.length ? ` · ${mine.length}` : ''}`}
            workEmpty={plans ? 'No active repeat plan yet.' : 'Reading its plans…'} />
        );
      })()}
      {posMenu && (() => {
        const r = roles.find((x) => x.role === posMenu.role);
        const isManager = posMenu.role === 'marketing_manager';
        return (
          <Menu open anchorEl={posMenu.el} onClose={() => setPosMenu(null)}>
            <MenuItem onClick={() => { setEditing(posMenu.role); setPosMenu(null); }}>
              <ListItemText primary="Change position" secondary="Its name, types of work, writes or designs" />
            </MenuItem>
            <MenuItem onClick={() => { setRetiring(posMenu.role); setPosMenu(null); }} disabled={isManager}>
              <ListItemText primary="Retire position"
                secondary={isManager ? 'The Marketing manager stays' : r?.openWork ? `${r.openWork} open item${r.openWork === 1 ? '' : 's'} or plan${r.openWork === 1 ? '' : 's'} first` : 'It has no open work'} />
            </MenuItem>
          </Menu>
        );
      })()}
      {editing && (() => {
        const r = roles.find((x) => x.role === editing);
        if (!r) return null;
        return (
          <PositionDialog meta={meta} position={{ id: r.role, name: r.label, sections: r.sections.map((x) => x.code), does: r.does ?? 'write' }}
            onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />
        );
      })()}
      {retiring && (() => {
        const r = roles.find((x) => x.role === retiring);
        if (!r) return null;
        return (
          <RetireDialog position={{ id: r.role, name: r.label }} openWork={r.openWork ?? 0} holderName={personOf(r.holderId)?.name ?? null}
            managerName={roles.find((x) => x.role === 'marketing_manager')?.label ?? 'Marketing manager'} sectionNames={r.sections.map((x) => x.name)}
            onClose={() => setRetiring(null)} onDone={() => { setRetiring(null); onChanged(); }} />
        );
      })()}
      {history && <RoleHistory role={history.role} label={history.label} onClose={() => setHistory(null)} />}
      {dutyList && (() => {
        const l = lineOf.get(dutyList.id);
        if (!l) return null;
        return <DutyList title={`${l.person.name} · ${WHICH_LABEL[dutyList.which]}`} duties={dutiesIn(l.duties, dutyList.which)} onOpen={onOpen} onClose={() => setDutyList(null)} />;
      })()}
      {assignRole && (
        <Dialog open onClose={() => !busy && setAssignRole(null)} fullWidth maxWidth="xs" aria-labelledby="role-assign-title">
          <DialogTitle id="role-assign-title">{assignRole.label}</DialogTitle>
          <DialogContent>
            <TextField select fullWidth size="small" label="Who holds it" value={assignRole.userId} onChange={(e) => setAssignRole({ ...assignRole, userId: e.target.value })} sx={{ mt: 1 }}
              SelectProps={{ displayEmpty: true, renderValue: (v) => { const p = staff.find((x) => x.id === v); return p ? <StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={22} /> : 'Nobody: leave it open'; } }}
              InputLabelProps={{ shrink: true }}>
              <MenuItem value=""><em>Nobody: leave it open</em></MenuItem>
              {staff.map((p) => <MenuItem key={p.id} value={p.id}><StaffName name={p.name} userId={p.id} photoUrl={p.photoUrl} size={24} sub={p.team ? 'Marketing' : 'Manager'} /></MenuItem>)}
            </TextField>
            <Alert severity="info" sx={{ mt: 1.5 }}>
              {assignRole.userId || assignRole.role === 'marketing_manager'
                ? `The role's open items and repeat plans move to ${assignRole.userId ? personOf(assignRole.userId)?.name ?? 'them' : 'the Marketing manager'}.`
                : `Its open items and repeat plans stay under ${assignRole.label} (open), and the Marketing manager approves them.`} Finished work, done steps and reports stay with whoever did them.
            </Alert>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setAssignRole(null)} disabled={busy} sx={{ textTransform: 'none' }}>Back</Button>
            <Button variant="contained" onClick={() => void save()} disabled={busy || assignRole.userId === (roles.find((x) => x.role === assignRole.role)?.holderId ?? '')} sx={{ textTransform: 'none', fontWeight: 700 }}>Save</Button>
          </DialogActions>
        </Dialog>
      )}
    </Stack>
  );
}
