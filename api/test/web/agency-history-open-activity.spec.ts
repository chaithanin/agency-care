import { readFileSync } from 'fs';
import { join } from 'path';
import { eventHref, planUpdateOf, withUpcoming } from '../../../web/src/utils/timelineEvents';

/**
 * Agencies -> History (owner, 2026-12-25, a phone screenshot of "History - Miss. Yupaporn
 * Palevicius" with four "Pending - Site visit" rows): "if we click on the activities the
 * activities will open". The rows of this dialog were text only, while the agency's full History
 * (components/AgencyTimeline.tsx) already opened the same entries through `eventHref`.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const page = WEB('pages', 'AgenciesPage.tsx');
const dialog = page.slice(page.indexOf('function AgencyTimelineDialog('), page.indexOf('// Office presence categorisation'));

describe('the rows of the History open their activity', () => {
  it('a plan ahead, as in the screenshot, opens its own page', () => {
    // the server answers the plans after today under `upcoming`; the dialog lists both
    const events = withUpcoming({
      upcoming: [{ type: 'visit', date: '2027-11-27T00:00:00.000Z', metadata: { status: 'pending', planId: 'vp-27nov' } }],
      events: [{ type: 'visit', date: '2026-12-01T00:00:00.000Z', metadata: { status: 'done', planId: 'vp-1dec' } }],
    });
    expect(events.map(eventHref)).toEqual(['/visits/vp-27nov', '/visits/vp-1dec']);
  });

  it('the server sends every plan with its id', () => {
    expect(API('agency', 'agency.service.ts')).toContain('planId: v.id,');
  });

  it('each row asks the shared rule where it goes, the one the full History uses', () => {
    expect(page).toContain("import { eventHref, planUpdateOf, withUpcoming } from '../utils/timelineEvents';");
    expect(page).toContain("import { Link as RouterLink, useNavigate, useSearchParams} from 'react-router-dom';");
    expect(dialog).toContain('const href = eventHref(ev);');
    expect(WEB('components', 'AgencyTimeline.tsx')).toContain('const href = eventHref(e);');
  });

  it('a row with somewhere to go is a link to it, over the whole row, with a mark that says so', () => {
    expect(dialog).toContain('<Typography component={RouterLink} to={href} aria-label={`Open: ${ev.description}`}');
    // the link's box is stretched over the row, so pressing anywhere on it opens the activity
    expect(dialog).toContain("position: 'relative', display: 'flex', gap: 2, mb: 1, pt: 1, px: 1, mx: -1, borderRadius: 2,");
    expect(dialog).toContain(`'&::after': { content: '""', position: 'absolute', inset: 0, borderRadius: 2 },`);
    expect(dialog).toContain("...(href ? { '&:hover': { bgcolor: 'action.hover' } } : {}),");
    expect(dialog).toContain('? <ChevronRightIcon fontSize="small" color="action"');
    // a row without the arrow keeps its room, so the dates line up
    expect(dialog).toContain(': <Box sx={{ width: 20, flexShrink: 0 }} />}');
  });

  it('a row with nowhere to go stays as it was, not a link that goes nowhere', () => {
    expect(eventHref({ type: 'task', date: 'x', metadata: { title: 'Call back' } })).toBeNull();
    expect(dialog).toContain('{href ? (');
    expect(dialog).toContain('<Typography variant="body2" fontWeight={700}>{ev.description}</Typography>');
  });

  it("another seller's customer keeps no link: the masked office visit has no id", () => {
    expect(eventHref({ type: 'office_visit', date: 'x', metadata: { visitId: null, masked: true } })).toBeNull();
  });
});

describe('Back returns to the History it was opened from', () => {
  it('the open History is kept for Back, by the agency id and name', () => {
    expect(page).toContain("const [timelineFor, setTimelineFor] = usePageState<{ id: string; name: string } | null>('agencies.historyOf', null);");
    expect(page).toContain('const openHistory = (a: Agency) => setTimelineFor({ id: a.id, name: a.name });');
  });

  it('every History button and code opens it the same way', () => {
    expect(page).not.toContain('setTimelineFor(a)');
    expect(page.match(/onClick=\{\(\) => openHistory\(a\)\}/g)).toHaveLength(4);
  });

  it('a kept value with no agency id opens nothing', () => {
    expect(page).toContain('{timelineFor?.id && (');
  });

  it('Edit still opens the whole agency: from the list, else from the server', () => {
    expect(page).toContain('const a = rows.find((x) => x.id === ref.id)');
    expect(page).toContain('?? await api.get<Agency>(`/agencies/${ref.id}`).then((r) => r.data)');
    expect(page).toContain('if (a) openEdit(a);');
  });
});

describe("Update on the seller's own plans (owner, 2026-12-26)", () => {
  // "this page need to be easely for seller so they can update their activities from here"; the owner
  // chose an Update button on the seller's own open or overdue plans.
  const today = '2026-12-26';
  const plan = (metadata: Record<string, unknown>, date = '2027-11-27T00:00:00.000Z') =>
    ({ type: 'visit', date, metadata: { planId: 'vp-1', authorEmployeeId: 'e-me', ...metadata } });

  it('an open plan of mine: Update, straight to the step it needs', () => {
    expect(planUpdateOf(plan({ status: 'pending' }), 'e-me', today)).toEqual({ href: '/visits/vp-1?update=1', label: 'Update', overdue: false });
  });

  it('overdue once its day has passed; today is not overdue yet', () => {
    expect(planUpdateOf(plan({ status: 'pending' }, '2026-12-20T00:00:00.000Z'), 'e-me', today)?.overdue).toBe(true);
    expect(planUpdateOf(plan({ status: 'pending' }, '2026-12-26T00:00:00.000Z'), 'e-me', today)?.overdue).toBe(false);
  });

  it('a postponed or rescheduled plan still wants a date: Update', () => {
    for (const status of ['postponed', 'rescheduled', 'on_route', 'waiting_confirmation', 'confirmed']) {
      expect(planUpdateOf(plan({ status }), 'e-me', today)?.label).toBe('Update');
    }
  });

  it('done with nothing written: Write the report; done and written, or cancelled: nothing', () => {
    expect(planUpdateOf(plan({ status: 'done' }), 'e-me', today)).toEqual({ href: '/visits/vp-1?update=1', label: 'Write the report', overdue: true });
    expect(planUpdateOf(plan({ status: 'done', summary: '  ' }), 'e-me', today)?.label).toBe('Write the report');
    expect(planUpdateOf(plan({ status: 'done', summary: 'Met the owner' }), 'e-me', today)).toBeNull();
    expect(planUpdateOf(plan({ status: 'cancelled' }), 'e-me', today)).toBeNull();
  });

  it("only on my own plans: another seller's, or a viewer with no employee record, gets none", () => {
    expect(planUpdateOf(plan({ status: 'pending' }), 'e-other', today)).toBeNull();
    expect(planUpdateOf(plan({ status: 'pending' }), null, today)).toBeNull();
    expect(planUpdateOf(plan({ status: 'pending', authorEmployeeId: null }), 'e-me', today)).toBeNull();
  });

  it('only on plans that can be opened', () => {
    expect(planUpdateOf(plan({ status: 'pending', planId: null }), 'e-me', today)).toBeNull();
    expect(planUpdateOf({ type: 'office_visit', date: 'x', metadata: { visitId: 'ov-1', authorEmployeeId: 'e-me' } }, 'e-me', today)).toBeNull();
  });

  it('the server sends whose plan it is and everything written on it', () => {
    const svc = API('agency', 'agency.service.ts');
    expect(svc).toContain('authorEmployeeId: v.employee.id,');
    expect(svc).toContain('summary: planWritten({ ...v, note: null }) ?? undefined,');
  });

  it('the History shows it on the row, above the row\'s link, for the person looking', () => {
    expect(dialog).toContain('const { user } = useAuth();');
    expect(dialog).toContain('const update = planUpdateOf(ev, user?.employee?.id, today);');
    expect(dialog).toContain('<Button component={RouterLink} to={update.href} size="small" variant="contained"');
    expect(dialog).toContain("color={update.overdue ? 'warning' : 'primary'} startIcon={<EditNoteIcon />}");
    expect(dialog).toContain("sx={{ position: 'relative', zIndex: 1 }}");
    expect(dialog).toContain('<Typography variant="caption" color="warning.main" fontWeight={700}>Overdue</Typography>');
  });

  it('the plan page goes straight to the step, once', () => {
    const visit = WEB('pages', 'VisitDetailPage.tsx');
    expect(visit).toContain("const toStep = params.get('update') === '1';");
    expect(visit).toContain("rest.delete('update');");
    expect(visit).toContain('setParams(rest, { replace: true });');
    expect(visit).toContain("requestAnimationFrame(() => formsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));");
    // a finished report's forms are folded: opened first, then scrolled to, as its Edit does
    expect(visit).toContain("if (written && plan.status === 'done') { scrollToForm.current = true; setFormsOpen(true); }");
    expect(visit).toContain('<Box ref={formsRef}');
  });
});
