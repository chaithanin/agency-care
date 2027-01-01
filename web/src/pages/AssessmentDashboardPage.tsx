/**
 * Assessment Dashboard (FRS 2026-10-19 §5).
 *
 * Four tiles, then the two lists that make them mean something: the average per subject and the
 * average per heading. Every average is printed WITH THE NUMBER OF RATINGS BEHIND IT, which is the
 * one thing the FRS insists on at the end — a 5.0 from a single rating and a 4.6 from forty are
 * different statements about an agency, and a dashboard that shows only the first invites the wrong
 * conclusion.
 *
 * A subject with nothing but drafts does not appear at all. A draft is somebody's unfinished
 * sentence, not a quiet 1 out of 5.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Chip, Grid, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead,
  TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import StarRounded from '@mui/icons-material/StarRounded';
import AssignmentLateRounded from '@mui/icons-material/AssignmentLateRounded';
import FactCheckRounded from '@mui/icons-material/FactCheckRounded';
import ReportProblemRounded from '@mui/icons-material/ReportProblemRounded';
import DownloadRounded from '@mui/icons-material/DownloadRounded';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { TableSkeleton } from '../components/Skeletons';
import { usePageState } from '../hooks/usePageState';
import { exportCsv } from '../utils/csvExport';
import { businessMonth, businessToday } from '../utils/today';
import DrillDown from '../components/DrillDown';
import { ExportOnly } from '../auth/exportAccess';

interface Category { key: string; label: string }

interface SubjectRow { subjectType: string; subjectId: string; subjectName: string; average: number | null; count: number }
interface CategoryRow { category: string; average: number | null; count: number }

interface Dashboard {
  total: number;
  pendingReview: number;
  average: number | null;
  ratedCount: number;
  openComplaints: number;
  bySubject: SubjectRow[];
  byCategory: CategoryRow[];
}

const firstOfMonth = () => `${businessMonth()}-01`;
const today = () => businessToday();

/** The average and the count, never apart. `null` reads as "no ratings", never as zero. */
function Score({ average, count, big = false }: { average: number | null; count: number; big?: boolean }) {
  if (average === null) {
    return <Typography variant={big ? 'body2' : 'caption'} color="text.secondary">No ratings yet</Typography>;
  }
  return (
    <Stack direction="row" spacing={0.5} alignItems="baseline">
      <StarRounded fontSize="small" sx={{ color: 'warning.main', alignSelf: 'center' }} />
      <Typography fontWeight={800} fontSize={big ? 24 : 14}>{average.toFixed(2)}</Typography>
      <Typography variant="caption" color="text.secondary">
        from {count} rating{count === 1 ? '' : 's'}
      </Typography>
    </Stack>
  );
}

/** `to` optional — a tile with nowhere honest to go keeps its old, unclickable look. */
function Tile({ icon, label, children, to }: { icon: React.ReactNode; label: string; children: React.ReactNode; to?: string }) {
  return (
    <DrillDown to={to} label={to ? `Open ${label}` : undefined}>
      <Paper sx={{ p: 2, borderRadius: 2, height: '100%' }}>
        <Stack direction="row" spacing={1} alignItems="center" mb={0.5}>
          {icon}
          <Typography variant="caption" color="text.secondary">{label}</Typography>
        </Stack>
        {children}
      </Paper>
    </DrillDown>
  );
}

