import { useMemo } from 'react';
import {
  Box, Paper, Grid, Stack, Typography, Chip, Button, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import KeyboardArrowDownRoundedIcon from '@mui/icons-material/KeyboardArrowDownRounded';

/**
 * CRM 360° — executive daily dashboard laid out as a business flow
 * (visitor → agency/customer → appointment → purpose → owner → team → result).
 *
 * SCOPE: UI only. This is a design preview built to match the approved mockup 1:1,
 * restyled to the app's MUI theme, populated with SAMPLE placeholder data for a
 * management approval presentation. Real data wiring is a later phase — do not
 * treat any figure here as live.
 */

// ---- small reusable primitives -------------------------------------------------
function Card({ gno, title, hint, right, children, sx }: {
  gno?: string; title?: string; hint?: string; right?: React.ReactNode; children: React.ReactNode; sx?: object;
}) {
  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, height: '100%', display: 'flex', flexDirection: 'column', ...sx }}>
      {(title || right) && (
        <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} sx={{ px: 1.75, pt: 1.5 }}>
          <Stack direction="row" alignItems="baseline" gap={1} flexWrap="wrap">
            {gno && <Box component="span" sx={{ fontWeight: 800, fontSize: 9, color: 'warning.dark', bgcolor: (t) => alpha(t.palette.warning.main, 0.16), px: 0.75, py: 0.25, borderRadius: 0.75 }}>{gno}</Box>}
            {title && <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{title}</Typography>}
            {hint && <Typography sx={{ fontSize: 10.5, color: 'text.disabled' }}>{hint}</Typography>}
          </Stack>
          {right}
        </Stack>
      )}
      <Box sx={{ px: 1.75, pt: 1.5, pb: 1.75, flex: 1 }}>{children}</Box>
    </Paper>
  );
}

function Pill({ label, tone = 'gold' }: { label: string; tone?: 'gold' | 'blue' | 'green' | 'gray' | 'red' }) {
  const theme = useTheme();
  const map: Record<string, string> = {
    gold: theme.palette.warning.main, blue: theme.palette.primary.main, green: theme.palette.success.main,
    red: theme.palette.error.main, gray: theme.palette.text.secondary,
  };
  const col = map[tone];
  const fgMap: Record<string, string> = { gold: 'warning.dark', blue: 'primary.main', green: 'success.main', red: 'error.main', gray: 'text.secondary' };
  return <Chip label={label} size="small" sx={{ height: 20, fontSize: 10.5, fontWeight: 600, color: fgMap[tone], bgcolor: alpha(col, 0.14) }} />;
}

// ---- charts (CSS/flex, theme-aware) --------------------------------------------
function Donut({ size = 130, segments, center, label }: {
  size?: number; segments: { color: string; value: number; name: string; pct?: string }[]; center: React.ReactNode; label: string;
}) {
  const theme = useTheme();
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  let acc = 0;
  const stops = segments.map((s) => { const from = (acc / total) * 100; acc += s.value; const to = (acc / total) * 100; return `${s.color} ${from}% ${to}%`; }).join(',');
  const cut = size * 0.15;
  return (
    <Stack direction="row" gap={1.75} alignItems="center" flexWrap="wrap" justifyContent="center">
      <Box sx={{ width: size, height: size, borderRadius: '50%', flex: 'none', position: 'relative', background: `conic-gradient(${stops})` }}>
        <Box sx={{ position: 'absolute', inset: `${cut}px`, borderRadius: '50%', bgcolor: 'background.paper', boxShadow: `inset 0 1px 3px ${alpha(theme.palette.common.black, 0.08)}` }} />
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeContent: 'center', textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 800, fontSize: 22, lineHeight: 1, letterSpacing: '-.03em' }}>{center}</Typography>
          <Typography sx={{ fontSize: 8.5, color: 'text.disabled', textTransform: 'uppercase', letterSpacing: '.07em', fontWeight: 700 }}>{label}</Typography>
        </Box>
      </Box>
      <Box sx={{ display: 'grid', gap: 0.6, flex: 1, minWidth: 120 }}>
        {segments.map((s) => (
          <Box key={s.name} sx={{ display: 'grid', gridTemplateColumns: '11px 1fr auto auto', alignItems: 'center', gap: 0.9, fontSize: 11.5 }}>
            <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: s.color }} />
            <Typography sx={{ fontSize: 11.5 }}>{s.name}</Typography>
            <Typography sx={{ fontSize: 11.5, fontWeight: 700 }}>{s.value}</Typography>
            <Typography sx={{ fontSize: 10.5, color: 'text.disabled', width: 32, textAlign: 'right' }}>{s.pct ?? ''}</Typography>
          </Box>
        ))}
      </Box>
    </Stack>
  );
}

