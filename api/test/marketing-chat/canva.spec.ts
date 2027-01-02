import { CANVA_LINKS, canvaAnswer, canvaConnector } from '../../src/marketing-chat/marketing-chat.canva';
import type { PageContext } from '../../src/marketing-chat/marketing-chat.rules';

/**
 * Canva, links first (owner, 2027-01-02: "Links first, account later"): the chat attaches a Canva
 * design link to the open item, opens a design or Canva's Content Planner in a new tab, and hands on
 * nothing that is not a Canva link. No Canva account is connected yet: the seam says so.
 */

const DESIGN = 'https://www.canva.com/design/DAGabc123/edit';
const item = (form: Record<string, string> = {}): PageContext => ({ path: '/marketing/content', item: { id: 'i1', status: 'draft', form } });
const none: PageContext = { path: '/marketing/content', item: null };

describe('Canva links', () => {
  it('attach: the open item\'s Canva box is filled (Save still needed)', () => {
    const a = canvaAnswer({ action: 'attach', url: DESIGN }, item());
    expect(a.fill).toEqual({ canvaUrl: DESIGN });
    expect(a.text).toMatch(/Press Save/);
    expect(a.cards[0]).toMatchObject({ kind: 'link', url: DESIGN, external: true });
  });

  it('a link given while an item is open is attached even without the word', () => {
    expect(canvaAnswer({ url: DESIGN }, item()).fill).toEqual({ canvaUrl: DESIGN });
  });

  it('attach with no item open: asks to open the item, fills nothing', () => {
    const a = canvaAnswer({ action: 'attach', url: DESIGN }, none);
    expect(a.fill).toBeNull();
    expect(a.text).toMatch(/Open the item/);
  });

  it('only Canva links: anything else is refused in words and never opened', () => {
    for (const url of ['https://evil.example/design/x/edit', 'http://www.canva.com/design/DAGabc123/edit', 'javascript:alert(1)']) {
      const a = canvaAnswer({ action: 'attach', url }, item());
      expect(a.fill).toBeNull();
      expect(a.cards).toEqual([]);
      expect(a.problems).toHaveLength(1);
    }
  });

  it('open: the link given, else the item\'s own', () => {
    expect(canvaAnswer({ action: 'open' }, item({ canvaUrl: DESIGN })).cards[0].url).toBe(DESIGN);
    expect(canvaAnswer({ action: 'open' }, item()).text).toMatch(/no Canva link yet/);
  });

  it('planner: Canva\'s Content Planner in a new tab, the address in one place', () => {
    const a = canvaAnswer({ action: 'planner' }, none);
    expect(a.cards).toEqual([expect.objectContaining({ url: CANVA_LINKS.planner, external: true })]);
    expect(CANVA_LINKS.planner).toMatch(/^https:\/\/www\.canva\.com\//);
  });

  it('the seam for a Canva account later: not connected, and says so', () => {
    expect(canvaConnector.connected).toBe(false);
    expect(canvaConnector.note).toMatch(/links only/i);
  });
});
