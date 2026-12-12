import {
  AUDIENCES, MENUS, agencyPromotionsText, appUri, audienceFor, availableUnitsText, buildRichMenuBody,
  gridBounds, isLineUserId, partitionLineUserIds, planLinks, salesContactText, shouldAlertSeller, validateDefinition,
} from './rich-menu.definitions';

describe('LINE user ids', () => {
  const good = 'U1234567890abcdef1234567890abcdef';

  it('accepts a real id and trims surrounding space', () => {
    expect(isLineUserId(good)).toBe(true);
    expect(partitionLineUserIds([` ${good} `]).valid).toEqual([good]);
  });

  it('rejects the values that made LINE refuse the whole batch', () => {
    for (const bad of ['', '   ', 'U123', 'nope', good.slice(1), `${good}0`, null, undefined, 42]) {
      expect(isLineUserId(bad)).toBe(false);
    }
  });

  it('keeps the good ids, reports the bad ones, and de-duplicates', () => {
    const other = 'Uffffffffffffffffffffffffffffffff';
    const r = partitionLineUserIds([good, '', good, other, 'line-id-not-set', null]);
    expect(r.valid).toEqual([good, other]);
    expect(r.invalid).toEqual(['', 'line-id-not-set']);
  });
});

describe('menu definitions', () => {
  it('all three menus pass LINE limits', () => {
    for (const a of AUDIENCES) expect(validateDefinition(MENUS[a])).toEqual([]);
  });

  it('flags a broken definition', () => {
    const bad = { ...MENUS.staff, chatBarText: 'A chat bar text that is too long', actions: MENUS.staff.actions.slice(0, 5) };
    expect(validateDefinition(bad).length).toBe(2);
  });

  it('grid covers every pixel with no gaps or overlaps', () => {
    for (const a of AUDIENCES) {
      const def = MENUS[a];
      const b = gridBounds(def);
      expect(b).toHaveLength(def.cols * def.rows + (def.topBand ? 1 : 0));
      expect(b).toHaveLength(def.actions.length);
      expect(b.reduce((s, x) => s + x.width * x.height, 0)).toBe(def.size.width * def.size.height);
      for (const x of b) {
        expect(x.x + x.width).toBeLessThanOrEqual(def.size.width);
        expect(x.y + x.height).toBeLessThanOrEqual(def.size.height);
      }
    }
  });

  it('staff links open the app in the external browser', () => {
    expect(appUri('https://agency.chaithanin.com/', '/my-day')).toBe('https://agency.chaithanin.com/my-day?openExternalBrowser=1');
    expect(appUri('https://x.test', '/tasks?tab=mine')).toBe('https://x.test/tasks?tab=mine&openExternalBrowser=1');
    const body = buildRichMenuBody(MENUS.staff, 'https://agency.chaithanin.com');
    expect(body.areas[0].action).toEqual({ type: 'uri', label: 'My Day', uri: 'https://agency.chaithanin.com/my-day?openExternalBrowser=1' });
  });

  it('agency buttons are postbacks — agencies have no app login', () => {
    const body = buildRichMenuBody(MENUS.agency, 'https://agency.chaithanin.com');
    expect(body.areas.every((a) => a.action.type === 'postback')).toBe(true);
  });
});

describe('audienceFor', () => {
  it('staff wins, then agency, else default', () => {
    expect(audienceFor({ employeeLinked: true, agencyLinked: true })).toBe('staff');
    expect(audienceFor({ employeeLinked: false, agencyLinked: true })).toBe('agency');
    expect(audienceFor({ employeeLinked: false, agencyLinked: false })).toBe('default');
  });
});

describe('planLinks', () => {
  const published = { staff: 'rm-staff-2', agency: 'rm-agency-1', default: 'rm-default-1' };

  it('links new users and re-links users on an old menu version', () => {
    const plan = planLinks(
      new Map([['U1', 'staff'], ['U2', 'agency'], ['U3', 'staff']]),
      new Map([['U3', { audience: 'staff', richMenuId: 'rm-staff-1' }]]),
      published,
    );
    expect(plan.link.map((l) => [l.lineUserId, l.richMenuId]).sort()).toEqual([['U1', 'rm-staff-2'], ['U2', 'rm-agency-1'], ['U3', 'rm-staff-2']]);
    expect(plan.unlink).toEqual([]);
  });

  it('leaves correctly linked users alone', () => {
    const plan = planLinks(new Map([['U1', 'staff']]), new Map([['U1', { audience: 'staff', richMenuId: 'rm-staff-2' }]]), published);
    expect(plan).toEqual({ link: [], unlink: [] });
  });

  it('unlinks users who are no longer linked (they fall back to the default menu)', () => {
    const plan = planLinks(new Map(), new Map([['U9', { audience: 'agency', richMenuId: 'rm-agency-1' }]]), published);
    expect(plan.unlink).toEqual(['U9']);
  });

  it('moves an agency user who became staff', () => {
    const plan = planLinks(new Map([['U5', 'staff']]), new Map([['U5', { audience: 'agency', richMenuId: 'rm-agency-1' }]]), published);
    expect(plan.link).toEqual([{ lineUserId: 'U5', audience: 'staff', richMenuId: 'rm-staff-2' }]);
    expect(plan.unlink).toEqual([]);
  });

  it('does nothing for an audience whose menu is not published', () => {
    const plan = planLinks(new Map([['U1', 'agency']]), new Map(), { staff: 'rm-staff-2' });
    expect(plan).toEqual({ link: [], unlink: [] });
  });
});

describe('agency replies', () => {
  it('lists promotions with dates and contact, capped at 5', () => {
    const promos = Array.from({ length: 7 }, (_, i) => ({
      title: `Promo ${i + 1}`, startDate: new Date('2026-09-01'), endDate: new Date('2026-09-30'), contactPerson: 'Nok', contactPhone: '081',
    }));
    const t = agencyPromotionsText('Sun Realty', promos);
    expect(t).toContain('Promo 5');
    expect(t).not.toContain('Promo 6');
    expect(t).toContain('+2 more');
    expect(t).toContain('Nok · 081');
  });

  it('says so plainly when there are no promotions', () => {
    expect(agencyPromotionsText('Sun Realty', [])).toContain('no active promotions');
  });

  it('summarises available units by project and hides sold-out projects', () => {
    const t = availableUnitsText([
      { project: 'Tower A', available: 12, hotDeals: 2 },
      { project: 'Tower B', available: 0, hotDeals: 0 },
      { project: 'Tower C', available: 3, hotDeals: 1 },
    ]);
    expect(t).toContain('15 in 2 projects');
    expect(t).toContain('Tower A: 12 available (🔥 2 hot deals)');
    expect(t).toContain('Tower C: 3 available (🔥 1 hot deal)');
    expect(t).not.toContain('Tower B');
  });

  it('contact reply covers no seller, a fresh alert and a repeat tap', () => {
    expect(salesContactText('Sun', [], true)).toContain("doesn't have a sales contact");
    expect(salesContactText('Sun', [{ name: 'Nok', phone: '081' }], true)).toContain('We have let them know');
    expect(salesContactText('Sun', [{ name: 'Nok' }], false)).toContain('a moment ago');
  });

  it('alerts the seller at most once per hour per agency', () => {
    const now = 10_000_000;
    expect(shouldAlertSeller(undefined, now)).toBe(true);
    expect(shouldAlertSeller(now - 5 * 60_000, now)).toBe(false);
    expect(shouldAlertSeller(now - 61 * 60_000, now)).toBe(true);
  });
});