type BarRow = { label: string; value: React.ReactNode; pct: number; color?: string; top?: boolean; seg2?: number; c1?: string; c2?: string };
function HBars({ rows, stacked }: { rows: BarRow[]; stacked?: boolean }) {
  const theme = useTheme();
  const track = alpha(theme.palette.text.primary, 0.08);
  return (
    <Box sx={{ display: 'grid', gap: 1.1 }}>
      {rows.map((r, i) => (
        <Box key={i} sx={{ display: 'grid', gridTemplateColumns: '120px 1fr auto', alignItems: 'center', gap: 1.25 }}>
          <Typography noWrap sx={{ fontSize: 12, fontWeight: r.top ? 700 : 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {r.top && <Box component="span" sx={{ color: 'warning.main', mr: 0.4 }}>◆</Box>}{r.label}
          </Typography>
          <Box sx={{ height: 12, bgcolor: track, borderRadius: 999, overflow: 'hidden', display: 'flex' }}>
            {stacked ? (
              <>
                <Box sx={{ height: '100%', width: `${r.pct}%`, bgcolor: r.c1 ?? theme.palette.warning.main }} />
                <Box sx={{ height: '100%', width: `${r.seg2 ?? 0}%`, bgcolor: r.c2 ?? track }} />
              </>
            ) : (
              <Box sx={{ height: '100%', width: `${r.pct}%`, background: r.color ?? `linear-gradient(90deg, ${theme.palette.primary.dark}, ${theme.palette.primary.main})` }} />
            )}
          </Box>
          <Typography sx={{ fontWeight: 700, fontSize: 12, textAlign: 'right', minWidth: 38 }}>{r.value}</Typography>
        </Box>
      ))}
    </Box>
  );
}

function Funnel({ rows }: { rows: { label: string; count: number; pct: string; width: number; color: string; warn?: string }[] }) {
  return (
    <Box sx={{ display: 'grid', gap: 0.6 }}>
      {rows.map((r) => (
        <Box key={r.label} sx={{ display: 'grid', gridTemplateColumns: '96px 1fr', alignItems: 'center', gap: 1.1 }}>
          <Typography sx={{ fontSize: 11, fontWeight: 600, color: 'text.secondary' }}>
            {r.label}{r.warn && <Box component="span" sx={{ color: 'error.main', fontWeight: 700, ml: 0.5, fontSize: 9.5 }}>{r.warn}</Box>}
          </Typography>
          <Box sx={{ height: 28, width: `${r.width}%`, minWidth: 64, borderRadius: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: 1.25, color: '#fff', bgcolor: r.color }}>
            <Typography sx={{ fontWeight: 800, fontSize: 13 }}>{r.count}</Typography>
            <Box component="span" sx={{ fontSize: 9.5, fontWeight: 600, bgcolor: alpha('#fff', 0.2), px: 0.75, borderRadius: 999 }}>{r.pct}</Box>
          </Box>
        </Box>
      ))}
    </Box>
  );
}

function Legend({ items }: { items: { c: string; n: string }[] }) {
  return (
    <Stack direction="row" gap={1.5} flexWrap="wrap" sx={{ mt: 1.25 }}>
      {items.map((x) => (
        <Stack key={x.n} direction="row" alignItems="center" gap={0.6}>
          <Box sx={{ width: 9, height: 9, borderRadius: '3px', bgcolor: x.c }} />
          <Typography sx={{ fontSize: 10.5, color: 'text.secondary' }}>{x.n}</Typography>
        </Stack>
      ))}
    </Stack>
  );
}

function BranchHead({ label, kpi, tone }: { label: string; kpi: number; tone: 'ag' | 'cu' }) {
  const theme = useTheme();
  const bg = tone === 'ag'
    ? `linear-gradient(90deg, ${theme.palette.warning.dark}, ${theme.palette.warning.main})`
    : `linear-gradient(90deg, ${theme.palette.primary.dark}, ${theme.palette.primary.main})`;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 1.75, py: 1.25, color: '#fff', background: bg, borderRadius: '8px 8px 0 0' }}>
      <Typography sx={{ fontWeight: 800, letterSpacing: '.04em' }}>{label}</Typography>
      <Typography sx={{ ml: 'auto', fontWeight: 800, fontSize: 26 }}>{kpi}</Typography>
    </Box>
  );
}

