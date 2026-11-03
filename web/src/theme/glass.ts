/**
 * The glass design language, taken from the reference the owner chose (Solvik, 3 Nov 2026).
 *
 * These are the reference's own token values, read out of its stylesheet rather than guessed at, so
 * that "like the example" means the same colours and the same radii rather than an impression of
 * them. The names are its names; the mapping onto MUI happens in ThemeContext.
 *
 * ── Two things worth knowing before changing any of this ─────────────────────
 *
 * 1. GLASS COMES IN THREE STRENGTHS AND THEY ARE NOT INTERCHANGEABLE. `glass` is for a card lying
 *    on the page wash; `glass2` for one lying on another surface; `glass3` is 86% opaque and is
 *    what a MENU or a POPOVER uses. A dropdown at `glass` strength has page text showing through
 *    the options, which looks like a rendering fault and is unreadable on a dense table.
 *
 * 2. BLUR IS NOT FREE AND IT DOES NOT NEST. `backdrop-filter` on a surface inside another blurred
 *    surface re-blurs already-blurred pixels and goes muddy, as well as costing a compositor layer
 *    on every scroll. Blur belongs on the top-level surfaces only — the bar, the drawer, the cards
 *    the page is made of — never on every Paper in the tree.
 */

export const GLASS = {
  light: {
    bg: '#e9ece7',
    /** The page wash that sits over the ground colour, so cards have something to be translucent against. */
    wash: 'linear-gradient(180deg, #f0f3eea8, #f0f3ee99 45%, #ecefe9b3)',
    glass: '#ffffff80',
    glass2: '#ffffff94',
    glass3: '#ffffffdb',
    /** Opaque surfaces, for the places translucency would cost more than it gives. */
    solid: '#f4f6f2',
    float: '#f8faf6',
    line: '#1216141a',
    line2: '#1216142e',
    /** The bright top edge that reads as a pane of glass catching the light. */
    rim: '#ffffffb8',
    text: '#13171a',
    muted: '#4b524e',
    faint: '#575e59',
    /**
     * Lime is the reference's highlight, kept here but NO LONGER WIRED TO THE PALETTE.
     * The owner asked for the blue back as the main colour (3 Nov 2026), and `secondary` is on 26
     * chips and buttons — leaving those lime beside a blue primary reads as two palettes rather
     * than one. Use it deliberately or not at all; `accentText` is the shade that carries text.
     */
    accent: '#c4ef4f',
    accentText: '#3f6410',
    /** The app's own blue, restored exactly as it was before the glass change. */
    blue: '#1E88E5',
    blueLight: '#42A5F5',
    blueDark: '#1565C0',
    /** The soft tint the selected nav item has always used. */
    blueSoft: '#E7F1FB',
    blueSoftText: '#1565C0',
    sky: '#5aa6ec',
    coral: '#f27d5f',
    ink: '#13171a',
    onInk: '#f6f7f3',
    good: '#3c7a14',
    bad: '#b8401f',
    shadow: 'inset 0 1px 0 #fffc, 0 24px 50px -32px #141e1466',
    shadowPop: '0 24px 60px -18px #0f191459, 0 2px 6px #0f191414',
  },
  dark: {
    bg: '#111513',
    wash: 'linear-gradient(180deg, #080b0a80, #080b0a6b 45%, #080b0a8c)',
    glass: '#14171775',
    glass2: '#ffffff14',
    glass3: '#1e2322',
    solid: '#1a1e1d',
    float: '#1f2423',
    line: '#ffffff1a',
    line2: '#ffffff2e',
    rim: '#ffffff26',
    text: '#f2f4f0',
    muted: '#c2c7c1',
    faint: '#9ca29c',
    accent: '#c4ef4f',
    accentText: '#cdf06a',
    blue: '#3B82F6',
    blueLight: '#60A5FA',
    blueDark: '#1E40AF',
    blueSoft: '#1e293b',
    blueSoftText: '#93c5fd',
    sky: '#8cc4ff',
    coral: '#ff9a7c',
    ink: '#f2f4f0',
    onInk: '#13171a',
    good: '#b8e65a',
    bad: '#ff9a7c',
    shadow: 'inset 0 1px 0 #ffffff1f, 0 30px 60px -30px #0009',
    shadowPop: '0 24px 60px -18px #000000b3, 0 0 0 1px #ffffff1a',
  },
} as const;

/** Radii. A control is a full pill; a card is 22; a tile inside one is 18. */
export const RADIUS = { card: 22, tile: 18, control: 999 } as const;

export const BLUR = 'blur(22px) saturate(150%)';

/** The reference's easing — quick to leave, long to settle. */
export const EASE = 'cubic-bezier(.2, .8, .2, 1)';

export const FONT_STACK =
  '"Urbanist", "Sarabun", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

export type GlassTokens = typeof GLASS.light;
