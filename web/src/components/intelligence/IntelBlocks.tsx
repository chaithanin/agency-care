import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Box, Button, ButtonBase, Chip, Paper, Stack, Tooltip, Typography, useTheme } from '@mui/material';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import PublicRoundedIcon from '@mui/icons-material/PublicRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import DrillDown from '../DrillDown';
import StaffName from '../StaffName';
import { CellNumber, Empty, num } from '../reportBlocks';
import { usePrefersReducedMotion, CHART_MS } from '../ui/chartMotion';
import { formatMoney, formatMoneyShort } from '../../utils/format';
import type { AttentionItem, Bar, Figure, IntelFilters, OverviewAnswer, Stat } from '../../api/intelligence';
import { SEES_LABEL, isUnlinkedSeller, type Drill } from './intelModel';
import { Peek } from './IntelPeek';

/**
 * The pieces every section of the Management Dashboard is made of. Each number here opens the
 * records it counts (owner, 2026-12-24: "every graph, statistic and number is clickable"); a zero has
 * nothing behind it and stays plain text, as on every other report (DrillDown, reportBlocks.Fig).
 */

export interface IntelCtx {
  data: OverviewAnswer;
  filters: IntelFilters;
  /** Open the records behind a figure, narrowed by what was clicked. */
  open: (d: Drill) => void;
  /** Read the figures again, after something was saved from a row. */
  reload: () => void;
}

const Ctx = createContext<IntelCtx | null>(null);
export const IntelProvider = Ctx.Provider;
export function useIntel(): IntelCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useIntel outside the Management Dashboard');
  return c;
}

/** The drill for a figure: its figure and key, a title, and what the click narrows. */
export const drillOf = (figure: Figure, title: string, key: string | null = null, narrow: IntelFilters = {}): Drill => ({ figure, key, title, narrow });
export const statDrill = (s: Stat, title: string, narrow: IntelFilters = {}): Drill => drillOf(s.figure, title, s.key ?? null, narrow);

/** Money the way the other reports print it in a tile: ฿12.40M. */
export const moneyShort = (n: number | null | undefined) => (n ? formatMoneyShort(n) : '฿0');
export const money = (n: number | null | undefined) => (n ? formatMoney(n) : '—');

/**
 * What a number opens: `drill`, the records it counts - pressed it opens them, and under the mouse it
 * shows the first few in a small box (IntelPeek.tsx) - or `onClick` for something else.
 */
function useOpener(count: number, drill?: Drill, onClick?: () => void) {
  const { open, filters } = useIntel();
  const go = count > 0 ? onClick ?? (drill ? () => open(drill) : undefined) : undefined;
  return { go, peek: count > 0 && drill ? drill : null, filters };
}

/**
 * A headline: the value large and bold, its label under it (the owner's screenshot of the Top
 * performers card), with a coloured edge. Opens the records it counts; a zero does not open.
 */
export function HeadTile({ label, value, count, sub, color, onClick, drill, active }: {
  label: string; value: ReactNode;
  /** The number behind the value, to decide whether there is anything to open. */
  count: number;
  sub?: ReactNode; color: string; onClick?: () => void; drill?: Drill;
  /** Its records are the list shown under the tiles. */
  active?: boolean;
}) {
  const { go, peek, filters } = useOpener(count, drill, onClick);
  return (
    <Peek drill={peek} base={filters}>
    <DrillDown onClick={go} active={active} label={`Open ${label}: ${typeof value === 'string' || typeof value === 'number' ? value : num(count)}`}>
      <Paper variant="outlined" sx={{
        p: { xs: 1.5, md: 2 }, height: '100%', borderRadius: 2, position: 'relative', overflow: 'hidden',
        '&::before': { content: '""', position: 'absolute', inset: '0 0 auto 0', height: 4, bgcolor: color },
      }}>
        <Typography sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 800, lineHeight: 1.1, color, fontVariantNumeric: 'tabular-nums', mt: 0.5 }}>{value}</Typography>
        <Typography sx={{ fontSize: 15, fontWeight: 600, color: 'text.secondary', mt: 0.5, lineHeight: 1.25 }}>{label}</Typography>
        {sub && <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.5 }}>{sub}</Typography>}
      </Paper>
    </DrillDown>
    </Peek>
  );
}

/** A row of headline tiles that wraps on a narrow screen. */
export function HeadRow({ min = 170, children }: { min?: number; children: ReactNode }) {
  return <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: `repeat(auto-fill, minmax(${min}px, 1fr))` }, mb: 2.5 }}>{children}</Box>;
}