function FlowLab({ label, tone }: { label: string; tone?: 'blue' | 'green' | 'gold' | 'ink' }) {
  const bg = tone === 'blue' ? 'primary.main' : tone === 'green' ? 'success.main' : tone === 'gold' ? 'warning.main' : 'text.primary';
  const fg = tone === 'ink' || !tone ? 'background.paper' : '#fff';
  return (
    <Stack direction="row" alignItems="center" gap={1.5} sx={{ mt: 1.5, mb: 0.5 }}>
      <Box sx={{ fontWeight: 800, fontSize: 12, letterSpacing: '.06em', textTransform: 'uppercase', color: fg, bgcolor: bg, px: 1.6, py: 0.6, borderRadius: 1 }}>{label}</Box>
      <Box sx={{ flex: 1, height: '2px', bgcolor: 'divider' }} />
    </Stack>
  );
}

function Connector() {
  return <Box sx={{ display: 'flex', justifyContent: 'center', my: 0.5 }}><Box sx={{ width: '2px', height: 16, bgcolor: 'divider' }} /></Box>;
}

function GroupedBars({ cols, colors }: { cols: { name: string; sub: string; bars: number[] }[]; colors: string[] }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2,1fr)', sm: 'repeat(4,1fr)' }, gap: 1.75 }}>
      {cols.map((col) => (
        <Box key={col.name} sx={{ textAlign: 'center' }}>
          <Box sx={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 0.6, height: 150, px: 0.5 }}>
            {col.bars.map((h, i) => (
              <Box key={i} sx={{ width: 15, height: `${h}%`, borderRadius: '4px 4px 0 0', bgcolor: colors[i] }} />
            ))}
          </Box>
          <Typography sx={{ fontWeight: 700, fontSize: 12, mt: 1 }}>{col.name}</Typography>
          <Typography sx={{ fontSize: 10, color: 'text.disabled' }}>{col.sub}</Typography>
        </Box>
      ))}
    </Box>
  );
}

function SummaryCard({ k, v, m, tone }: { k: string; v: React.ReactNode; m: string; tone?: 'dark' | 'gold' }) {
  const theme = useTheme();
  const isDark = tone === 'dark';
  return (
    <Paper variant={tone ? 'elevation' : 'outlined'} sx={{
      p: 1.5, borderRadius: 1.5, height: '100%',
      background: isDark ? `linear-gradient(150deg, #1C2430, #2b3547)` : tone === 'gold' ? `linear-gradient(150deg, ${alpha(theme.palette.warning.main, 0.18)}, ${theme.palette.background.paper})` : undefined,
      border: tone === 'gold' ? `1px solid ${alpha(theme.palette.warning.main, 0.4)}` : undefined,
    }}>
      <Typography sx={{ fontSize: 9, letterSpacing: '.1em', textTransform: 'uppercase', fontWeight: 700, color: isDark ? alpha('#fff', 0.7) : 'text.disabled' }}>{k}</Typography>
      <Typography sx={{ fontWeight: 800, mt: 0.5, letterSpacing: '-.02em', lineHeight: 1.05, color: isDark ? '#fff' : tone === 'gold' ? 'warning.dark' : 'text.primary' }}>{v}</Typography>
      <Typography sx={{ fontSize: 10, mt: 0.25, color: isDark ? alpha('#fff', 0.75) : 'text.secondary' }}>{m}</Typography>
    </Paper>
  );
}

