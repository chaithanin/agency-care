import { Box, Chip, Tooltip, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';

/**
 * A seller's onboardings on their Agency Matrix (owner, 2026-12-10: "what is marked in onboarding needs to
 * show in the agency matrix page also, as the plan of the seller"). From `onboarding` of GET
 * /agency-matrix (AgencyOnboardingService.onMatrix).
 *
 * Kept beside the cell letters, not among them: no activity type is added and no mark changes, so the
 * P/C/L/V/U/B/E/O letters stay one concern of the page. Each piece opens the onboarding.
 *
 *   OnboardingRowChip   beside the agency's name: its phase and progress
 *   OnboardingDayMark   in the first cell of a day: the items done that day, and today while it is open
 */
export interface MatrixOnboardingRow {
  agencyId: string;
  phase: number;
  phaseName: string;
  pct: number;
  done: number;
  total: number;
  completed: boolean;
  nextAction: string;
}

export interface MatrixOnboardingCell {
  agencyId: string;
  date: string;
  done: number;
  items: string[];
  planned: boolean;
}

export interface MatrixOnboarding { rows: MatrixOnboardingRow[]; cells: MatrixOnboardingCell[] }

export const ONBOARDING_COLOR = '#0EA5A4';

const link = (agencyId: string) => `/onboarding?agency=${encodeURIComponent(agencyId)}`;

/** Look-ups for the page: by agency, and by agency and day. */
export function onboardingIndex(data?: MatrixOnboarding | null) {
  const rows = new Map((data?.rows ?? []).map((r) => [r.agencyId, r]));
  const cells = new Map((data?.cells ?? []).map((c) => [`${c.agencyId}|${c.date}`, c]));
  return { rows, cells };
}

export function OnboardingRowChip({ row }: { row: MatrixOnboardingRow }) {
  const nav = useNavigate();
  return (
    <Tooltip title={row.completed ? 'Onboarding completed' : `Onboarding: Phase ${row.phase} ${row.phaseName} · ${row.done}/${row.total} mandatory items · Next: ${row.nextAction}`}>
      <Chip size="small" clickable onClick={(e) => { e.stopPropagation(); nav(link(row.agencyId)); }}
        label={row.completed ? 'Onboarded' : `Onboarding P${row.phase} · ${row.pct}%`}
        sx={{ height: 18, fontSize: 10, fontWeight: 800, color: '#fff', bgcolor: ONBOARDING_COLOR, '& .MuiChip-label': { px: 0.75 } }} />
    </Tooltip>
  );
}

export function OnboardingDayMark({ cell, row }: { cell: MatrixOnboardingCell; row?: MatrixOnboardingRow }) {
  const nav = useNavigate();
  const lines = [
    ...(cell.done ? [`Onboarding: ${cell.done} item(s) done`, ...cell.items.map((i) => `• ${i}`)] : []),
    ...(cell.planned ? [`Planned today: complete the onboarding${row ? ` (Phase ${row.phase}, next: ${row.nextAction})` : ''}`] : []),
  ];
  return (
    <Tooltip title={<Box sx={{ whiteSpace: 'pre-line' }}>{lines.join('\n')}</Box>}>
      <Box component="span" role="link" tabIndex={0} aria-label={lines.join('. ')}
        onClick={(e) => { e.stopPropagation(); nav(link(cell.agencyId)); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); nav(link(cell.agencyId)); } }}
        sx={{
          position: 'absolute', top: 1, left: 1, minWidth: 12, height: 12, px: '2px', borderRadius: 6, cursor: 'pointer',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 8.5, fontWeight: 800, lineHeight: 1,
          color: cell.done ? '#fff' : ONBOARDING_COLOR, bgcolor: cell.done ? ONBOARDING_COLOR : 'background.paper',
          border: `1.5px solid ${ONBOARDING_COLOR}`, zIndex: 1,
        }}>
        {cell.done || ''}
      </Box>
    </Tooltip>
  );
}

/** The phone view: one line under the agency for the day picked. */
export function OnboardingDayLine({ cell, row }: { cell?: MatrixOnboardingCell; row?: MatrixOnboardingRow }) {
  if (!cell && !row) return null;
  const bits = [
    row && !row.completed ? `Phase ${row.phase} · ${row.pct}%` : row?.completed ? 'Onboarded' : null,
    cell?.done ? `${cell.done} item(s) done this day` : null,
    cell?.planned ? 'planned today' : null,
  ].filter(Boolean);
  return (
    <Typography variant="caption" fontWeight={700} sx={{ color: ONBOARDING_COLOR, display: 'block' }}>
      Onboarding: {bits.join(' · ')}
    </Typography>
  );
}

export function OnboardingLegend() {
  return (
    <Tooltip title="Onboarding: a filled dot counts the items done that day; an open dot is an onboarding still to complete, planned today">
      <Chip size="small" variant="outlined" label="● Onboarding"
        sx={{ borderColor: ONBOARDING_COLOR, color: ONBOARDING_COLOR, fontWeight: 700 }} />
    </Tooltip>
  );
}