/** A smaller figure inside a section: the same rule, opens what it counts. */
export function Measure({ label, value, count, tone, sub, onClick, drill }: {
  label: string; value?: ReactNode; count: number; tone?: string; sub?: ReactNode; onClick?: () => void; drill?: Drill;
}) {
  const { go, peek, filters } = useOpener(count, drill, onClick);
  return (
    <Peek drill={peek} base={filters}>
    <DrillDown onClick={go} label={`Open ${label}: ${num(count)}`}>
      <Box sx={{ p: 1.5, height: '100%', borderRadius: 1.5, bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider' }}>
        <Typography sx={{ fontSize: 26, fontWeight: 800, lineHeight: 1.1, color: tone ?? 'text.primary', fontVariantNumeric: 'tabular-nums' }}>{value ?? num(count)}</Typography>
        <Typography sx={{ fontSize: 14, fontWeight: 600, color: 'text.secondary', mt: 0.25 }}>{label}</Typography>
        {sub && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{sub}</Typography>}
      </Box>
    </DrillDown>
    </Peek>
  );
}

/** A number in a table: opens its records, and shows the first few under the mouse. */
export function DrillCell({ n, label, drill, children }: { n: number; label: string; drill: Drill; children?: ReactNode }) {
  const { go, peek, filters } = useOpener(n, drill);
  return (
    <Peek drill={peek} base={filters} inline>
      <CellNumber n={n} label={label} onClick={go ?? (() => undefined)}>{children}</CellNumber>
    </Peek>
  );
}

/** A chart's own heading inside a section, as "Agencies by grade" is beside the Top performers bars. */
export function Panel({ title, hint, right, children }: { title: string; hint?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} sx={{ mb: 1 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle2" fontWeight={700}>{title}</Typography>
          {hint && <Typography variant="caption" color="text.secondary" component="p">{hint}</Typography>}
        </Box>
        {right}
      </Stack>
      {children}
    </Box>
  );
}

/** Two (or more) charts side by side on a wide screen, one under the other on a phone. */
export function Split({ cols = '1fr 1fr', children }: { cols?: string; children: ReactNode }) {
  return <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: '1fr', md: cols }, mb: 2.5, alignItems: 'start' }}>{children}</Box>;
}

/**
 * A ranking as horizontal bars: name, bar, value. Each row is a button - keyboard, screen reader and
 * finger all open it - in the Top performers' blue and radius; a zero row does not open.
 */
export function RankBars({ rows, onPick, drill, canPick, what, format, sub, color, max = 10, people = false, empty }: {
  rows: Bar[];
  onPick?: (b: Bar) => void;
  /** The records of a row: pressed they open, and under the mouse the first few show in a small box. */
  drill?: (b: Bar) => Drill;
  /** A row the records cannot be narrowed to (a purpose not stated) is shown, not opened. */
  canPick?: (b: Bar) => boolean;
  /** What a row's number is, for the screen reader: "units sold". */
  what: string;
  format?: (b: Bar) => string;
  /** A second line of small text under the value, e.g. the money. */
  sub?: (b: Bar) => string | null;
  color?: string;
  max?: number;
  /** The rows are our staff, keyed by employee id: each name carries the person's face. */
  people?: boolean;
  empty: string;
}) {
  const theme = useTheme();
  const { open, filters } = useIntel();
  const pick = (b: Bar) => (onPick ? onPick(b) : drill ? open(drill(b)) : undefined);
  const reduced = usePrefersReducedMotion();
  const [all, setAll] = useState(false);
  const [drawn, setDrawn] = useState(reduced);
  useEffect(() => {
    if (reduced) { setDrawn(true); return; }
    const t = window.setTimeout(() => setDrawn(true), 30);
    return () => window.clearTimeout(t);
  }, [reduced]);
  const sorted = useMemo(() => [...rows].filter((r) => r.value > 0).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)), [rows]);
  if (!sorted.length) return <Empty>{empty}</Empty>;
  const shown = all ? sorted : sorted.slice(0, max);
  const top = sorted[0].value || 1;
  const fill = color ?? theme.palette.primary.main;
  const fmt = format ?? ((b: Bar) => num(b.value));
  return (
    <Box>
      <Stack spacing={0.25} role="list" aria-label={`Ranking by ${what}`}>
        {shown.map((b, i) => {
          const s = sub?.(b);
          const can = !canPick || canPick(b);
          return (
            <Peek key={b.key || i} drill={can && drill ? drill(b) : null} base={filters}>
            <ButtonBase role="listitem" disabled={!can} onClick={() => pick(b)}
              aria-label={can ? `Open ${what} of ${b.label}: ${fmt(b)}` : `${what} of ${b.label}: ${fmt(b)}`}
              sx={{
                display: 'grid', gridTemplateColumns: 'minmax(84px, 36%) minmax(40px, 1fr) auto', gap: 1.25, alignItems: 'center',
                width: '100%', textAlign: 'left', px: 1, py: 0.6, borderRadius: 1.5,
                '&:hover': { bgcolor: 'action.hover' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' },
              }}>
              {/* a bar of sales credited to nobody is Mango's name, not a person: no face (intelModel.ts) */}
              {people && !isUnlinkedSeller(b.key)
                ? <Box sx={{ minWidth: 0, '& .MuiTypography-root': { fontSize: 13.5 } }}><StaffName name={b.label} employeeId={b.key} size={22} bold /></Box>
                : <Typography noWrap title={b.label} sx={{ fontSize: 13.5, fontWeight: 600 }}>{b.label}</Typography>}
              <Box sx={{ height: 14, borderRadius: '0 4px 4px 0', bgcolor: 'action.hover', overflow: 'hidden' }}>
                <Box sx={{
                  height: '100%', width: drawn ? `${Math.max(2, (b.value / top) * 100)}%` : 0, bgcolor: fill, borderRadius: '0 4px 4px 0',
                  transition: reduced ? 'none' : `width ${CHART_MS}ms cubic-bezier(.2,.8,.2,1) ${i * 40}ms`,
                }} />
              </Box>
              <Box sx={{ textAlign: 'right', minWidth: 44 }}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 800, fontVariantNumeric: 'tabular-nums', lineHeight: 1.2 }}>{fmt(b)}</Typography>
                {s && <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontVariantNumeric: 'tabular-nums', lineHeight: 1.2 }}>{s}</Typography>}
              </Box>
            </ButtonBase>
            </Peek>
          );
        })}
      </Stack>
      {sorted.length > max && (
        <Button size="small" onClick={() => setAll((a) => !a)} sx={{ mt: 0.5 }} endIcon={<ChevronRightRoundedIcon sx={{ transform: all ? 'rotate(-90deg)' : 'rotate(90deg)' }} />}>
          {all ? 'Show the top ten' : `Show all ${num(sorted.length)}`}
        </Button>
      )}
    </Box>
  );
}

