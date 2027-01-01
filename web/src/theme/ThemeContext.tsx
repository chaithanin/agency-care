import { createContext, useContext, useState, useEffect } from 'react';
import { ThemeProvider, createTheme, responsiveFontSizes, CssBaseline, Box } from '@mui/material';
import { BLUR, EASE, FONT_STACK, GLASS, RADIUS } from './glass';
import { ColumnTable, ColumnTableHead, ColumnTableRow } from '../components/table/ColumnTable';
import { keepOutOfTranslation } from './noTranslate';

type ThemeMode = 'light' | 'dark';

/**
 * The app-wide checkbox: an ink box that takes a lime tick.
 *
 * It used to carry a seven-colour Instagram halo (`#5B51D8` through `#FFDC80`) copied from a
 * Uiverse demo. On the old blue theme it merely stood out; against sage and lime it is a different
 * product's brand glowing out of the form. The shape is kept — a rounded ink square reads as the
 * same family as the ink pill button — and the glow is now one soft ring of the accent.
 */
const CB = 20; // px
const cbBox = (ink: string, line: string) => ({
  boxSizing: 'border-box' as const,
  width: CB, height: CB, background: ink, borderRadius: '7px',
  display: 'inline-block', position: 'relative' as const,
  border: `1px solid ${line}`,
  transition: `box-shadow .28s ${EASE}, background .2s ${EASE}`,
});
function CheckboxIcon({ ink, line }: { ink: string; line: string }) {
  return <Box sx={cbBox(ink, line)} />;
}
function CheckboxCheckedIcon({ ink, accent, onInk }: { ink: string; accent: string; onInk: string }) {
  return (
    <Box sx={{
      ...cbBox(ink, accent),
      boxShadow: `0 0 0 3px ${accent}3d`,
      '&::after': {
        content: '""', position: 'absolute', left: '35%', top: '16%',
        width: '25%', height: '50%', border: `solid ${onInk}`,
        borderWidth: '0 2px 2px 0', transform: 'rotate(45deg)',
      },
    }} />
  );
}

interface ThemeContextType {
  mode: ThemeMode;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}

interface ThemeProviderProps {
  children: React.ReactNode;
}

