import { readFileSync } from 'fs';
import { join } from 'path';
import {
  SOLD_UNITS_DEFINITION, describePeriod, locationView, mangoFreshness, soldUnitsSummary,
} from '../../src/agency/sold-units.rules';

/**
 * FR16 - an advertising request that knows which agency it is for (2026-10-13).
 *
 * Acceptance: "Displayed history and sold count belong to the selected agency ID. Sold-unit count
 * includes its definition, reporting period and Mango freshness. Missing location is shown as
 * unverified, not guessed."
 *
 * ── What already existed ──────────────────────────────────────────────────────
 *
 * Nearly all of the request itself: `AdvertisingRequest` already captures objective, campaign type,
 * projects, period, budget, channels, audience and the approval chain, and the module already
 * reuses the shared approval workflow as FR16 proposed.
 *
 * `GET /agencies/:id/relationship` has always produced the sold-unit figures - and had no caller
 * anywhere in the product, so nothing ever showed them. `getTimeline` has always produced the
 * history. `Agency` already carries `logo`, `latitude`/`longitude`, `verificationStatus` and
 * `lastVerifiedAt`.
 *
 * ── What was missing ─────────────────────────────────────────────────────────
 *
 * The advertising screen showed the agency's NAME and nothing else. No logo, no map, no seller, no
 * history, no sold units - so an advertising budget was approved against an agency nobody on that
 * screen could see anything about.
 *
 * And the count, wherever it appeared, appeared bare. FR16 does not ask for a number; it asks for
 * three things about the number, which is the unusual and correct part of the requirement.
 *
 * ── Mango ────────────────────────────────────────────────────────────────────
 *
 * There is no Mango data in this database - no Mango table exists - and the credentials are known
 * unusable (the stored token is the literal `<token>`, and the base URL has three variables
 * collapsed into one value). So "Mango freshness" is answered honestly: not connected, and here is
 * what the figure is instead. Reporting a freshness timestamp for a system never read would be a
 * fabricated number on the one screen whose requirement is that its numbers explain themselves -
 * the same reasoning as the clause about not guessing a location.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('the count carries its own definition', () => {
  it('it states that only won deals count', () => {
    expect(SOLD_UNITS_DEFINITION).toContain('won stage');
    expect(SOLD_UNITS_DEFINITION).toContain('Held, reserved and cancelled deals are not counted');
  });

  it('and that a rental is never inside the sales figure (A2)', () => {
    // The owner's rule from 2026-10-08. Stating it is the point: a reader cannot otherwise tell
    // whether a lease has been folded into the number.
    expect(SOLD_UNITS_DEFINITION).toContain('never inside the sales figure');
  });

  it('the summary carries definition, period, source and Mango together', () => {
    const out = soldUnitsSummary(
      { count: 3, dealsWon: 2, salesValue: 1000, rentalValue: 0, rentalDeals: 0 },
      describePeriod(null, null),
      {},
    );
    expect(out.count).toBe(3);
    expect(out.definition).toBe(SOLD_UNITS_DEFINITION);
    expect(out.source).toBe('agency_care_deals');
    expect(out.period.label).toBeTruthy();
    expect(out.mango).toBeDefined();
  });
});

describe('the reporting period is always stated', () => {
  it('all time is still a period, and says so', () => {
    expect(describePeriod(null, null).label).toBe('All time, since this agency was added');
  });

  it('a closed range reads as a range', () => {
    expect(describePeriod('2026-01-01', '2026-03-31').label).toBe('2026-01-01 to 2026-03-31');
  });

  it('an open end reads as "to today", not as a blank', () => {
    expect(describePeriod('2026-01-01', null).label).toBe('2026-01-01 to today');
    expect(describePeriod(null, '2026-03-31').label).toBe('Everything up to 2026-03-31');
  });

  it('a nonsense date is treated as absent rather than printed back', () => {
    expect(describePeriod('not-a-date', null)).toEqual({ from: null, to: null, label: 'All time, since this agency was added' });
  });

  it('a Date works as well as a string', () => {
    expect(describePeriod(new Date('2026-02-02T10:00:00Z'), null).from).toBe('2026-02-02');
  });
});

describe('Mango freshness is answered honestly', () => {
  it('a placeholder token means not connected', () => {
    const out = mangoFreshness({ MANGO_API_TOKEN: '<token>', MANGO_BASE_URL: 'https://mango.example' });
    expect(out.connected).toBe(false);
    expect(out.asOf).toBeNull();
    expect(out.note).toContain('not connected');
  });

  it('a missing token means not connected', () => {
    expect(mangoFreshness({}).connected).toBe(false);
    expect(mangoFreshness({ MANGO_BASE_URL: 'https://mango.example' }).connected).toBe(false);
  });

  it('a base URL with whitespace is the known-corrupt form and counts as not connected', () => {
    // Three variables collapsed into one value. Treating that as configured would report a live
    // integration that cannot answer.
    const out = mangoFreshness({ MANGO_API_TOKEN: 'real-token', MANGO_BASE_URL: 'https://a https://b x' });
    expect(out.connected).toBe(false);
  });

  it('never invents a timestamp, even when configured', () => {
    // No Mango figures are stored anywhere, so there is nothing to date.
    const out = mangoFreshness({ MANGO_API_TOKEN: 'real-token', MANGO_BASE_URL: 'https://mango.example' });
    expect(out.connected).toBe(true);
    expect(out.asOf).toBeNull();
    expect(out.note).toContain('no Mango figures are stored yet');
  });

  it('either way it says where the figure actually came from', () => {
    for (const env of [{}, { MANGO_API_TOKEN: 'real-token', MANGO_BASE_URL: 'https://mango.example' }]) {
      expect(mangoFreshness(env).note).toContain('Agency Care');
    }
  });
});

describe('a location is never guessed', () => {
  it('no coordinates reads as not verified, with no map link', () => {
    const out = locationView({});
    expect(out.status).toBe('missing');
    expect(out.mapUrl).toBeNull();
    expect(out.label).toContain('not verified');
  });

  it('coordinates that were verified say so', () => {
    const out = locationView({ latitude: 7.8, longitude: 98.3, verificationStatus: 'verified', lastVerifiedAt: '2026-09-01T00:00:00Z' });
    expect(out.status).toBe('verified');
    expect(out.mapUrl).toBe('https://www.google.com/maps/search/?api=1&query=7.8,98.3');
    expect(out.verifiedAt).toBe('2026-09-01T00:00:00.000Z');
  });

  it('coordinates nobody checked get the map AND the warning', () => {
    // An unchecked pin on a map reads as a confirmed address, which is the failure mode here.
    const out = locationView({ latitude: 7.8, longitude: 98.3, verificationStatus: 'not_verified' });
    expect(out.status).toBe('recorded_not_verified');
    expect(out.mapUrl).toContain('7.8,98.3');
    expect(out.label).toContain('NOT verified');
  });

  it('the other verification states are named rather than flattened', () => {
    for (const st of ['need_review', 'incorrect', 'updated']) {
      const out = locationView({ latitude: 1, longitude: 2, verificationStatus: st });
      expect(out.status).toBe('recorded_not_verified');
      expect(out.label).toContain(st.replace(/_/g, ' '));
    }
  });

  it('half a coordinate pair is not a location', () => {
    expect(locationView({ latitude: 7.8 }).status).toBe('missing');
    expect(locationView({ longitude: 98.3 }).status).toBe('missing');
  });

  it('nothing is derived from the written address', () => {
    /**
     * The rule is that nothing LOOKS UP an address, not that the word never appears - my first
     * version banned the substring "geocode" and failed on the comment explaining why there is no
     * geocoding. Same trap as a test matching a decorator inside a doc comment.
     *
     * So: the module imports nothing (it cannot call out), and the map link is built only from the
     * stored coordinates. An address alone can never produce a pin.
     */
    const src = SRC('agency', 'sold-units.rules.ts');
    expect(src).not.toMatch(/^import /m);
    expect(src).toContain('const mapUrl = `https://www.google.com/maps/search/?api=1&query=${a.latitude},${a.longitude}`;');
    expect(locationView({ latitude: null, longitude: null, verificationStatus: 'verified' }).mapUrl).toBeNull();
    // Even a verified status cannot conjure a link without coordinates.
    expect(locationView({ verificationStatus: 'verified' }).status).toBe('missing');
  });
});

