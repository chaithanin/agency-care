/**
 * Sale Assessment — rate a Customer or an Agency (FRS 2026-10-19, FR-01/02/03/06 and §5).
 *
 * One page, three jobs, in the order the work actually happens:
 *
 *   1. find the person or agency (FR-01), and SEE THEIR HISTORY BEFORE rating them — that is the
 *      point of the lookup in the spec, not a convenience;
 *   2. rate them, as a draft or sent for review (FR-02/03);
 *   3. read the figures, with the number of ratings beside every average (§5).
 *
 * The average and its count are never shown apart. "5.0" from one rating and "4.6" from forty are
 * different statements about an agency, and the spec closes on exactly that risk.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid,
  MenuItem, Paper, Rating, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import StarRounded from '@mui/icons-material/StarRounded';
import SearchRounded from '@mui/icons-material/SearchRounded';
import HistoryRounded from '@mui/icons-material/HistoryRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import Attachments from '../components/Attachments';
import EmptyState from '../components/EmptyState';
import FromToDates from '../components/FromToDates';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import PeopleFilterSelect from '../components/PeopleFilterSelect';
import { TableSkeleton } from '../components/Skeletons';
import { formatDate, formatDateTime } from '../utils/format';
import { NO_DATES, chosenDates, datesApply, datesParams, type FromTo } from '../utils/listFilters';
import type { PersonOption } from '../utils/peopleFilter';
import { usePageState } from '../hooks/usePageState';
import { usePageScope } from '../components/pageBar/PageScope';

type SubjectType = 'customer' | 'agency';

interface Category { id: string; key: string; label: string; appliesTo: string; isActive: boolean; sortOrder: number }

interface Subject {
  id: string;
  name: string | null;
  code?: string | null;
  phone?: string | null;
  mobile?: string | null;
  email?: string | null;
  contactName?: string | null;
  province?: string | null;
  agencyName?: string | null;
  average: number | null;
  count: number;
}

interface Assessment {
  id: string;
  subjectType: string;
  subjectId: string;
  subjectName: string | null;
  saleOwnerId: string;
  saleOwnerName: string | null;
  assessedAt: string;
  category: string;
  rating: number;
  comments: string | null;
  status: string;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}

interface Complaint {
  id: string; requestNo: string; subject: string; priority: string; status: string;
  createdAt: string; completedAt: string | null; slaDueAt: string | null;
}

interface History {
  assessments: Assessment[];
  complaints: Complaint[];
  average: number | null;
  count: number;
  byCategory: { category: string; average: number | null; count: number }[];
}

const STATUS_COLOR: Record<string, 'default' | 'info' | 'warning' | 'success'> = {
  draft: 'default', submitted: 'info', under_review: 'warning', reviewed: 'success',
};
const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', submitted: 'Sent for review', under_review: 'Under review', reviewed: 'Reviewed',
};

/** The average and the count, always together. `null` reads as "no ratings yet", never as zero. */
function Score({ average, count }: { average: number | null; count: number }) {
  if (average === null) {
    return <Typography variant="caption" color="text.secondary">No ratings yet</Typography>;
  }
  return (
    <Stack direction="row" spacing={0.5} alignItems="center">
      <StarRounded fontSize="small" sx={{ color: 'warning.main' }} />
      <Typography variant="body2" fontWeight={700}>{average.toFixed(2)}</Typography>
      <Typography variant="caption" color="text.secondary">
        from {count} rating{count === 1 ? '' : 's'}
      </Typography>
    </Stack>
  );
}