export function AppThemeProvider({ children }: ThemeProviderProps) {
  const [mode, setMode] = useState<ThemeMode>(() => {
    // Load from localStorage
    const saved = localStorage.getItem('theme-mode');
    return (saved as ThemeMode) || 'light';
  });

  useEffect(() => {
    localStorage.setItem('theme-mode', mode);
    /*
      The ground the glass lies on, set for BOTH modes.
      Light mode used to clear this and fall through to `styles/design-tokens.css`, which paints
      `body` with a five-stop pastel gradient. Leaving that in place under a sage-and-lime palette
      put two unrelated colour schemes on one screen, and the cards would have been translucent
      over the wrong thing.
    */
    const g = GLASS[mode];
    document.body.style.background = `${g.wash}, ${g.bg}`;
    document.body.style.backgroundAttachment = 'fixed';
    document.body.style.color = g.text;
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  const g = GLASS[mode];

  const theme = responsiveFontSizes(createTheme({
    shape: { borderRadius: RADIUS.tile },
    palette: {
      mode,
      /*
        The app's own blue, restored (owner, 3 Nov 2026). The glass SHELL stays — sage ground,
        frosted surfaces, Urbanist, 22px cards, pill controls — and the colour on top of it is the
        blue this app has always used.

        `secondary` goes back with it rather than staying lime: it is on 26 chips and buttons, and
        lime next to a blue primary reads as two palettes rather than one accent.
      */
      primary: { main: g.blue, light: g.blueLight, dark: g.blueDark },
      secondary: { main: mode === 'light' ? '#42A5F5' : '#A78BFA' },
      success: { main: g.good },
      error: { main: g.bad },
      warning: { main: g.coral },
      info: { main: g.sky },
      background: { default: g.bg, paper: mode === 'light' ? g.float : g.solid },
      text: { primary: g.text, secondary: g.muted, disabled: g.faint },
      divider: g.line,
      action: {
        active: g.text,
        hover: mode === 'light' ? '#1216140a' : '#ffffff0f',
        selected: mode === 'light' ? '#12161414' : '#ffffff1a',
        disabled: g.faint,
        disabledBackground: g.line,
      },
    },
    typography: {
      // Urbanist is loaded in index.html. Sarabun stays next in the stack: Urbanist has no Thai
      // glyphs, so without it every Thai string would fall through to a browser default and the
      // page would be set in two unrelated faces.
      fontFamily: FONT_STACK,
      h1: { letterSpacing: '-0.03em', fontWeight: 700 },
      h2: { letterSpacing: '-0.025em', fontWeight: 700 },
      h3: { letterSpacing: '-0.02em', fontWeight: 700 },
      h4: { letterSpacing: '-0.02em', fontWeight: 700 },
      h5: { letterSpacing: '-0.015em', fontWeight: 700 },
      h6: { letterSpacing: '-0.01em', fontWeight: 600 },
      body1: { fontWeight: 400 },
      button: { fontWeight: 600, letterSpacing: '0em' },
    },
    // Buttons, tabs, chips, menus and dialog footers stay out of page translation (noTranslate.ts).
    components: keepOutOfTranslation({
      // a snackbar at the bottom sits on the phone page bar at the bottom, not behind it
      // (--page-bar-bottom-h, pageBar/PageBar.tsx; 0px on a computer, where there is no bar)
      MuiSnackbar: {
        styleOverrides: {
          anchorOriginBottomCenter: { marginBottom: 'var(--page-bar-bottom-h, 0px)' },
          anchorOriginBottomLeft: { marginBottom: 'var(--page-bar-bottom-h, 0px)' },
          anchorOriginBottomRight: { marginBottom: 'var(--page-bar-bottom-h, 0px)' },
        },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: {
            borderRadius: RADIUS.control, textTransform: 'none',
            paddingLeft: 18, paddingRight: 18,
            transition: `background-color .18s ${EASE}, border-color .18s ${EASE}`,
          },
          // A blue pill, not an ink one: the reference's primary action is ink, but the owner's
          // primary colour is this blue, and a primary button that is not the primary colour is
          // the kind of detail that makes a palette feel borrowed.
          containedPrimary: {
            backgroundColor: g.blue, color: '#fff',
            '&:hover': { backgroundColor: g.blueDark },
          },
          outlined: {
            borderColor: g.line2, color: g.text,
            '&:hover': { backgroundColor: mode === 'light' ? '#1216140a' : '#ffffff0f', borderColor: g.text },
          },
          text: { color: g.text },
        },
      },
      // The drawer and the bar are top-level surfaces, so they are two of the few places blur earns
      // its compositor layer — see the note in glass.ts.
      MuiDrawer: {
        styleOverrides: {
          paper: {
            backgroundColor: g.glass2,
            backdropFilter: BLUR,
            WebkitBackdropFilter: BLUR,
            color: g.text,
            borderRight: `1px solid ${g.line}`,
          },
        },
      },
      MuiAppBar: {
        styleOverrides: {
          root: {
            backgroundColor: g.glass,
            backdropFilter: BLUR,
            WebkitBackdropFilter: BLUR,
            color: g.text,
            borderBottom: `1px solid ${g.line}`,
            boxShadow: 'none',
            backgroundImage: 'none',
          },
        },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: RADIUS.control,
            '&:hover': { backgroundColor: mode === 'light' ? '#1216140a' : '#ffffff0f' },
            // The selected item keeps the pill SHAPE from the glass language and the soft blue
            // TINT it has always had, so it still reads as the same family as the primary button
            // without being a slab of ink in the middle of the menu.
            '&.Mui-selected': {
              backgroundColor: g.blueSoft,
              color: g.blueSoftText,
              fontWeight: 700,
              '& .MuiListItemIcon-root': { color: g.blue },
              '&:hover': { backgroundColor: mode === 'light' ? '#DCEBFA' : '#243043' },
            },
          },
        },
      },
      /*
        Paper is the page's card, and it is where the glass reads.
        `rim` as the top border is the whole trick: a bright hairline on the upper edge is what
        makes a translucent rectangle look like a pane catching the light rather than a washed-out
        box. Without it the same colours read as a rendering bug.
      */
      MuiPaper: {
        styleOverrides: {
          root: {
            backgroundImage: 'none',
            backgroundColor: g.glass,
            backdropFilter: BLUR,
            WebkitBackdropFilter: BLUR,
            border: `1px solid ${g.line}`,
            borderTopColor: g.rim,
            boxShadow: g.shadow,
          },
          // Elevation 0 means "not a surface" — keep it out of the glass entirely.
          elevation0: { backgroundColor: 'transparent', border: 'none', boxShadow: 'none', backdropFilter: 'none' },
          rounded: { borderRadius: RADIUS.card },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: { borderRadius: RADIUS.card },
        },
      },
      /*
        A MENU, a POPOVER and a DIALOG use glass3, which is 86% opaque.
        They float over content, so at card strength the page's own text shows through the options.
        On a 15-column table that is not a style, it is unreadable.
      */
      MuiMenu: {
        styleOverrides: { paper: { backgroundColor: g.glass3, boxShadow: g.shadowPop, borderRadius: RADIUS.tile } },
      },
      MuiPopover: {
        styleOverrides: { paper: { backgroundColor: g.glass3, boxShadow: g.shadowPop, borderRadius: RADIUS.tile } },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            backgroundColor: g.glass3,
            borderRadius: RADIUS.card,
            border: `1px solid ${g.line}`,
            borderTopColor: g.rim,
            boxShadow: g.shadowPop,
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: RADIUS.tile,
            backgroundColor: mode === 'light' ? g.float : '#ffffff0a',
            '& fieldset': { borderColor: g.line2 },
            '&:hover fieldset': { borderColor: g.faint },
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: { borderRadius: RADIUS.control, fontWeight: 600 },
          outlined: { borderColor: g.line2 },
        },
      },
      // Every table's columns can be dragged, hidden and shown (owner, 2026-12-21). These three draw
      // the same <table>, <thead> and <tr> and keep the cells in the reader's order; `Layout` turns
      // it on. `component` is a real prop of all three that MUI leaves out of these types.
      MuiTable: { defaultProps: { component: ColumnTable } as object },
      MuiTableHead: { defaultProps: { component: ColumnTableHead } as object },
      MuiTableRow: { defaultProps: { component: ColumnTableRow } as object },
      MuiTableCell: {
        styleOverrides: {
          root: { borderColor: g.line },
          head: {
            color: g.muted, fontWeight: 700, fontSize: 12,
            letterSpacing: '0.04em', textTransform: 'uppercase',
            // Transparent so a heading sits on the glass of the Paper under it, not on a slab of
            // its own. That is right for a header that scrolls away with its rows.
            backgroundColor: 'transparent',
            /**
             * A header that does NOT scroll away needs something behind it.
             *
             * `stickyHeader` pins the row and the rows then pass underneath, so with no background
             * the figures slide through the column names and both become unreadable. MUI's own
             * default paints these cells; the transparent rule above was overriding it, in every
             * sticky table in the application at once — 16 of them, the Dashboard's four and the
             * Deals, Agencies, Customers, Team and Sale Status tables among them. The selector is
             * narrow on purpose: it only reaches cells that are pinned, which are exactly the ones
             * this broke. `float` rather than `paper` so the band reads as sitting above the rows.
             */
            '&.MuiTableCell-stickyHeader': { backgroundColor: g.float },
          },
        },
      },
      MuiDivider: { styleOverrides: { root: { borderColor: g.line } } },
      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            backgroundColor: g.ink, color: g.onInk,
            fontSize: 12, borderRadius: 10, fontWeight: 500,
          },
          arrow: { color: g.ink },
        },
      },
      MuiTab: { styleOverrides: { root: { textTransform: 'none', fontWeight: 600 } } },
      MuiCssBaseline: {
        styleOverrides: {
          '*::-webkit-scrollbar': { width: 10, height: 10 },
          '*::-webkit-scrollbar-track': { background: 'transparent' },
          '*::-webkit-scrollbar-thumb': { background: g.line2, borderRadius: 10 },
          '*::-webkit-scrollbar-thumb:hover': { background: g.faint },
        },
      },
      MuiCheckbox: {
        defaultProps: {
          disableRipple: true,
          icon: <CheckboxIcon ink={mode === 'light' ? g.float : '#ffffff0a'} line={g.line2} />,
          // Blue box, white tick, soft blue ring — the primary colour, not the lime.
          checkedIcon: <CheckboxCheckedIcon ink={g.blue} accent={g.blue} onInk="#fff" />,
        },
        styleOverrides: {
          root: { padding: 6, '&:hover': { backgroundColor: 'transparent' } },
        },
      },
    }),
  }));

  const toggleTheme = () => {
    setMode((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  return (
    <ThemeContext.Provider value={{ mode, toggleTheme }}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ThemeContext.Provider>
  );
}