describe('one call, one agency id', () => {
  const svc = SRC('agency', 'agency.service.ts');

  it('the context is read for the id that was asked for', () => {
    expect(svc).toContain('async adContext(user: RequestUser, id: string, limit = 8) {');
    expect(svc).toContain('await this.assertAgencyAccess(id, user);');
  });

  it('it reuses relationship() rather than recomputing the sold units', () => {
    // Two places computing "units sold" is how one agency gets two different numbers.
    expect(svc).toContain('this.relationship(user, id),');
    expect(svc).toContain('soldUnits: relationship.soldUnits,');
  });

  it('it reuses the timeline rather than a second history query', () => {
    expect(svc).toContain('this.getTimeline(id, undefined, user)');
  });

  it('a missing agency is refused, not answered with blanks', () => {
    expect(svc).toContain("if (!agency) throw new NotFoundException('Agency not found');");
  });

  it('a failed history or seller lookup still returns the rest', () => {
    const at = svc.indexOf('async adContext(');
    const body = svc.slice(at, at + 3000);
    expect(body).toContain('.catch(() => ({ events: [] as unknown[] }))');
    expect(body).toContain('isActive: true');
  });

  it('only sellers currently assigned are listed', () => {
    // A seller who handed the agency over is not who an advertising request should be routed to.
    const at = svc.indexOf('agencyAssignment.findMany({');
    expect(svc.slice(at, at + 200)).toContain('isActive: true');
  });

  it('the route exists and takes a bounded limit', () => {
    const ctrl = SRC('agency', 'agency.controller.ts');
    expect(ctrl).toContain("@Get(':id/ad-context')");
    expect(ctrl).toContain('Math.min(30, Math.trunc(n))');
  });
});

