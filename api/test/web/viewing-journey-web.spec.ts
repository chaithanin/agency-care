import { readFileSync } from 'fs';
import { join } from 'path';
import {
  STEP_STATE, agencyCustomersLink, journeyQuery, monthSoFar, nextStep, onTimeRate, stepTitle, type JourneyStep,
} from '../../../web/src/utils/viewingJourney';
import { linkOf, ruleFor } from '../../../web/src/utils/activityHistory';

/** Sales › Pipelines & Journeys (owner, 2026-12-15, #32): the page, its words, and how it is reached. */
const root = join(__dirname, '../../..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n');

const step = (seq: number, state: JourneyStep['state'], over: Partial<JourneyStep> = {}): JourneyStep => ({
  id: `s${seq}`, seq, kind: `${seq}`, label: `step ${seq}`, date: '2026-12-16', time: '14:00', dueAt: '', state,
  outcome: null, outcomeLabel: '', note: null, doneDate: null, taskId: null, mayWrite: ['overdue', 'due_today', 'upcoming'].includes(state), ...over,
});

describe('the words of a step', () => {
  it('has a look for every state the server can send', () => {
    const rules = read('api/src/viewing-journey/viewing-journey.rules.ts');
    const server = /export type StepState = ([^;]+);/.exec(rules)![1].match(/'([a-z_]+)'/g)!.map((s) => s.slice(1, -1));
    expect(Object.keys(STEP_STATE).sort()).toEqual(server.sort());
  });

  it('says what it is when pointed at', () => {
    expect(stepTitle(step(2, 'done', { label: '1 day', outcomeLabel: 'Still interested', note: 'call in Jan' }), (d) => `[${d}]`))
      .toBe('1 day · [2026-12-16], 14:00 · Done · Still interested · call in Jan');
  });

  it('the button offers the overdue step first, then today\'s, then the nearest one open', () => {
    expect(nextStep({ status: 'open', steps: [step(1, 'done'), step(2, 'upcoming'), step(3, 'overdue')] })!.id).toBe('s3');
    expect(nextStep({ status: 'open', steps: [step(1, 'upcoming'), step(2, 'due_today')] })!.id).toBe('s2');
    expect(nextStep({ status: 'open', steps: [step(1, 'done'), step(2, 'upcoming'), step(3, 'upcoming', { mayWrite: false })] })!.id).toBe('s2');
    expect(nextStep({ status: 'open', steps: [step(1, 'upcoming', { mayWrite: false })] })).toBeNull();
    expect(nextStep({ status: 'ended', steps: [step(1, 'overdue')] })).toBeNull();
  });
});

describe('the lists', () => {
  it('ask only for what was chosen', () => {
    expect(journeyQuery({ status: 'open', seller: '', attention: false })).toEqual({});
    expect(journeyQuery({ status: 'all', seller: 'u1', attention: true })).toEqual({ status: 'all', seller: 'u1', attention: '1' });
  });

  it('the seller report starts on this Bangkok month', () => {
    expect(monthSoFar(new Date('2026-11-30T18:00:00Z'))).toEqual({ from: '2026-12-01', to: '2026-12-01' });
    expect(onTimeRate({ stepsDue: 3, doneOnTime: 2 })).toBe('67%');
    expect(onTimeRate({ stepsDue: 0, doneOnTime: 0 })).toBe('—');
  });

  it('an agency opens on its Customers Brought tab', () => {
    expect(agencyCustomersLink('ag1')).toBe('/agencies/ag1?tab=Customers%20Brought');
  });
});

describe('how the page is reached', () => {
  const app = read('web/src/App.tsx');
  const layout = read('web/src/components/Layout.tsx');
  const page = read('web/src/pages/ViewingJourneysPage.tsx');
  const ctl = read('api/src/viewing-journey/viewing-journey.controller.ts');

  it('has its route and is on the Sales menu and the seller\'s menu, after Leads', () => {
    expect(app).toContain('<Route path="/deals/journeys" element={<ViewingJourneysPage />} />');
    const entry = "{ to: '/deals/journeys', label: 'Pipelines & Journeys', icon: <TimelineRoundedIcon /> }";
    expect(layout.split(entry)).toHaveLength(3);
    for (const at of [layout.indexOf(entry), layout.lastIndexOf(entry)]) {
      expect(layout.lastIndexOf("{ to: '/deals', label: 'Leads'", at)).toBeGreaterThan(at - 300);
    }
  });

  it('calls only the routes the server has', () => {
    expect(ctl).toContain("@Controller('viewing-journeys')");
    for (const [call, route] of [
      ["api.get<JourneyList>('/viewing-journeys'", '@Get()'],
      ["api.get<SellerReport>('/viewing-journeys/by-seller'", "@Get('by-seller')"],
      ["api.get<AgencyReport>('/viewing-journeys/by-agency')", "@Get('by-agency')"],
      ['url={`/viewing-journeys/steps/${writing.step.id}/outcome`}', "@Post('steps/:id/outcome')"],
      ['url={`/viewing-journeys/${ending.id}/end`}', "@Post(':id/end')"],
    ]) {
      expect(page).toContain(call);
      expect(ctl).toContain(route);
    }
  });

  it('says when its switch is off, and where to turn it on', () => {
    expect(page).toContain('data && !data.switchOn');
    expect(page).toContain('to="/notification-center"');
  });

  it('its History opens on the journey records, which open the page', () => {
    expect(ruleFor('/deals/journeys')!.entities).toEqual(['viewing_journey', 'viewing_journey_step']);
    expect(ruleFor('/deals')!.label).toBe('Leads');
    expect(linkOf('viewing_journey_step', 's1')).toBe('/deals/journeys');
  });
});