/**
 * The keyboard's way into a chart drawn in SVG: one button per bar, out of sight until it has the
 * focus - Tab into the chart and the list appears under it.
 */
export function ChartKeys({ label, items }: { label: string; items: { id: string; text: string; count: number; onClick: () => void }[] }) {
  const live = items.filter((i) => i.count > 0);
  if (!live.length) return null;
  return (
    <Box role="group" aria-label={`${label}: open the records of one bar`} sx={{
      position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap',
      '&:focus-within': { position: 'static', width: 'auto', height: 'auto', clip: 'auto', overflow: 'visible', whiteSpace: 'normal', display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 1 },
    }}>
      {live.map((i) => <Button key={i.id} size="small" variant="outlined" onClick={i.onClick} sx={{ textTransform: 'none' }}>{i.text}</Button>)}
    </Box>
  );
}

/** Data notes from the API (a source that could not be read, Mango not connected ...): quiet, never hidden. */
export function NotesBox({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <Alert severity="info" variant="outlined" icon={<InfoOutlinedIcon fontSize="small" />} sx={{ mb: 2, borderRadius: 2, '& .MuiAlert-message': { width: '100%' } }}>
      {notes.length === 1 ? notes[0] : (
        <Box component="ul" sx={{ m: 0, pl: 2.25 }}>
          {notes.map((n) => <li key={n}><Typography variant="body2">{n}</Typography></li>)}
        </Box>
      )}
    </Alert>
  );
}

/** Whose work the figures are: the whole company, the reader's team, or the reader's own. */
export function SeesChip({ sees }: { sees: OverviewAnswer['sees'] }) {
  const icon = sees === 'company' ? <PublicRoundedIcon /> : sees === 'team' ? <GroupsRoundedIcon /> : <PersonRoundedIcon />;
  return (
    <Tooltip title={sees === 'company' ? 'You see every salesperson and agency.' : sees === 'team' ? 'You see your team: its salespeople, their agencies and customers.' : 'You see your own agencies, customers, deals and tasks.'}>
      <Chip icon={icon} label={SEES_LABEL[sees]} size="small" color="primary" variant="outlined" sx={{ fontWeight: 700 }} />
    </Tooltip>
  );
}

const TONE_ICON = { error: ErrorOutlineRoundedIcon, warning: WarningAmberRoundedIcon, info: InfoOutlinedIcon } as const;

/** What needs a manager now: each line opens the records it counts. */
export function AttentionList({ items, onOpen }: { items: AttentionItem[]; onOpen: (a: AttentionItem) => void }) {
  const live = items.filter((a) => a.count > 0);
  if (!live.length) return <Empty>Nothing needs attention for these filters: no overdue tasks or follow-ups, no hold past its date, no agency gone quiet.</Empty>;
  return (
    <Stack spacing={0.75}>
      {live.map((a) => {
        const Icon = TONE_ICON[a.tone];
        return (
          <ButtonBase key={a.key} onClick={() => onOpen(a)} aria-label={`Open ${a.label}: ${num(a.count)}`}
            sx={{
              display: 'flex', alignItems: 'center', gap: 1.25, width: '100%', textAlign: 'left', px: 1.5, py: 1, borderRadius: 1.5,
              border: '1px solid', borderColor: 'divider', borderLeft: '4px solid', borderLeftColor: `${a.tone}.main`,
              '&:hover': { bgcolor: 'action.hover' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' },
            }}>
            <Icon fontSize="small" sx={{ color: `${a.tone}.main` }} />
            <Typography sx={{ flex: 1, fontSize: 14.5, fontWeight: 600 }}>{a.label}</Typography>
            <Typography sx={{ fontSize: 18, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{num(a.count)}</Typography>
            <ChevronRightRoundedIcon fontSize="small" sx={{ color: 'text.secondary' }} />
          </ButtonBase>
        );
      })}
    </Stack>
  );
}
