import { Box, Stack, Typography } from '@mui/material';
import StaffName from '../StaffName';
import { CellNumber, num } from '../reportBlocks';
import { formatMoneyShort } from '../../utils/format';

/** One seller of the Calls section: api/src/manager-report/manager-report.rules.ts `SellerCalls` and `SellerWork`. */
export interface SellerCallsRow {
  employeeId: string; name: string;
  calls: number; callsMissing: number; texts: number; textsMissing: number; planned: number;
  log: number; outbound: number; missed: number;
  /**
   * The period's other work beside the calls (owner, 2026-12-15, #9), from the work ledger as the
   * sellers' table counts it. Absent from an older server, and for a colleague the reader may not open.
   */
  visits?: number; agencyBrought?: number; sold?: number; soldValue?: number; holding?: number;
}
export type SellerCallsList = 'calls' | 'callsMissing' | 'texts' | 'textsMissing' | 'planned' | 'log' | 'outbound' | 'missed'
  | 'visits' | 'agencyBrought' | 'sold' | 'holding';

/** What the cards can be narrowed to (2026-12-15, #9: "with a filter by category or seller"). */
export type SellerCallsCategory = 'calls' | 'texts' | 'planned' | 'log' | 'visits' | 'agencyBrought' | 'sold' | 'holding';
export const SELLER_CALLS_CATEGORIES: { key: SellerCallsCategory; label: string; count: (r: SellerCallsRow) => number }[] = [
  { key: 'calls', label: 'Calls made', count: (r) => r.calls },
  { key: 'texts', label: 'Texts sent', count: (r) => r.texts },
  { key: 'planned', label: 'Calls planned', count: (r) => r.planned },
  { key: 'log', label: 'Phone log', count: (r) => r.log },
  { key: 'visits', label: 'We visited agency', count: (r) => r.visits ?? 0 },
  { key: 'agencyBrought', label: 'Agency brought customer', count: (r) => r.agencyBrought ?? 0 },
  { key: 'sold', label: 'Sold', count: (r) => r.sold ?? 0 },
  { key: 'holding', label: 'Holding', count: (r) => r.holding ?? 0 },
];

/**
 * The cards a category and a seller leave: with a category, only the sellers who have some of it, the
 * most first; with a seller, only them. Neither changes a number - the figures above stay the section's.
 */
export function filterSellerCalls(rows: readonly SellerCallsRow[], category: SellerCallsCategory | '', employeeId: string): SellerCallsRow[] {
  const picked = rows.filter((r) => !employeeId || r.employeeId === employeeId);
  const c = SELLER_CALLS_CATEGORIES.find((x) => x.key === category);
  return c ? picked.filter((r) => c.count(r) > 0).sort((a, b) => c.count(b) - c.count(a)) : picked;
}

/**
 * Each seller's face with what they did on the phone in the period, under the Calls figures
 * (2026-12-10: "seller photos with the summary of the activity under each one, as a smart report"), and
 * since 2026-12-15 (#9) the agencies they visited, the customers agencies brought, the rooms sold and
 * held. Sits in the figures' own grid, so the first faces fill the room left beside "Missed / rejected".
 * Every number opens the calls, texts or records it counts; the face narrows the whole report to the
 * seller. `only`: the one category the cards are narrowed to.
 */
export default function SellerCallCard({ row: r, onOpen, onPerson, only }: {
  row: SellerCallsRow;
  onOpen: (list: SellerCallsList) => void;
  onPerson: () => void;
  only?: SellerCallsCategory | '';
}) {
  const shows = (c: SellerCallsCategory) => !only || only === c;
  const line = (label: string, n: number, list: SellerCallsList, missing?: { n: number; list: SellerCallsList }, sub?: string) => (
    <Stack direction="row" spacing={0.5} alignItems="baseline" sx={{ minHeight: 26 }}>
      <Typography sx={{ fontSize: 13, color: 'text.secondary', flex: 1, minWidth: 0 }} noWrap>{label}</Typography>
      <CellNumber n={n} label={`${label.toLowerCase()} of ${r.name}`} onClick={() => onOpen(list)} />
      {sub && <Typography component="span" sx={{ fontSize: 13, color: 'text.secondary' }}>{sub}</Typography>}
      {missing && missing.n > 0 && (
        <CellNumber n={missing.n} label={`${label.toLowerCase()} of ${r.name} without a report`} onClick={() => onOpen(missing.list)}>
          <Box component="span" sx={{ color: 'error.main', fontSize: 13 }}>{num(missing.n)} no report</Box>
        </CellNumber>
      )}
    </Stack>
  );
  const work = r.visits !== undefined;
  return (
    <Box sx={{ p: 1.25, height: '100%', borderRadius: 1.5, border: '1px solid', borderColor: 'divider', borderLeft: '4px solid #0891b2', bgcolor: 'background.paper' }}>
      <Box component="button" type="button" onClick={onPerson} aria-label={`Show only ${r.name}`}
        sx={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%', mb: 0.5, borderRadius: 1, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
        <StaffName name={r.name} employeeId={r.employeeId} size={36} bold variant="body1" />
      </Box>
      {shows('calls') && line('Calls made', r.calls, 'calls', { n: r.callsMissing, list: 'callsMissing' })}
      {shows('texts') && line('Texts sent', r.texts, 'texts', { n: r.textsMissing, list: 'textsMissing' })}
      {shows('planned') && line('Calls planned', r.planned, 'planned')}
      {shows('log') && line('Phone log', r.log, 'log')}
      {shows('log') && (r.outbound > 0 || r.missed > 0) && (
        <Stack direction="row" spacing={1} sx={{ pl: 1 }}>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
            Out <CellNumber n={r.outbound} label={`outgoing calls of ${r.name}`} onClick={() => onOpen('outbound')} />
          </Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
            Missed <CellNumber n={r.missed} label={`missed and rejected calls of ${r.name}`} onClick={() => onOpen('missed')}>
              <Box component="span" sx={{ color: r.missed ? 'error.main' : undefined }}>{num(r.missed)}</Box>
            </CellNumber>
          </Typography>
        </Stack>
      )}
      {work && (
        <Box sx={{ mt: only ? 0 : 0.5, pt: only ? 0 : 0.5, borderTop: only ? 0 : '1px dashed', borderColor: 'divider' }}>
          {shows('visits') && line('We visited agency', r.visits ?? 0, 'visits')}
          {shows('agencyBrought') && line('Agency brought customer', r.agencyBrought ?? 0, 'agencyBrought')}
          {shows('sold') && line('Sold', r.sold ?? 0, 'sold', undefined, r.soldValue ? formatMoneyShort(r.soldValue) : undefined)}
          {shows('holding') && line('Holding', r.holding ?? 0, 'holding')}
        </Box>
      )}
    </Box>
  );
}