// ---- page ----------------------------------------------------------------------
export default function Crm360FlowPage() {
  const theme = useTheme();
  const p = theme.palette;
  // Base hues follow the app theme; purple/teal/orange are fixed mid-tone chart-series
  // hues (the app's secondary/info are both blue, so they can't distinguish series).
  const C = {
    blue: p.primary.main, green: p.success.main, amber: p.warning.main, orange: '#F2792B',
    red: p.error.main, purple: '#9575CD', teal: '#26A69A', gold: p.warning.main,
    track: alpha(p.text.primary, 0.1),
  };
  const today = useMemo(() => {
    try { return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date()); }
    catch { return ''; }
  }, []);

  const filters = ['Date · Today', 'Project · All', 'Team · All', 'Sales Owner · All', 'Agency · All', 'Source · All'];

  return (
    <Box sx={{ pb: 5 }}>
      {/* preview banner */}
      <Box sx={{ mb: 1.5, px: 1.5, py: 0.75, borderRadius: 1, bgcolor: (t) => alpha(t.palette.warning.main, 0.12), border: (t) => `1px solid ${alpha(t.palette.warning.main, 0.35)}`, display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography sx={{ fontSize: 11.5, color: 'warning.dark', fontWeight: 600 }}>
          Design preview — sample data. Layout for management approval; live data wiring is a later phase.
        </Typography>
      </Box>

      {/* 01 header */}
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" flexWrap="wrap" gap={1.5} mb={0.5}>
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 800, letterSpacing: '-.01em' }}>CRM Daily Report</Typography>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>Executive 360° · visitor → source → purpose → owner → team → result{today ? ` · ${today}` : ''}</Typography>
        </Box>
        <Button size="small" variant="contained" startIcon={<FileDownloadRoundedIcon />} sx={{ textTransform: 'none' }}>Export report</Button>
      </Stack>
      <Stack direction="row" gap={0.75} flexWrap="wrap" sx={{ mb: 2 }}>
        {filters.map((f) => {
          const [k, v] = f.split(' · ');
          return (
            <Chip key={f} clickable variant="outlined" size="small"
              label={<Box component="span" sx={{ fontSize: 12 }}><Box component="span" sx={{ color: 'text.disabled', fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', mr: 0.6 }}>{k}</Box>{v}</Box>}
              deleteIcon={<KeyboardArrowDownRoundedIcon />} onDelete={() => {}} sx={{ borderRadius: 1.25, height: 30 }} />
          );
        })}
      </Stack>

      {/* 02 hero: total visitor → agency | customer */}
      <Grid container spacing={2}>
        <Grid item xs={12} md={7}>
          <Paper sx={{ borderRadius: 2, height: '100%', position: 'relative', overflow: 'hidden', color: '#fff', background: 'linear-gradient(155deg, #1C2430, #2b3547 72%)' }}>
            <Box sx={{ position: 'absolute', inset: 0, background: `radial-gradient(700px 240px at 50% -20%, ${alpha(theme.palette.warning.light, 0.22)}, transparent 60%)` }} />
            <Box sx={{ position: 'relative', p: 3, textAlign: 'center' }}>
              <Typography sx={{ fontSize: 10, fontWeight: 800, letterSpacing: '.16em', textTransform: 'uppercase', color: alpha('#fff', 0.7) }}>Total visitor today</Typography>
              <Typography sx={{ fontWeight: 800, fontSize: 74, lineHeight: 0.95, letterSpacing: '-.04em', my: 0.5 }}>100</Typography>
              <Chip size="small" label="▲ +18% vs 85 yesterday" sx={{ color: '#8fe0b6', bgcolor: alpha(theme.palette.success.main, 0.18), fontWeight: 700, fontSize: 12 }} />
              <Grid container spacing={1.75} sx={{ mt: 1.5 }}>
                {[{ lb: '◆ AGENCY', v: 50, m: 'agents / agencies on-site', c: '#e9d6ac' }, { lb: '◉ CUSTOMER', v: 50, m: 'customers on-site', c: '#9cc4ff' }].map((n) => (
                  <Grid item xs={6} key={n.lb}>
                    <Box sx={{ bgcolor: alpha('#fff', 0.06), border: `1px solid ${alpha('#fff', 0.12)}`, borderRadius: 1.5, p: 1.75 }}>
                      <Typography sx={{ fontWeight: 800, fontSize: 11, letterSpacing: '.12em', color: '#cbb894' }}>{n.lb}</Typography>
                      <Typography sx={{ fontWeight: 800, fontSize: 38, lineHeight: 1, color: n.c, mt: 0.5 }}>{n.v}</Typography>
                      <Typography sx={{ fontSize: 11, color: '#d3c8b4', mt: 0.4 }}>{n.m}</Typography>
                    </Box>
                  </Grid>
                ))}
              </Grid>
            </Box>
          </Paper>
        </Grid>
        <Grid item xs={12} md={5}>
          <Card gno="02" title="Agency vs Customer">
            <Box sx={{ display: 'flex', justifyContent: 'center', height: '100%', alignItems: 'center' }}>
              <Donut center="100" label="Visitors" segments={[
                { color: C.gold, value: 50, name: 'Agency', pct: '50%' },
                { color: C.blue, value: 50, name: 'Customer', pct: '50%' },
              ]} />
            </Box>
          </Card>
        </Grid>
      </Grid>

      <Connector />

      {/* two branches */}
      <Grid container spacing={2}>
        {/* AGENCY */}
        <Grid item xs={12} lg={6}>
          <Stack gap={2}>
            <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
              <BranchHead label="◆ AGENCY BRANCH" kpi={50} tone="ag" />
              <Box sx={{ p: 1.75 }}>
                <Stack direction="row" alignItems="baseline" justifyContent="space-between" mb={1}>
                  <Stack direction="row" alignItems="baseline" gap={1}>
                    <Box component="span" sx={{ fontWeight: 800, fontSize: 9, color: 'warning.dark', bgcolor: alpha(C.amber, 0.16), px: 0.75, py: 0.25, borderRadius: 0.75 }}>05</Box>
                    <Typography sx={{ fontSize: 13, fontWeight: 700 }}>Agency Today — ranking</Typography>
                  </Stack>
                  <Pill label="Most active · Agency A" tone="gold" />
                </Stack>
                <HBars rows={[
                  { label: 'Agency A', value: 10, pct: 100, top: true, color: `linear-gradient(90deg,${C.amber},${alpha(C.amber, 0.6)})` },
                  { label: 'Agency B', value: 8, pct: 80, color: `linear-gradient(90deg,${C.amber},${alpha(C.amber, 0.6)})` },
                  { label: 'Agency C', value: 6, pct: 60, color: `linear-gradient(90deg,${C.amber},${alpha(C.amber, 0.6)})` },
                  { label: 'Agency D', value: 5, pct: 50, color: `linear-gradient(90deg,${C.amber},${alpha(C.amber, 0.6)})` },
                  { label: 'Agency E', value: 4, pct: 40, color: `linear-gradient(90deg,${C.amber},${alpha(C.amber, 0.6)})` },
                ]} />
              </Box>
            </Paper>

            <Grid container spacing={2}>
              <Grid item xs={12} sm={6}>
                <Card gno="06" title="Appointment status">
                  <Donut size={112} center="50" label="Agency" segments={[
                    { color: C.green, value: 25, name: 'With appt.', pct: '50%' },
                    { color: C.blue, value: 25, name: 'Walk-in', pct: '50%' },
                    { color: C.track, value: 3, name: 'Cancel', pct: '—' },
                    { color: C.red, value: 2, name: 'No-show', pct: '—' },
                  ]} />
                </Card>
              </Grid>
              <Grid item xs={12} sm={6}>
                <Card gno="08" title="Agency customer type">
                  <Donut size={112} center="18" label="Brought" segments={[
                    { color: C.blue, value: 12, name: 'New', pct: '65%' },
                    { color: C.gold, value: 6, name: 'Existing', pct: '35%' },
                  ]} />
                </Card>
              </Grid>
            </Grid>

            <Card gno="07" title="Agency → brought customer?" right={<Legend items={[{ c: C.gold, n: 'With customer' }, { c: C.track, n: 'Without' }]} />}>
              <HBars stacked rows={[
                { label: 'Agency A', value: '8/10', pct: 80, seg2: 20, c1: C.gold, c2: C.track },
                { label: 'Agency B', value: '6/8', pct: 75, seg2: 25, c1: C.gold, c2: C.track },
                { label: 'Agency C', value: '4/6', pct: 67, seg2: 33, c1: C.gold, c2: C.track },
                { label: 'Agency D', value: '2/5', pct: 40, seg2: 60, c1: C.gold, c2: C.track },
              ]} />
              <Typography sx={{ fontSize: 10.5, color: 'text.secondary', mt: 1.25 }}>Bringing most customers · <b>Agency A (8)</b></Typography>
            </Card>

            <Grid container spacing={2}>
              <Grid item xs={12} sm={6}>
                <Card gno="09" title="Agency purpose">
                  <HBars rows={[
                    { label: 'Project info', value: 14, pct: 100 },
                    { label: 'Site visit', value: 11, pct: 78 },
                    { label: 'Price disc.', value: 8, pct: 57 },
                    { label: 'Unit select', value: 5, pct: 36 },
                    { label: 'Booking', value: 3, pct: 21 },
                  ]} />
                </Card>
              </Grid>
              <Grid item xs={12} sm={6}>
                <Card gno="10" title="Owner / team" right={<Pill label="Elite" tone="gold" />}>
                  <HBars rows={[
                    { label: 'Elite', value: 18, pct: 100, top: true, color: `linear-gradient(90deg,${C.green},${alpha(C.green, 0.6)})` },
                    { label: 'Prime', value: 14, pct: 78, color: `linear-gradient(90deg,${C.green},${alpha(C.green, 0.6)})` },
                    { label: 'Luxury', value: 10, pct: 56, color: `linear-gradient(90deg,${C.green},${alpha(C.green, 0.6)})` },
                    { label: 'Intl', value: 8, pct: 44, color: `linear-gradient(90deg,${C.green},${alpha(C.green, 0.6)})` },
                  ]} />
                </Card>
              </Grid>
            </Grid>
          </Stack>
        </Grid>

        {/* CUSTOMER */}
        <Grid item xs={12} lg={6}>
          <Stack gap={2}>
            <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
              <BranchHead label="◉ CUSTOMER BRANCH" kpi={50} tone="cu" />
              <Box sx={{ p: 1.75 }}>
                <Stack direction="row" alignItems="baseline" gap={1} mb={1.5}>
                  <Box component="span" sx={{ fontWeight: 800, fontSize: 9, color: 'warning.dark', bgcolor: alpha(C.amber, 0.16), px: 0.75, py: 0.25, borderRadius: 0.75 }}>11</Box>
                  <Typography sx={{ fontSize: 13, fontWeight: 700 }}>Walk-in vs Online</Typography>
                </Stack>
                <Donut center="50" label="Customers" segments={[
                  { color: C.green, value: 20, name: 'Walk-in', pct: '40%' },
                  { color: C.purple, value: 30, name: 'Online', pct: '60%' },
                ]} />
              </Box>
            </Paper>

            <Card gno="15" title="Online lead funnel" right={<Pill label="⚠ Drop 2nd→3rd" tone="red" />}>
              <Funnel rows={[
                { label: 'Open', count: 30, pct: '100%', width: 100, color: C.blue },
                { label: '1st follow-up', count: 20, pct: '67%', width: 67, color: alpha(C.blue, 0.9) },
                { label: '2nd follow-up', count: 14, pct: '70%', width: 47, color: alpha(C.blue, 0.8) },
                { label: '3rd follow-up', count: 9, pct: '64%', width: 30, color: C.orange, warn: '−36%' },
                { label: 'Interested', count: 11, pct: '—', width: 37, color: C.teal },
                { label: 'Opportunity', count: 7, pct: '64%', width: 23, color: C.green },
                { label: 'Booking', count: 4, pct: '57%', width: 15, color: C.gold },
              ]} />
            </Card>

            <Grid container spacing={2}>
              <Grid item xs={12} sm={6}>
                <Card gno="13·17" title="Customer purpose">
                  <HBars rows={[
                    { label: 'Price', value: 18, pct: 100, top: true, color: `linear-gradient(90deg,${C.amber},${alpha(C.amber, 0.6)})` },
                    { label: 'Promotion', value: 14, pct: 78 },
                    { label: 'Project info', value: 11, pct: 61 },
                    { label: 'Investment', value: 8, pct: 44 },
                    { label: 'Payment', value: 5, pct: 28 },
                  ]} />
                </Card>
              </Grid>
              <Grid item xs={12} sm={6}>
                <Card gno="14·18" title="Customer team" right={<Pill label="Elite" tone="gold" />}>
                  <HBars rows={[
                    { label: 'Elite', value: 20, pct: 100, top: true, color: `linear-gradient(90deg,${C.teal},${alpha(C.teal, 0.6)})` },
                    { label: 'Prime', value: 14, pct: 70, color: `linear-gradient(90deg,${C.teal},${alpha(C.teal, 0.6)})` },
                    { label: 'Luxury', value: 10, pct: 50, color: `linear-gradient(90deg,${C.teal},${alpha(C.teal, 0.6)})` },
                    { label: 'Intl', value: 6, pct: 30, color: `linear-gradient(90deg,${C.teal},${alpha(C.teal, 0.6)})` },
                  ]} />
                </Card>
              </Grid>
            </Grid>

            <Card gno="16" title="Online leads — where they sit">
              <HBars rows={[
                { label: 'Open', value: 30, pct: 100 },
                { label: '1st follow-up', value: 20, pct: 67 },
                { label: '2nd follow-up', value: 14, pct: 47 },
                { label: '3rd follow-up', value: 9, pct: 30 },
                { label: 'Interested', value: 11, pct: 37, color: `linear-gradient(90deg,${C.green},${alpha(C.green, 0.6)})` },
                { label: 'Opportunity', value: 7, pct: 23, color: `linear-gradient(90deg,${C.green},${alpha(C.green, 0.6)})` },
                { label: 'Booking', value: 4, pct: 13, color: `linear-gradient(90deg,${C.amber},${alpha(C.amber, 0.6)})` },
              ]} />
            </Card>
          </Stack>
        </Grid>
      </Grid>

      {/* converge */}
      <FlowLab label="▼ Converge · Team · Project · Purpose" tone="green" />
      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Card gno="19" title="Team comparison — workload & result"
            right={<Legend items={[{ c: C.gold, n: 'Agency' }, { c: C.green, n: 'Walk-in' }, { c: C.purple, n: 'Online' }, { c: C.orange, n: 'Booking' }]} />}>
            <GroupedBars colors={[C.gold, C.green, C.purple, C.orange]} cols={[
              { name: 'Elite', sub: '26 total · 3 book', bars: [100, 74, 88, 20] },
              { name: 'Prime', sub: '22 total · 2 book', bars: [80, 56, 64, 34] },
              { name: 'Luxury', sub: '16 total · 0 book', bars: [56, 40, 44, 8] },
              { name: 'International', sub: '10 total · 1 book', bars: [40, 26, 30, 14] },
            ]} />
          </Card>
        </Grid>
        <Grid item xs={12} md={4}>
          <Card gno="03" title="Project interest" right={<Pill label="#1 FRE Wongamat" tone="gold" />}>
            <HBars rows={[
              { label: 'FRE Wongamat', value: 38, pct: 100, top: true, color: `linear-gradient(90deg,${C.amber},${alpha(C.amber, 0.6)})` },
              { label: 'Lumina', value: 26, pct: 68 },
              { label: 'FRE Jomtien', value: 18, pct: 47 },
              { label: 'FRE Koh Yao', value: 12, pct: 32 },
              { label: 'Other', value: 6, pct: 16 },
            ]} />
            <Typography sx={{ fontSize: 10.5, color: 'text.secondary', mt: 1.25 }}>FRE Wongamat · <b>38 visitor · 11 appt · 6 opp · 1 book</b></Typography>
          </Card>
        </Grid>
        <Grid item xs={12} md={5}>
          <Card gno="20" title="What customers talk about today">
            <HBars rows={[
              { label: 'Price', value: '28%', pct: 100, top: true, color: `linear-gradient(90deg,${C.amber},${alpha(C.amber, 0.6)})` },
              { label: 'Project info', value: '22%', pct: 80 },
              { label: 'Promotion', value: '18%', pct: 66 },
              { label: 'Site visit', value: '13%', pct: 50 },
              { label: 'Investment', value: '9%', pct: 38 },
              { label: 'Payment plan', value: '6%', pct: 26 },
              { label: 'Booking', value: '4%', pct: 14 },
            ]} />
          </Card>
        </Grid>
        <Grid item xs={12} md={4}>
          <Card gno="04" title="Quota / ownership interest">
            <Donut center="72" label="Interested" segments={[
              { color: C.blue, value: 30, name: 'Thai quota', pct: '42%' },
              { color: C.gold, value: 19, name: 'Foreign quota', pct: '26%' },
              { color: C.teal, value: 11, name: 'Thai company', pct: '16%' },
              { color: C.orange, value: 7, name: 'Leasehold', pct: '10%' },
              { color: C.purple, value: 5, name: 'Other', pct: '6%' },
            ]} />
          </Card>
        </Grid>
        <Grid item xs={12} md={3}>
          <Card gno="25" title="Sale / Lease / Rent">
            <Donut size={112} center="7" label="Deals" segments={[
              { color: C.green, value: 5, name: 'Sale', pct: '62%' },
              { color: C.gold, value: 1, name: 'Leasehold', pct: '22%' },
              { color: C.blue, value: 1, name: 'Rent', pct: '16%' },
            ]} />
          </Card>
        </Grid>
        <Grid item xs={12} md={9}>
          <Card gno="21" title="Discussion insight" hint="tap a topic to drill down">
            <Stack direction="row" flexWrap="wrap" gap={1}>
              {([['Price', 28, true], ['Promotion', 22, false], ['Payment plan', 18, false], ['Unit selection', 15, false], ['Investment', 12, false], ['Site visit', 10, false], ['Booking', 8, false], ['Competitor', 5, false]] as [string, number, boolean][]).map(([n, c, hot]) => (
                <Box key={n} sx={{
                  display: 'inline-flex', alignItems: 'center', gap: 1, px: 1.5, py: 1, borderRadius: 1.25,
                  bgcolor: hot ? alpha(C.amber, 0.16) : 'action.hover', border: `1px solid ${hot ? alpha(C.amber, 0.4) : theme.palette.divider}`,
                }}>
                  <Typography sx={{ fontSize: 12, fontWeight: 600 }}>{n}</Typography>
                  <Typography sx={{ fontSize: 15, fontWeight: 800, color: 'warning.dark' }}>{c}</Typography>
                </Box>
              ))}
            </Stack>
          </Card>
        </Grid>
      </Grid>

      {/* additional activity */}
      <FlowLab label="▼ Additional activity today" tone="gold" />
      <Grid container spacing={2}>
        <Grid item xs={12} md={4}>
          <Card gno="23" title="Holding activity" right={<Pill label="14 total" tone="gray" />}>
            <HBars stacked rows={[
              { label: 'Agency', value: 9, pct: 64, seg2: 36, c1: C.green, c2: C.blue },
              { label: 'Direct', value: 5, pct: 40, seg2: 60, c1: C.green, c2: C.blue },
            ]} />
            <Legend items={[{ c: C.green, n: 'New' }, { c: C.blue, n: 'Existing' }]} />
          </Card>
        </Grid>
        <Grid item xs={12} md={5}>
          <Card gno="24" title="Reservation today" right={<Pill label="฿24.6M" tone="gold" />}>
            <Stack direction="row" alignItems="baseline" gap={1.25} mb={1.5}>
              <Typography sx={{ fontWeight: 800, fontSize: 34, lineHeight: 1 }}>7</Typography>
              <Typography sx={{ fontSize: 11, fontWeight: 700, color: 'success.main' }}>▲ +2 vs yest.</Typography>
              <Typography sx={{ fontSize: 11, color: 'text.disabled' }}>reservations · ฿24.6M value</Typography>
            </Stack>
            <HBars rows={[
              { label: 'Agency generated', value: 4, pct: 100, color: `linear-gradient(90deg,${C.amber},${alpha(C.amber, 0.6)})` },
              { label: 'Walk-in', value: 2, pct: 50, color: `linear-gradient(90deg,${C.green},${alpha(C.green, 0.6)})` },
              { label: 'Online', value: 1, pct: 25 },
            ]} />
            <Typography sx={{ fontSize: 10.5, color: 'text.secondary', mt: 1.25 }}>New <b>5</b> · Existing <b>2</b></Typography>
          </Card>
        </Grid>
        <Grid item xs={12} md={3}>
          <Card gno="26" title="Potential value" right={<Pill label="pipeline" tone="blue" />}>
            <Stack alignItems="center" justifyContent="center" sx={{ height: '100%' }}>
              <Typography sx={{ fontWeight: 800, fontSize: 30, color: 'primary.main', lineHeight: 1 }}>฿62.5M</Typography>
              <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 0.5 }}>active pipeline value</Typography>
            </Stack>
          </Card>
        </Grid>
      </Grid>

      {/* executive summary */}
      <FlowLab label="▼ Today at a glance" tone="ink" />
      <Grid container spacing={1.5}>
        {([
          { k: 'Total visitor', v: '100', m: '▲ +18% vs yest.', tone: 'dark' },
          { k: 'Agency', v: '50', m: '25 appt · 25 walk-in' },
          { k: 'Cust. by agency', v: '18', m: '12 new · 6 existing' },
          { k: 'Walk-in / Online', v: '20 / 30', m: 'customers' },
          { k: 'Top project', v: 'FRE Wongamat', m: '38 interested', tone: 'gold' },
          { k: 'Top purpose', v: 'Price', m: '28% of talk' },
          { k: 'Top agency', v: 'Agency A', m: '10 activities' },
          { k: 'Top team', v: 'Elite Team', m: '26 handled' },
          { k: 'Top sales owner', v: 'Henry', m: 'highest volume' },
          { k: 'Opportunities', v: '14', m: '7 online · 7 on-site' },
          { k: 'Reservations', v: '7', m: '4 agency · 3 direct' },
          { k: 'Potential sales value', v: '฿62.5M', m: 'active pipeline', tone: 'dark' },
        ] as { k: string; v: string; m: string; tone?: 'dark' | 'gold' }[]).map((s) => (
          <Grid item xs={6} sm={4} md={2} key={s.k}>
            <SummaryCard k={s.k} v={<Box component="span" sx={{ fontSize: s.v.length > 6 ? 14 : 19 }}>{s.v}</Box>} m={s.m} tone={s.tone} />
          </Grid>
        ))}
      </Grid>

      <Typography sx={{ textAlign: 'center', fontSize: 11, color: 'text.disabled', mt: 3 }}>
        Design preview · CRM Executive 360° flow dashboard · <b>sample data</b> · flow: visitor → source → appointment → customer → purpose → project → owner → team → result.
      </Typography>
    </Box>
  );
}
