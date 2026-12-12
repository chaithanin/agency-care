import { ACTIVITY_KINDS, ACTIVITY_KIND_DEFS, kindOf, planFieldsFor, REMOTE_KINDS } from './activity-kinds';
import { WORKFLOW_TEMPLATES } from './visit-workflow.service';
import * as fs from 'fs';
import * as path from 'path';

describe('activity kinds', () => {
  it('defines all 11 requested kinds, each running on a real workflow template', () => {
    expect(ACTIVITY_KINDS).toHaveLength(11);
    for (const k of ACTIVITY_KINDS) expect(WORKFLOW_TEMPLATES[ACTIVITY_KIND_DEFS[k].template]).toBeDefined();
  });

  it('the four remote kinds cover call/text × outbound/inbound', () => {
    expect(REMOTE_KINDS.sort()).toEqual(['agency_called_us', 'agency_texted_us', 'call_agency', 'text_agency']);
    expect(ACTIVITY_KIND_DEFS.agency_called_us).toMatchObject({ channel: 'call', direction: 'inbound' });
    expect(ACTIVITY_KIND_DEFS.text_agency).toMatchObject({ channel: 'text', direction: 'outbound' });
  });

  it('legacy "Call / Text" rows map safely to the new kinds without a data rewrite', () => {
    expect(kindOf({ workflowTemplate: 'call_appointment', communicationType: 'call' })).toBe('call_agency');
    expect(kindOf({ workflowTemplate: 'call_appointment', communicationType: 'text' })).toBe('text_agency');
    expect(kindOf({ workflowTemplate: 'call_appointment', communicationType: null })).toBeNull();
    expect(kindOf({ workflowTemplate: 'routine_visit' })).toBe('visit_agency_office');
    expect(kindOf({ workflowTemplate: null })).toBe('visit_agency_office');
    expect(kindOf({ workflowTemplate: 'onboarding' })).toBe('new_agency');
    expect(kindOf({ activityKind: 'agency_texted_us', workflowTemplate: 'call_appointment' })).toBe('agency_texted_us');
  });

  it('planFieldsFor routes to the right template', () => {
    expect(planFieldsFor('orientation').workflowTemplate).toBe('routine_visit');
    expect(planFieldsFor('text_agency').workflowTemplate).toBe('call_appointment');
  });

  it('the web mirror lists exactly the same keys', () => {
    const file = path.resolve(__dirname, '../../../web/src/constants/activityKinds.ts');
    if (!fs.existsSync(file)) return; // api built on its own
    const src = fs.readFileSync(file, 'utf8');
    for (const k of ACTIVITY_KINDS) expect(src).toContain(`'${k}'`);
    const webKeys = [...src.matchAll(/\{\s*key: '([a-z_]+)'/g)].map((m) => m[1]);
    expect(webKeys.sort()).toEqual([...ACTIVITY_KINDS].sort());
  });
});

describe('nextKindFor', () => {
  // imported lazily so the file's top import list stays stable
  const { nextKindFor } = require('./activity-kinds');
  it('call again is always an outbound call by us', () => {
    expect(nextKindFor('agency_called_us', 'call_again')).toBe('call_agency');
    expect(nextKindFor('text_agency', 'call_again')).toBe('text_agency');
    expect(nextKindFor('orientation', 'call_again')).toBe('call_agency');
  });
  it('inbound kinds become the outbound equivalent for other actions', () => {
    expect(nextKindFor('agency_texted_us', 'send_price')).toBe('text_agency');
    expect(nextKindFor('walk_in_customer', 'other')).toBe('old_customer');
  });
  it('maps visit / bring-customer / training', () => {
    expect(nextKindFor('call_agency', 'visit_again')).toBe('visit_agency_office');
    expect(nextKindFor('call_agency', 'bring_customer')).toBe('new_customer_by_agency');
    expect(nextKindFor(null, 'training')).toBe('orientation');
  });
});
