import { canvaLink } from '../marketing-content/marketing-content.rules';
import type { Args, FillValues, LinkCard, PageContext } from './marketing-chat.rules';

/**
 * Canva in the Marketing chat (owner, 2027-01-02: "Links first, account later").
 *
 * NOW: links only. The chat puts a Canva design link in the open item's Canva box (the item window's
 * own check, `canvaLink`: https, canva.com/design/... or canva.link), and opens a design, or Canva's
 * Content Planner (its calendar), in a new tab. Nothing is read from or written to Canva.
 *
 * LATER, the seam: once the owner registers a Canva app (Canva Connect: a client id and a client
 * secret, two new optional secrets then), a `CanvaConnector` with `connected: true` replaces
 * `canvaConnector` below, and the chat's canva tool gains list / make / export through it. Each person
 * would connect their own Canva account (OAuth), so the tokens need a place to live: that is a
 * table to ask the owner for at that point, not before.
 */

/** Canva's own pages the chat opens. One place: if Canva moves one, one line changes. */
export const CANVA_LINKS = {
  home: 'https://www.canva.com/',
  // Canva's Content Planner (its calendar); it is also on the left of Canva's home page
  planner: 'https://www.canva.com/content-planner/',
} as const;

export interface CanvaConnector {
  connected: boolean;
  note: string;
  // later: listDesigns(query), createDesign(title, size), exportDesign(designId, format)
}

export const canvaConnector: CanvaConnector = {
  connected: false,
  note: 'Canva links only for now: the chat attaches and opens Canva links. Connecting a Canva account needs a Canva app (2 keys).',
};

export interface CanvaAnswer { text: string; cards: LinkCard[]; fill: FillValues | null; problems: string[] }

const designCard = (url: string): LinkCard => ({ kind: 'link', title: 'Open the design in Canva', url, external: true, hint: 'Opens in a new tab' });
const plannerCard: LinkCard = { kind: 'link', title: 'Open Canva Content Planner', url: CANVA_LINKS.planner, external: true, hint: 'Canva\'s calendar, in a new tab' };

/** attach | open | planner: what the chat does with a Canva link. Only canva.com links are ever handed on. */
export function canvaAnswer(args: Args, page: PageContext): CanvaAnswer {
  const action = String(args.action ?? '').toLowerCase();
  const url = typeof args.url === 'string' ? args.url : '';
  if (action === 'planner') return { text: 'Here is Canva\'s Content Planner.', cards: [plannerCard], fill: null, problems: [] };

  const given = url ? canvaLink(url) : null;
  if (given?.problem) return { text: 'I can only use Canva design links.', cards: [], fill: null, problems: [given.problem] };

  if (action === 'attach' || (given?.url && page.item)) {
    if (!given?.url) return { text: 'Paste the Canva design link and I will put it on the item.', cards: [], fill: null, problems: [] };
    if (!page.item) {
      return {
        text: 'Open the item in the Content Planner and ask me there: I will put this link in its Canva box.',
        cards: [designCard(given.url)], fill: null, problems: [],
      };
    }
    return { text: 'The Canva link is in the item. Press Save to keep it.', cards: [designCard(given.url)], fill: { canvaUrl: given.url }, problems: [] };
  }

  // open: the link given, or the open item's own
  const own = typeof page.item?.form.canvaUrl === 'string' ? canvaLink(page.item.form.canvaUrl).url : null;
  const open = given?.url ?? own;
  if (open) return { text: 'Here is the design.', cards: [designCard(open)], fill: null, problems: [] };
  return {
    text: page.item ? 'This item has no Canva link yet. Paste one and I will attach it.' : 'Paste a Canva design link, or open Canva\'s planner.',
    cards: [plannerCard], fill: null, problems: [],
  };
}
