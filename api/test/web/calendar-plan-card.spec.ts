import * as fs from 'fs';
import * as path from 'path';
import { CARD_TEXT_MAX } from '../../src/appointment/plan-card';
import { PLAN_CARDS_MAX } from '../../src/appointment/appointment.controller';
import { PLAN_CARDS_PER_REQUEST, type PlanCard, lastTopicText, planCardIds } from '../../../web/src/utils/planCard';

/**
 * #22 (owner, 2026-12-15): "the plan card should show the agency history, notes, files, logo, last
 * topic, planned topic, and who made the plan and when". The server's side is in
 * test/appointment/calendar-plan-cards.spec.ts; this holds the page to the rule that keeps a month of
 * the calendar light: the card is read when a day or a plan is opened, and the history and files only
 * when their button is pressed.
 */
const WEB = path.join(__dirname, '..', '..', '..', 'web', 'src');
const read = (...p: string[]) => fs.readFileSync(path.join(WEB, ...p), 'utf8');

const CARD: PlanCard = {
  createdBy: { id: 'u1', name: 'Khun Boss' }, createdAt: '2026-12-10T02:30:00.000Z', agencyLogo: null, agencyNote: null,
  agencyInSight: true, plannedTopic: 'Inform about new project',
  lastTopic: { planId: 'p0', date: '2026-12-01', by: 'Sam', text: 'Wants the new price list' },
};

describe('the ids the page asks cards for', () => {
  it('once each, blanks dropped, in one order, at most one request\'s worth - the server\'s cap', () => {
    expect(planCardIds(['b', 'a', '', null, 'b', undefined])).toEqual(['a', 'b']);
    expect(planCardIds(Array.from({ length: 300 }, (_, i) => `p${i}`))).toHaveLength(PLAN_CARDS_PER_REQUEST);
    expect(PLAN_CARDS_PER_REQUEST).toBe(PLAN_CARDS_MAX);
  });
});

describe('the last-topic line', () => {
  it('the day, who, and what was said', () => {
    expect(lastTopicText(CARD)).toBe('2026-12-01 · Sam: Wants the new price list');
    expect(lastTopicText(CARD, () => '1 Dec 2026')).toBe('1 Dec 2026 · Sam: Wants the new price list');
  });

  it('an activity with nothing written says so; a first visit says there was none', () => {
    expect(lastTopicText({ ...CARD, lastTopic: { ...CARD.lastTopic!, text: null, by: null } })).toBe('2026-12-01 - nothing written');
    expect(lastTopicText({ ...CARD, lastTopic: null })).toBe('No earlier activity at this agency');
    expect(lastTopicText(null)).toBe('No earlier activity at this agency');
  });

  it('the server cuts long text, so a card never grows without end', () => {
    expect(CARD_TEXT_MAX).toBeLessThanOrEqual(500);
  });
});

describe('the card on the page', () => {
  const card = read('components', 'PlanCardInfo.tsx');
  const page = read('pages', 'AppointmentPage.tsx');

  it('reads from its own route, in one request per set of plans', () => {
    expect(card).toContain("api.get<{ cards?: Record<string, PlanCard> }>('/appointments/plan-cards', { params: { ids: key } })");
    expect(card).toContain('const key = planCardIds(ids).join(\',\');');
  });

  it('shows the logo, who made the plan and when, the note, the planned and the last topic', () => {
    expect(card).toContain('<Avatar src={card.agencyLogo || undefined}');
    expect(card).toContain('Planned by');
    expect(card).toContain('{card.createdAt ? ` · ${formatDateTime(card.createdAt)}` : \'\'}');
    expect(card).toContain('<AgencyNoteBanner value={card.agencyNote} dense />');
    expect(card).toContain('<b>Planned topic:</b>');
    expect(card).toContain('<b>Last topic:</b> {lastTopicText(card, (d) => formatDate(d))}');
  });

  it('the history and the files load only when their button is pressed', () => {
    expect(card).toContain("{open === 'history' && agencyId && (");
    expect(card).toContain('<AgencyTimeline agencyId={agencyId} />');
    expect(card).toContain("{open === 'files' && <Box sx={{ mt: 1 }}><Attachments entity=\"visit_plan\" id={planId} readOnly dense /></Box>}");
    // the agency's history only for an agency the viewer may open (its route would refuse anyway)
    expect(card).toContain('{agencyId && card.agencyInSight && (');
  });

  it('a click inside the card does not also open the row it sits on', () => {
    expect(card).toContain('<Box onClick={keep}');
    expect(card).toContain('const keep = (e: MouseEvent) => e.stopPropagation();');
  });

  it('the calendar asks for a day\'s cards when the day opens, and one plan\'s when its dialog opens - never the month', () => {
    expect(page).toContain("const dayCards = usePlanCards(dayDetailOpen ? dayDetailEvents.filter((e) => e.sourceType === 'site_visit').map((e) => e.id) : []);");
    expect(page).toContain('const card = usePlanCards([planId]);');
    expect(page.match(/usePlanCards\(/g)).toHaveLength(2);
  });

  it('the Overview shows the card the dashboard already sent with the plan', () => {
    expect(page).toContain('{isPlan && a.planCard && (');
    expect(page).toContain('<PlanCardInfo card={a.planCard} planId={a.id} agencyId={a.agency?.id} agencyName={a.agency?.name} />');
  });
});
