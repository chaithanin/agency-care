import { EventsLineHandler } from '../../src/events/line.handler';
import { verifyLineLink } from '../../src/events/events.util';
import { MENUS, POSTBACK, buildRichMenuBody, gridBounds } from '../../src/line-rich-menu/rich-menu.definitions';

// 2026-12-12 (user): "เพิ่มแถบข้างบน สำหรับ register เข้างาน" - a band across the top of the OA's default
// rich menu that answers with the open events, each link tied to the LINE user who tapped it.

const USER = 'U' + 'a'.repeat(32);
const band = { type: 'postback', replyToken: 'r', source: { userId: USER }, postback: { data: `action=${POSTBACK.eventsList}` } };

function handler(events: { slug: string; nameEn: string }[]) {
  const findMany = jest.fn().mockResolvedValue(events);
  const prisma = { evtEvent: { findMany } } as never;
  return { h: new EventsLineHandler(prisma, {} as never), findMany };
}

describe('Events band on the default rich menu', () => {
  it('the band is the first area: the full width across the top, posting cems_events', () => {
    const def = MENUS.default;
    expect(def.topBand).toBeGreaterThan(0);
    expect(gridBounds(def)[0]).toEqual({ x: 0, y: 0, width: 2500, height: def.topBand });
    const body = buildRichMenuBody(def, 'https://agency.chaithanin.com');
    expect(body.areas).toHaveLength(3);
    expect(body.areas[0].action).toMatchObject({ type: 'postback', data: 'action=cems_events' });
    // the two link tiles keep their place and size below the band
    expect(body.areas[1].bounds).toEqual({ x: 0, y: def.topBand, width: 1250, height: 843 });
    expect(body.areas[2].bounds).toEqual({ x: 1250, y: def.topBand, width: 1250, height: 843 });
    expect(body.areas[1].action).toMatchObject({ type: 'uri', uri: 'https://agency.chaithanin.com/line-connection?openExternalBrowser=1' });
    expect(body.areas[2].action).toMatchObject({ type: 'postback', data: 'action=agency_link_help' });
  });

  it('the Events handler takes the band postback (and still nothing outside cems_ / #event)', () => {
    const { h } = handler([]);
    expect(h.handles(band)).toBe(true);
    expect(h.handles({ ...band, postback: { data: 'action=agency_link_help' } })).toBe(false);
  });

  it('answers with the open events, each link signed for the LINE user who tapped', async () => {
    const { h, findMany } = handler([{ slug: 'loveit-grand-opening', nameEn: 'LOVE it Grand Opening' }]);
    const text = await h.handle(band);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: 'published' }) }));
    expect(text).toContain('LOVE it Grand Opening');
    const lt = decodeURIComponent(/[?&]lt=([^&\s]+)/.exec(text)![1]);
    expect(verifyLineLink(lt)).toBe(USER);
    expect(text).toContain('/events/loveit-grand-opening');
  });

  it('says so when nothing is open', async () => {
    const { h } = handler([]);
    expect(await h.handle(band)).toBe('No events are open for registration right now.');
  });
});

describe('Events LINE replies (user, 2026-12-12: English, and only the registration link)', () => {
  it('the band reply has no link to the app itself, only each event\'s registration link', async () => {
    const { h } = handler([{ slug: 'loveit-grand-opening', nameEn: 'LOVE it Grand Opening' }]);
    const text = await h.handle(band);
    const links = text.match(/https?:\/\/\S+/g) ?? [];
    expect(links).toHaveLength(1);
    expect(links[0]).toMatch(/\/events\/loveit-grand-opening\?lt=/);
    expect(text).not.toMatch(/[\u0E00-\u0E7F]/);
  });

  it('guest messages are English even if an event asked for Thai', () => {
    const { confirmationMessage, welcomeMessage, reminderMessage, thankYouMessage, invitationMessage, evLang } = jest.requireActual('../../src/events/messages');
    const ev = { nameTh: 'งานเปิดตัว', nameEn: 'Grand Opening', startsAt: new Date('2026-12-18T03:00:00Z'), venue: 'Showroom', slug: 's', settings: { notificationLang: 'th' } };
    expect(evLang(ev)).toBe('en');
    const all = [...confirmationMessage(ev, 'https://x/t'), ...welcomeMessage(ev), ...reminderMessage(ev, 'https://x/t'), ...thankYouMessage(ev), ...invitationMessage(ev, 'inv1')];
    expect(JSON.stringify(all)).not.toMatch(/[\u0E00-\u0E7F]/);
    expect(JSON.stringify(all)).toContain('Grand Opening');
  });
});