describe('relationship() gained the metadata without changing what it had', () => {
  const svc = SRC('agency', 'agency.service.ts');

  it('unitsSold is still returned exactly as before', () => {
    // The count moved into agency-master.rules on 2026-12-10, so the Master Agency list counts with
    // the same line as this page. The line itself is unchanged: a won deal counts its units, 1 when unset.
    const rules = SRC('agency', 'agency-master.rules.ts');
    expect(rules).toContain('unitsSold: deals.reduce((n, d) => n + (d.unitCount ?? 1), 0),');
    expect(svc).toContain('const won = wonDealFigures(await this.withProjectNames(wonDeals));');
    expect(svc).toContain('      unitsSold,\n');
  });

  it('and the explained version sits beside it', () => {
    expect(svc).toContain('soldUnits: soldUnitsSummary(');
  });
});

describe('the screen shows it, for the selected agency only', () => {
  const ui = WEB('pages', 'AdvertisingRequestsPage.tsx');

  it('the context is fetched per agency id', () => {
    expect(ui).toContain('api.get<AdContext>(`/agencies/${want}/ad-context`)');
  });

  it('it is cleared the moment the agency changes', () => {
    // Context left over from the previous choice is worse than none: it is somebody else's sales
    // figure under this agency's name.
    expect(ui).toContain("setCtx(null); setCtxErr('');");
    expect(ui).toContain('}, [f.agencyId]);');
  });

  it('a late response for the previous agency is discarded', () => {
    expect(ui).toContain('if (!cancelled && want === f.agencyId) setCtx(r.data);');
    expect(ui).toContain('return () => { cancelled = true; };');
  });

  it('the logo is shown, and its absence is shown as absence', () => {
    expect(ui).toContain('ctx.agency.logo');
    expect(ui).toContain('No logo');
  });

  it('the location chip is coloured by whether it was verified', () => {
    expect(ui).toContain("ctx.location.status === 'verified' ? 'success'");
    expect(ui).toContain('{ctx.location.mapUrl && (');
  });

  it('the assigned seller is named, and "nobody" is said out loud', () => {
    expect(ui).toContain("'nobody assigned'");
  });

  it('the count never appears without period, definition and Mango note', () => {
    expect(ui).toContain('Period: {ctx.soldUnits.period.label}');
    expect(ui).toContain('{ctx.soldUnits.definition}');
    expect(ui).toContain('{ctx.soldUnits.mango.note}');
  });

  it('a not-connected Mango note is coloured as a caveat, not as normal text', () => {
    expect(ui).toContain("color={ctx.soldUnits.mango.connected ? 'text.secondary' : 'warning.main'}");
  });

  it('rental value appears only when there is a rental', () => {
    expect(ui).toContain('{ctx.soldUnits.rentalDeals > 0 &&');
  });

  it('the history says how much of it is being shown', () => {
    expect(ui).toContain('({ctx.history.length} of {ctx.historyTotal})');
  });

  it('a failed context load is reported, not left blank', () => {
    expect(ui).toContain("Could not load this agency's details");
  });
});

describe('attachments on the request', () => {
  it('the advertising request is attachable through the shared store', () => {
    expect(SRC('attachments', 'attachments.rules.ts')).toContain("'advertising_request',");
    // not pinned as the LAST entry any more: the assessment FRS added two kinds after it
    expect(WEB('components', 'Attachments.tsx')).toContain("| 'advertising_request'");
  });

  it('the shared component is what renders it - not a second uploader', () => {
    const ui = WEB('pages', 'AdvertisingRequestsPage.tsx');
    expect(ui).toContain('<Attachments entity="advertising_request" id={initial.id}');
  });

  it('a NEW request holds what is chosen and sends it once the request exists', () => {
    // Files are keyed by the record id, and there is no id until it is created. This used to say
    // "create the request first, then reopen it"; since 2026-11-18 the form keeps the files and
    // sends them the moment the save returns an id (request-photos.spec.ts).
    const ui = WEB('pages', 'AdvertisingRequestsPage.tsx');
    expect(ui).not.toContain('Create the request first, then reopen it to attach artwork and files.');
    expect(ui).toContain('<PendingAttachments files={pending} onChange={setPending}');
    expect(ui).toContain("await uploadPending('advertising_request', made.data.id, pending)");
  });
});