export default function SaleAssessmentPage() {
  const { user } = useAuth();
  const isReviewer = can(user, ADMIN_ROLES);

  const [subjectType, setSubjectType] = useState<SubjectType>('agency');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Subject[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState('');

  const [chosen, setChosen] = useState<Subject | null>(null);
  const [history, setHistory] = useState<History | null>(null);

  const [categories, setCategories] = useState<Category[]>([]);
  const [rows, setRows] = useState<Assessment[]>([]);
  const [totals, setTotals] = useState<{ total: number; pendingReview: number; average: number | null; ratedCount: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [form, setForm] = useState({ category: '', rating: 0, comments: '' });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Assessment | null>(null);
  const [reviewing, setReviewing] = useState<Assessment | null>(null);
  const [reviewNote, setReviewNote] = useState('');

  // #40: the day it was assessed, From–To, and for a reviewer the sellers who wrote it. The list is
  // the newest 500, so both are asked of the server, and the totals above count what they leave.
  // A seller has no Seller filter: they only ever see their own.
  const [dates, setDates] = usePageState<FromTo>('assessments.dates', NO_DATES);
  const [sellers, setSellers] = usePageState<string[]>('assessments.sellers', [], { url: 'seller' });
  const [people, setPeople] = useState<PersonOption[]>([]);
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30)
  usePageScope({
    dates: { value: dates, set: setDates },
    seller: isReviewer ? { people, current: sellers, set: (id) => setSellers(id ? [id] : []) } : undefined,
  });
  const range = chosenDates(dates);
  const filterKey = JSON.stringify({ ...datesParams(range), ...(isReviewer && sellers.length ? { saleOwnerId: sellers.join(',') } : {}) });
  useEffect(() => {
    if (!isReviewer) return;
    api.get<PersonOption[]>('/users/options').then((r) => setPeople(r.data ?? [])).catch(() => setPeople([]));
  }, [isReviewer]);

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.get<{ rows: Assessment[]; totals: typeof totals }>('/sale-assessments', { params: JSON.parse(filterKey) })
      .then((r) => { setRows(r.data.rows ?? []); setTotals(r.data.totals ?? null); })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [filterKey]);

  useEffect(() => { load(); }, [load]);

  // The headings come from the SERVER for the chosen kind of subject: "Payment / Commission" is an
  // agency matter, and the page must not offer what the server would refuse.
  useEffect(() => {
    api.get<Category[]>('/sale-assessments/categories', { params: { subject: subjectType } })
      .then((r) => setCategories(r.data ?? []))
      .catch(() => setCategories([]));
    setForm((f) => ({ ...f, category: '' }));
  }, [subjectType]);

  const search = () => {
    if (q.trim().length < 2) { setSearchErr('Type at least two characters'); return; }
    setSearching(true); setSearchErr('');
    api.get<Subject[]>('/sale-assessments/lookup', { params: { subject: subjectType, q } })
      .then((r) => setFound(r.data ?? []))
      .catch((e) => { setFound([]); setSearchErr(errMsg(e)); })
      .finally(() => setSearching(false));
  };

  const choose = (s: Subject) => {
    setChosen(s); setHistory(null);
    api.get<History>(`/sale-assessments/history/${subjectType}/${s.id}`)
      .then((r) => setHistory(r.data))
      .catch((e) => setSearchErr(errMsg(e)));
  };

  // `?agencyId=&name=` - opened from an agency's Assessments tab: that agency is already chosen (2026-11-26)
  const [searchParams] = useSearchParams();
  useEffect(() => {
    const agencyId = searchParams.get('agencyId');
    if (!agencyId) return;
    setSubjectType('agency');
    choose({ id: agencyId, name: searchParams.get('name') || null, average: null, count: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = (send: boolean) => {
    if (!chosen) return;
    setSaving(true); setError('');
    api.post<Assessment>('/sale-assessments', {
      subjectType, subjectId: chosen.id, category: form.category,
      rating: form.rating, comments: form.comments || undefined,
      status: send ? 'submitted' : 'draft',
    })
      .then((r) => {
        setSaved(r.data);
        setForm({ category: '', rating: 0, comments: '' });
        load();
        choose(chosen);
      })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setSaving(false));
  };

  const submitRow = (id: string) => {
    api.patch(`/sale-assessments/${id}/submit`).then(load).catch((e) => setError(errMsg(e)));
  };

  const doReview = (status: 'under_review' | 'reviewed') => {
    if (!reviewing) return;
    api.patch(`/sale-assessments/${reviewing.id}/review`, { status, reviewNote })
      .then(() => { setReviewing(null); setReviewNote(''); load(); })
      .catch((e) => setError(errMsg(e)));
  };

  const label = useMemo(() => {
    const byKey = new Map(categories.map((c) => [c.key, c.label]));
    return (key: string) => byKey.get(key) ?? key;
  }, [categories]);

  const canSave = !!chosen && !!form.category && form.rating >= 1;

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Sales' }, { label: 'Sale Assessment' }]} />
      <Typography variant="h5" fontWeight={800} mb={0.5}>Sale Assessment</Typography>
      <Typography variant="body2" color="text.secondary" mb={2}>
        Rate a customer or an agency you have worked with. Look at their history first — that is
        what this is for. A complaint about something that happened is a separate record, raised
        from Help Requests, so one serious incident is never averaged away by mild feedback.
      </Typography>

      {totals && (
        <Paper sx={{ p: 2, borderRadius: 2, mb: 2 }}>
          <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap alignItems="center">
            <Box>
              <Typography variant="caption" color="text.secondary" display="block">Assessments</Typography>
              <Typography fontWeight={800}>{totals.total}</Typography>
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary" display="block">Waiting for review</Typography>
              <Typography fontWeight={800}>{totals.pendingReview}</Typography>
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary" display="block">Average rating</Typography>
              <Score average={totals.average} count={totals.ratedCount} />
            </Box>
            <Box flexGrow={1} />
            <Typography variant="caption" color="text.secondary">
              Drafts are counted in Assessments but never in the average.
            </Typography>
          </Stack>
        </Paper>
      )}

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
      {saved && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSaved(null)}>
          Saved as {STATUS_LABEL[saved.status] ?? saved.status}. Attach the evidence below if you have any.
          <Box mt={1}><Attachments entity="sale_assessment" id={saved.id} dense label="Evidence" /></Box>
        </Alert>
      )}

      <Grid container spacing={2}>
        {/* ── 1. find who ─────────────────────────────────────────────────── */}
        <Grid item xs={12} md={5}>
          <Paper sx={{ p: 2, borderRadius: 2 }}>
            <Typography fontWeight={700} fontSize={13} mb={1}>1 · Who are you assessing?</Typography>
            <ToggleButtonGroup
              exclusive size="small" fullWidth value={subjectType} sx={{ mb: 1.5 }}
              onChange={(_, v) => { if (v) { setSubjectType(v); setFound([]); setChosen(null); setHistory(null); } }}
            >
              <ToggleButton value="agency">Agency</ToggleButton>
              <ToggleButton value="customer">Customer</ToggleButton>
            </ToggleButtonGroup>

            <Stack direction="row" spacing={1}>
              <TextField
                size="small" fullWidth value={q} label="Name, code, phone or email"
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') search(); }}
              />
              <Button variant="contained" startIcon={<SearchRounded />} onClick={search} disabled={searching}>
                {searching ? '…' : 'Find'}
              </Button>
            </Stack>
            {searchErr && <Alert severity="warning" sx={{ mt: 1 }}>{searchErr}</Alert>}

            {found.length > 0 && (
              <Box mt={1.5} sx={{ maxHeight: 280, overflowY: 'auto' }}>
                {found.map((s) => (
                  <Paper
                    key={s.id} variant="outlined" onClick={() => choose(s)}
                    sx={{
                      p: 1, mb: 0.75, cursor: 'pointer', borderRadius: 1.5,
                      borderColor: chosen?.id === s.id ? 'primary.main' : undefined,
                    }}
                  >
                    <Typography fontWeight={700} fontSize={13}>{s.name ?? '(no name)'}</Typography>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {[s.code, s.province, s.contactName, s.phone ?? s.mobile, s.email, s.agencyName]
                        .filter(Boolean).join(' · ') || '—'}
                    </Typography>
                    <Box mt={0.5}><Score average={s.average} count={s.count} /></Box>
                  </Paper>
                ))}
              </Box>
            )}
            {!searching && !found.length && q.trim().length >= 2 && !searchErr && (
              <Typography variant="caption" color="text.secondary" display="block" mt={1.5}>
                Nobody matched. This searches the records Agency Care already holds — it does not
                create a new customer or agency.
              </Typography>
            )}
          </Paper>
        </Grid>

        {/* ── 2. their history, BEFORE rating ────────────────────────────── */}
        <Grid item xs={12} md={7}>
          <Paper sx={{ p: 2, borderRadius: 2 }}>
            <Stack direction="row" alignItems="center" spacing={1} mb={1}>
              <HistoryRounded fontSize="small" color="action" />
              <Typography fontWeight={700} fontSize={13}>
                2 · {chosen ? chosen.name ?? '(no name)' : 'History'}
              </Typography>
              <Box flexGrow={1} />
              {history && <Score average={history.average} count={history.count} />}
            </Stack>

            {!chosen ? (
              <Typography variant="caption" color="text.secondary">
                Choose somebody on the left to see how they have been rated and whether anything has
                been raised about them.
              </Typography>
            ) : !history ? (
              <Table size="small"><TableBody><TableSkeleton rows={3} cols={4} /></TableBody></Table>
            ) : (
              <>
                {history.byCategory.length > 0 && (
                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap mb={1.5}>
                    {history.byCategory.map((c) => (
                      <Tooltip key={c.category} title={`${c.count} rating${c.count === 1 ? '' : 's'}`}>
                        <Chip
                          size="small" variant="outlined"
                          label={`${label(c.category)} ${c.average?.toFixed(1) ?? '—'}`}
                        />
                      </Tooltip>
                    ))}
                  </Stack>
                )}

                {history.complaints.length > 0 && (
                  <Alert severity="warning" sx={{ mb: 1.5 }}>
                    <b>{history.complaints.length}</b> complaint
                    {history.complaints.length === 1 ? '' : 's'} on record.
                    {' '}
                    {history.complaints.filter((c) => !c.completedAt).length} still open. A complaint
                    is what somebody reported, not a finding — read the outcome before you act on it.
                  </Alert>
                )}

                {history.assessments.length === 0 ? (
                  <Typography variant="caption" color="text.secondary">
                    No assessments yet. Yours would be the first.
                  </Typography>
                ) : (
                  <Box sx={{ overflowX: 'auto' }}>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          {['When', 'Heading', 'Rating', 'By', 'Status'].map((h) => (
                            <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
                          ))}
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {history.assessments.map((a) => (
                          <TableRow key={a.id} hover>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(a.assessedAt)}</TableCell>
                            <TableCell>{label(a.category)}</TableCell>
                            <TableCell><Rating size="small" value={a.rating} readOnly /></TableCell>
                            <TableCell>{a.saleOwnerName ?? '—'}</TableCell>
                            <TableCell>
                              <Chip size="small" color={STATUS_COLOR[a.status] ?? 'default'} label={STATUS_LABEL[a.status] ?? a.status} />
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Box>
                )}
              </>
            )}
          </Paper>
        </Grid>

        {/* ── 3. rate them ──────────────────────────────────────────────── */}
        <Grid item xs={12}>
          <Paper sx={{ p: 2, borderRadius: 2 }}>
            <Typography fontWeight={700} fontSize={13} mb={1.5}>3 · Your assessment</Typography>
            <Grid container spacing={2} alignItems="flex-start">
              <Grid item xs={12} sm={4}>
                <TextField
                  select size="small" fullWidth label="Heading" value={form.category}
                  disabled={!chosen}
                  onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                >
                  {categories.map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
                </TextField>
                <Typography variant="caption" color="text.secondary">
                  The headings offered are the ones that apply to {subjectType === 'agency' ? 'an agency' : 'a customer'}.
                </Typography>
              </Grid>
              <Grid item xs={12} sm={3}>
                <Typography variant="caption" color="text.secondary" display="block">Rating</Typography>
                <Rating
                  value={form.rating} disabled={!chosen}
                  onChange={(_, v) => setForm((f) => ({ ...f, rating: v ?? 0 }))}
                />
                <Typography variant="caption" color="text.secondary" display="block">
                  Whole stars, 1 to 5.
                </Typography>
              </Grid>
              <Grid item xs={12} sm={5}>
                <TextField
                  size="small" fullWidth multiline rows={2} label="Comments" value={form.comments}
                  disabled={!chosen}
                  onChange={(e) => setForm((f) => ({ ...f, comments: e.target.value }))}
                />
              </Grid>
            </Grid>
            <Stack direction="row" spacing={1} mt={2} flexWrap="wrap" useFlexGap>
              <Button variant="outlined" disabled={!canSave || saving} onClick={() => save(false)}>
                Save as draft
              </Button>
              <Button variant="contained" disabled={!canSave || saving} onClick={() => save(true)}>
                Save and send for review
              </Button>
              <Box flexGrow={1} />
              <Typography variant="caption" color="text.secondary" alignSelf="center">
                A draft is yours alone and counts towards no figure. Once sent, it is evidence and
                you can no longer change it.
              </Typography>
            </Stack>
          </Paper>
        </Grid>

        {/* ── my assessments ────────────────────────────────────────────── */}
        <Grid item xs={12}>
          <Paper sx={{ p: 2, borderRadius: 2 }}>
            <Typography fontWeight={700} fontSize={13} mb={1}>
              {isReviewer ? 'All assessments' : 'My assessments'}
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap mb={1.5}>
              <FromToDates what="Assessed" value={dates} onChange={setDates} backwards={range === 'backwards'} />
              {isReviewer && (
                <PeopleFilterSelect label="Seller" allLabel="All sellers" noun="seller" people={people}
                  value={sellers} onChange={setSellers} />
              )}
            </Stack>
            {error ? (
              <LoadError what="assessments" error={error} onRetry={load} />
            ) : loading ? (
              <Table size="small"><TableBody><TableSkeleton rows={4} cols={7} /></TableBody></Table>
            ) : rows.length === 0 && (datesApply(range) || sellers.length > 0) ? (
              <EmptyState
                title="No assessment on these dates or by these sellers"
                message="Choose other dates or sellers, or clear them."
                onCreate={() => { setDates(NO_DATES); setSellers([]); }} createLabel="Clear the filters"
              />
            ) : rows.length === 0 ? (
              <EmptyState
                title="Nothing assessed yet"
                message="Find a customer or an agency above, read their history, and rate them."
              />
            ) : (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      {['When', 'Subject', 'Heading', 'Rating', 'By', 'Status', ''].map((h) => (
                        <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {rows.map((a) => (
                      <TableRow key={a.id} hover>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(a.assessedAt)}</TableCell>
                        <TableCell>
                          {a.subjectName ?? a.subjectId}
                          <Typography variant="caption" color="text.secondary" display="block">
                            {a.subjectType}
                          </Typography>
                        </TableCell>
                        <TableCell>{label(a.category)}</TableCell>
                        <TableCell><Rating size="small" value={a.rating} readOnly /></TableCell>
                        <TableCell>{a.saleOwnerName ?? '—'}</TableCell>
                        <TableCell>
                          <Chip size="small" color={STATUS_COLOR[a.status] ?? 'default'} label={STATUS_LABEL[a.status] ?? a.status} />
                          {a.reviewedAt && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              {a.reviewedByName ?? 'reviewed'} · {formatDateTime(a.reviewedAt)}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          {a.status === 'draft' && (
                            <Button size="small" onClick={() => submitRow(a.id)}>Send</Button>
                          )}
                          {isReviewer && a.status !== 'draft' && a.status !== 'reviewed' && (
                            <Button size="small" onClick={() => { setReviewing(a); setReviewNote(a.reviewNote ?? ''); }}>
                              Review
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}
          </Paper>
        </Grid>
      </Grid>

      <Dialog open={!!reviewing} onClose={() => setReviewing(null)} fullWidth maxWidth="sm">
        <DialogTitle>Review this assessment</DialogTitle>
        <DialogContent>
          {reviewing && (
            <>
              <Typography variant="body2" mb={1}>
                {reviewing.subjectName} · {label(reviewing.category)} · {reviewing.rating}/5 ·
                {' '}by {reviewing.saleOwnerName ?? '—'}
              </Typography>
              {reviewing.comments && (
                <Alert severity="info" sx={{ mb: 2 }}>{reviewing.comments}</Alert>
              )}
              <Divider sx={{ mb: 2 }} />
              <TextField
                fullWidth multiline rows={3} size="small" label="Review note"
                value={reviewNote} onChange={(e) => setReviewNote(e.target.value)}
              />
              <Typography variant="caption" color="text.secondary" display="block" mt={1}>
                The note and who wrote it are kept with the assessment, and the change is written to
                the audit trail with the old value as well as the new.
              </Typography>
              <Box mt={2}>
                <Attachments entity="sale_assessment" id={reviewing.id} dense label="Evidence" readOnly />
              </Box>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReviewing(null)}>Cancel</Button>
          <Button onClick={() => doReview('under_review')}>Need more information</Button>
          <Button variant="contained" onClick={() => doReview('reviewed')}>Mark reviewed</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
