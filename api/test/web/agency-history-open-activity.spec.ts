import { readFileSync } from 'fs';
import { join } from 'path';
import { eventHref, withUpcoming } from '../../../web/src/utils/timelineEvents';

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
    expect(page).toContain("import { eventHref, withUpcoming } from '../utils/timelineEvents';");
    expect(page).toContain("import { Link as RouterLink, useNavigate, useSearchParams} from 'react-router-dom';");
    expect(dialog).toContain('const href = eventHref(ev);');
    expect(WEB('components', 'AgencyTimeline.tsx')).toContain('const href = eventHref(e);');
  });

  it('a row with somewhere to go is a link to it, with a mark that says so', () => {
    expect(dialog).toContain('<Box key={i} component={RouterLink} to={href} aria-label={`Open: ${ev.description}`}');
    expect(dialog).toContain("'&:hover': { bgcolor: 'action.hover' },");
    expect(dialog).toContain('? <ChevronRightIcon fontSize="small" color="action"');
    // a row without the arrow keeps its room, so the dates line up
    expect(dialog).toContain(': <Box sx={{ width: 20, flexShrink: 0 }} />}');
  });

  it('a row with nowhere to go stays as it was, not a link that goes nowhere', () => {
    expect(eventHref({ type: 'task', date: 'x', metadata: { title: 'Call back' } })).toBeNull();
    expect(dialog).toContain('return href ? (');
    expect(dialog).toContain("<Box key={i} sx={{ display: 'flex', gap: 2, mb: 1, pt: 1, px: 1, mx: -1 }}>{row}</Box>");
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