export default function AssessmentDashboardPage() {
  const [from, setFrom] = usePageState('assessments.from', firstOfMonth());
  const [to, setTo] = usePageState('assessments.to', today());
  const [subjectType, setSubjectType] = usePageState('assessments.type', '', { url: 'type' });
  const [category, setCategory] = usePageState('assessments.category', '', { url: 'category' });
  const [data, setData] = useState<Dashboard | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.get<Dashboard>('/sale-assessments/dashboard', {
      params: { from, to, subjectType: subjectType || undefined, category: category || undefined },
    })
      .then((r) => setData(r.data))
      .catch((e) => { setData(null); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  }, [from, to, subjectType, category]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    api.get<Category[]>('/sale-assessments/categories')
      .then((r) => setCategories(r.data ?? []))
      .catch(() => setCategories([]));
  }, []);

  const label = useMemo(() => {
    const byKey = new Map(categories.map((c) => [c.key, c.label]));
    return (key: string) => byKey.get(key) ?? key;
  }, [categories]);

  const download = () => {
    if (!data) return;
    // The count goes in the file too. A spreadsheet of averages with no denominator is the same
    // mistake as a tile of averages with no denominator.
    exportCsv(
      ['Type', 'Subject', 'Average', 'Ratings'],
      data.bySubject.map((s) => [s.subjectType, s.subjectName, s.average ?? '', s.count]),
      `assessments-by-subject-${from}-to-${to}.csv`,
    );
  };

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Sales' }, { label: 'Assessment Dashboard' }]} />
      <Typography variant="h5" fontWeight={800} mb={0.5}>Assessment Dashboard</Typography>
      <Typography variant="body2" color="text.secondary" mb={2}>
        Every average is shown with the number of ratings behind it. Read them together: a 5.00 from
        one rating says far less than a 4.20 from thirty. Drafts are never averaged, and a subject
        with nothing but drafts does not appear here at all.
      </Typography>

      <Paper sx={{ p: 2, borderRadius: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} flexWrap="wrap" useFlexGap>
          <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField select size="small" label="Subject" value={subjectType} sx={{ minWidth: 150 }} onChange={(e) => setSubjectType(e.target.value)}>
            <MenuItem value="">Customers and agencies</MenuItem>
            <MenuItem value="agency">Agencies only</MenuItem>
            <MenuItem value="customer">Customers only</MenuItem>
          </TextField>
          <TextField select size="small" label="Heading" value={category} sx={{ minWidth: 190 }} onChange={(e) => setCategory(e.target.value)}>
            <MenuItem value="">Every heading</MenuItem>
            {categories.map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
          </TextField>
          <Box flexGrow={1} />
          <ExportOnly><Button size="small" variant="outlined" startIcon={<DownloadRounded />} onClick={download} disabled={!data?.bySubject.length}>
            Export CSV
          </Button></ExportOnly>
        </Stack>
      </Paper>

      {error ? (
        <LoadError what="the assessment dashboard" error={error} onRetry={load} />
      ) : (
        <>
          <Grid container spacing={2} mb={2}>
            <Grid item xs={12} sm={6} md={3}>
              <Tile icon={<FactCheckRounded fontSize="small" color="action" />} label="Total assessments">
                <Typography fontWeight={800} fontSize={24}>{data?.total ?? 0}</Typography>
                <Typography variant="caption" color="text.secondary">drafts included</Typography>
              </Tile>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Tile icon={<AssignmentLateRounded fontSize="small" color="warning" />} label="Waiting for review">
                <Typography fontWeight={800} fontSize={24}>{data?.pendingReview ?? 0}</Typography>
                <Typography variant="caption" color="text.secondary">sent, not yet decided</Typography>
              </Tile>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Tile icon={<StarRounded fontSize="small" sx={{ color: 'warning.main' }} />} label="Average rating">
                <Score average={data?.average ?? null} count={data?.ratedCount ?? 0} big />
                <Typography variant="caption" color="text.secondary">drafts excluded</Typography>
              </Tile>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <Tile icon={<ReportProblemRounded fontSize="small" color="error" />} label="Open complaints">
                <Typography fontWeight={800} fontSize={24}>{data?.openComplaints ?? 0}</Typography>
                <Typography variant="caption" color="text.secondary">
                  not a rating — these need a finding
                </Typography>
              </Tile>
            </Grid>
          </Grid>

          <Grid container spacing={2}>
            <Grid item xs={12} md={7}>
              <Paper sx={{ p: 2, borderRadius: 2 }}>
                <Typography fontWeight={700} fontSize={13} mb={1}>
                  By subject — lowest first
                </Typography>
                {loading ? (
                  <Table size="small"><TableBody><TableSkeleton rows={5} cols={4} /></TableBody></Table>
                ) : !data?.bySubject.length ? (
                  <EmptyState
                    title="Nothing rated in this period"
                    message="Change the dates, or rate somebody from Sales › Sale Assessment."
                  />
                ) : (
                  <Box sx={{ overflowX: 'auto' }}>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          {['Subject', 'Type', 'Average', 'Ratings'].map((h) => (
                            <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
                          ))}
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {data.bySubject.map((s) => (
                          <TableRow key={`${s.subjectType}:${s.subjectId}`} hover>
                            <TableCell sx={{ fontWeight: 700 }}>{s.subjectName}</TableCell>
                            <TableCell>
                              <Chip size="small" variant="outlined" label={s.subjectType} />
                            </TableCell>
                            <TableCell><Score average={s.average} count={s.count} /></TableCell>
                            <TableCell align="right">
                              {/* said twice on purpose: the column is what a reader sorts and
                                  compares on, and the chip is what they see beside the number */}
                              <Tooltip title={s.count === 1 ? 'One rating only — read it as an anecdote' : ''}>
                                <span>{s.count}</span>
                              </Tooltip>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Box>
                )}
              </Paper>
            </Grid>

            <Grid item xs={12} md={5}>
              <Paper sx={{ p: 2, borderRadius: 2 }}>
                <Typography fontWeight={700} fontSize={13} mb={1}>
                  By heading — what gets marked down
                </Typography>
                {loading ? (
                  <Table size="small"><TableBody><TableSkeleton rows={5} cols={3} /></TableBody></Table>
                ) : !data?.byCategory.length ? (
                  <Typography variant="caption" color="text.secondary">Nothing rated in this period.</Typography>
                ) : (
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        {['Heading', 'Average', 'Ratings'].map((h) => (
                          <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
                        ))}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.byCategory.map((c) => (
                        <TableRow key={c.category} hover>
                          <TableCell>{label(c.category)}</TableCell>
                          <TableCell><Score average={c.average} count={c.count} /></TableCell>
                          <TableCell align="right">{c.count}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </Paper>
            </Grid>
          </Grid>

          <Typography variant="caption" color="text.secondary" display="block" mt={2}>
            Ratings and complaints are counted separately on purpose. A rating is an opinion; a
            complaint is an event somebody has to look into, and averaging the two would let a run
            of mild feedback bury one serious incident.
          </Typography>
        </>
      )}
    </Box>
  );
}
