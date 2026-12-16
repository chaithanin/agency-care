import { readFileSync } from 'fs';
import { join } from 'path';
import { eventHref, eventLabel, TIMELINE_TYPES } from '../../../web/src/utils/timelineEvents';

/**
 * FR15, the rest - promotions in the agency's own history (2026-10-13).
 *
 * The clause: "show executed activity attachments in reporting and agency history", and
 * "Attachments appear in the linked activity once."
 *
 * ── A correction to my own audit ──────────────────────────────────────────────
 *
 * I reported that photos and files on promotions and templates "were not possible yet". That was
 * wrong. `ATTACHABLE` in attachments.rules.ts has carried `agency_promotion` and
 * `promotion_template` all along, and BOTH screens already render the shared `<Attachments>`
 * component - AgencyPromotionDetailPage under "Photos and files", and the templates page once a
 * template has been saved. I had grepped for "attachment" inside `src/agency-promotion/` only, and
 * the capability lives in the shared module, so my search could not have found it. Nothing needed
 * building there and nothing was changed there.
 *
 * ── What was genuinely missing ────────────────────────────────────────────────
 *
 * The agency timeline had no promotion events at all. Twelve kinds of event, and a promotion
 * issued to this agency left no trace on the one page meant to show everything that happened with
 * it - so the attachments on it could not appear there either, because the activity itself did not.
 *
 * Attachments are shown as NAMES and a count, not as thumbnails. Promotion files live in private
 * storage behind an auth-gated proxy; naming them says what the promotion carried, and the entry
 * opens the record where the files already work. That also keeps "attachments appear in the linked
 * activity once" true - they are stored and served in exactly one place.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('what was already built, and stays untouched', () => {
  it('both promotion entities were always attachable', () => {
    const rules = SRC('attachments', 'attachments.rules.ts');
    expect(rules).toContain("'agency_promotion',");
    expect(rules).toContain("'promotion_template',");
  });

  it('the promotion record already has a working file panel', () => {
    expect(WEB('pages', 'AgencyPromotionDetailPage.tsx'))
      .toContain('<Attachments entity="agency_promotion" id={promo.id} label="Files" dense />');
  });

  it('so does the template, once it has been saved - and before, through the shared picker', () => {
    const ui = WEB('pages', 'AgencyPromotionTemplatesPage.tsx');
    expect(ui).toContain('<Attachments entity="promotion_template" id={editing.id}');
    // (owner, 2026-12-15: "Promotion template. Attach files") A new template takes files in the
    // shared PendingAttachments picker and sends them through the shared route once it has an id.
    expect(ui).not.toContain('Save the template first');
    expect(ui).toContain("uploadPending('promotion_template', data.id, pendingFiles)");
  });

  it('nothing was added to the promotion module to duplicate it', () => {
    // Two ways to attach a file to one record is how the same file appears twice - the thing the
    // acceptance asks not to happen.
    const svc = SRC('agency-promotion', 'agency-promotion.service.ts');
    expect(svc).not.toContain('attachment');
    expect(svc).not.toContain('Attachment');
  });
});

describe('promotions reach the agency timeline', () => {
  const svc = SRC('agency', 'agency.service.ts');

  it('they are fetched for the agency', () => {
    expect(svc).toContain('this.prisma.agencyPromotion.findMany({');
    // (2026-12-12: the plans are read in two, up to today and after it - timeline-activity.rules)
    expect(svc).toContain('const [agency, pastVisits, aheadVisits, auditEntries, assignments, bookings, officeVisits, promotions] = await Promise.all([');
  });

  it('an unreadable promotion table does not take the whole timeline down', () => {
    // The rest of the history is more use than an error page.
    const at = svc.indexOf('this.prisma.agencyPromotion.findMany({');
    expect(svc.slice(at, at + 900)).toContain('.catch(() => [] as any[])');
  });

  it('an event is emitted per promotion', () => {
    expect(svc).toContain("type: 'promotion',");
    expect(svc).toContain('promotionId: pr.id,');
  });

  it('dated by when it reached the agency, not when typing started', () => {
    // A draft has no publish date and sits at its creation - correct, it is in the history as a
    // draft, which is what `published: false` says.
    expect(svc).toContain('date: new Date(pr.publishedAt ?? pr.createdAt).toISOString(),');
    expect(svc).toContain('published: !!pr.publishedAt,');
  });
});

describe('the attachments on a promotion show up in the history', () => {
  const svc = SRC('agency', 'agency.service.ts');

  it('counted from the shared attachments table, not a second store', () => {
    expect(svc).toContain("where: { entity: 'agency_promotion', entityId: { in: promoIds } },");
  });

  it('only when there are promotions to count them for', () => {
    // An `in: []` query is a round trip that can only return nothing.
    expect(svc).toContain('if (promoIds.length) {');
  });

  it('both a count and the first few names are carried', () => {
    expect(svc).toContain('attachmentCount: attachCounts.get(pr.id) ?? 0,');
    expect(svc).toContain('attachmentNames: attachNames.get(pr.id) ?? [],');
  });

  it('the name list is capped, so one promotion cannot flood the payload', () => {
    expect(svc).toContain('if (names.length < 5) names.push(f.name);');
  });

  it('a failed file query leaves the promotions showing, without their counts', () => {
    const at = svc.indexOf("where: { entity: 'agency_promotion'");
    expect(svc.slice(at, at + 400)).toContain('.catch(() => [] as { entityId: string; name: string }[])');
  });

  it('the timeline renders the names and says how many more there are', () => {
    const ui = WEB('components', 'AgencyTimeline.tsx');
    expect(ui).toContain('Files: {attachedNames.join(\', \')}');
    expect(ui).toContain('attachedCount > attachedNames.length');
  });
});

describe('the entry reads as something, and opens the record', () => {
  const ev = (metadata: Record<string, unknown>) => ({ type: 'promotion', date: '2026-10-13T00:00:00.000Z', metadata });

  it('it opens the promotion, where its files already work', () => {
    expect(eventHref(ev({ promotionId: 'p1' }))).toBe('/agency-care/promotions/p1');
  });

  it('that route is the one the app actually has', () => {
    expect(WEB('App.tsx')).toContain('<Route path="/agency-care/promotions/:id" element={<AgencyPromotionDetailPage />} />');
  });

  it('an id is encoded, not pasted into the path', () => {
    expect(eventHref(ev({ promotionId: 'a/b' }))).toBe('/agency-care/promotions/a%2Fb');
  });

  it('no id means no link rather than a link that goes nowhere', () => {
    expect(eventHref(ev({}))).toBeNull();
    expect(eventHref(ev({ promotionId: '  ' }))).toBeNull();
  });

  it('the title carries the document number', () => {
    expect(eventLabel(ev({ promotionNumber: 'AGP-2026-0007' })).title).toBe('Promotion AGP-2026-0007');
  });

  it('a missing number does not leave a dangling word', () => {
    expect(eventLabel(ev({})).title).toBe('Promotion');
  });

  it('the detail names the type, the offers and the files', () => {
    const d = eventLabel(ev({
      title: 'Q4 VIP', promotionType: 'cash_bonus', offers: ['50,000 THB'],
      published: true, attachmentCount: 2,
    })).detail;
    expect(d).toContain('Q4 VIP');
    expect(d).toContain('Cash bonus');
    expect(d).toContain('50,000 THB');
    expect(d).toContain('2 file(s)');
  });

  it('a draft says so, and a published one does not say the opposite', () => {
    expect(eventLabel(ev({ title: 'X', published: false })).detail).toContain('not published yet');
    expect(eventLabel(ev({ title: 'X', published: true })).detail).not.toContain('not published');
  });

  it('an unknown promotion type is shown as it was stored, not dropped', () => {
    expect(eventLabel(ev({ title: 'X', promotionType: 'something_new' })).detail).toContain('something_new');
  });

  it('no attachments means the line does not mention files at all', () => {
    expect(eventLabel(ev({ title: 'X', published: true, attachmentCount: 0 })).detail).not.toContain('file');
  });

  it('it has its own colour, so it is not mistaken for a visit', () => {
    expect(eventLabel(ev({})).color).toBe('#d81b60');
  });

  it('empty metadata does not throw', () => {
    expect(() => eventLabel({ type: 'promotion', date: 'x' })).not.toThrow();
  });
});

describe('the history filter can reach them', () => {
  it('Promotion is an option', () => {
    // An event type the server sends and the filter list omits is an event nobody can isolate.
    expect(TIMELINE_TYPES.some((t) => t.key === 'promotion' && t.label === 'Promotion')).toBe(true);
  });

  it('every filter option is a type the label function knows', () => {
    for (const t of TIMELINE_TYPES) {
      const out = eventLabel({ type: t.key, date: 'x', metadata: {} });
      expect(out.title).not.toBe(t.key); // the default branch returns the raw type as the title
    }
  });
});
