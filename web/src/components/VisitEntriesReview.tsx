import { Accordion, AccordionDetails, AccordionSummary, Stack, Typography } from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ChecklistRoundedIcon from '@mui/icons-material/ChecklistRounded';

// Minimal shape of the fields this read-only recap displays — a subset of the visit Plan object.
export interface ReviewPlan {
  note?: string;
  purpose?: string[];
  communicationType?: string | null;
  communicationPlatform?: string | null;
  communicationPlatformOther?: string | null;
  nextActionType?: string | null;
  report?: {
    summary?: string; conversation?: string; problems?: string; actionPlan?: string;
    recipientName?: string; nextVisitDate?: string; newLeads?: number;
  } | null;
}

const pretty = (k: string) => k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function Field({ label, value }: { label: string; value?: string | number | null }) {
  if (value === undefined || value === null || value === '') return null;
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline' }}>
      <Typography variant="caption" color="text.secondary" sx={{ minWidth: 130, flexShrink: 0 }}>{label}</Typography>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{value}</Typography>
    </Stack>
  );
}

/**
 * Read-only recap of everything the salesperson has entered across the visit workflow, built purely
 * from the persisted plan. Stays visible during and after the workflow (collapsed by default) so a
 * completed stage's inputs never disappear — the rep can re-open to recheck their notes.
 */
export default function VisitEntriesReview({ plan, defaultExpanded = false }: { plan: ReviewPlan; defaultExpanded?: boolean }) {
  const r = plan.report ?? {};
  const purposes = (plan.purpose ?? []).map(pretty).join(', ');
  const platform = plan.communicationPlatform === 'Others'
    ? (plan.communicationPlatformOther || 'Others')
    : (plan.communicationPlatform || '');
  const comm = plan.communicationType ? `${pretty(plan.communicationType)}${platform ? ` · ${platform}` : ''}` : '';

  const hasAny = !!(purposes || plan.note || comm || r.recipientName || r.summary || r.conversation
    || r.problems || r.actionPlan || r.nextVisitDate || r.newLeads || plan.nextActionType);
  if (!hasAny) return null;

  return (
    <Accordion defaultExpanded={defaultExpanded} disableGutters sx={{ mb: 2 }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Stack direction="row" spacing={1} alignItems="center">
          <ChecklistRoundedIcon fontSize="small" color="action" />
          <Typography fontWeight={700}>Your entries so far</Typography>
        </Stack>
      </AccordionSummary>
      <AccordionDetails>
        <Stack spacing={1}>
          <Field label="Purposes" value={purposes} />
          <Field label="Planning Notes" value={plan.note} />
          <Field label="Call / Text" value={comm} />
          <Field label="Recipient Name" value={r.recipientName} />
          <Field label="Summary" value={r.summary} />
          <Field label="Result / Conversation" value={r.conversation} />
          <Field label="Issues / Problems" value={r.problems} />
          <Field label="Follow-up / Next" value={r.actionPlan} />
          <Field label="Customers brought" value={r.newLeads} />
          <Field label="Next Visit Date" value={r.nextVisitDate} />
          <Field label="Next Action" value={plan.nextActionType ? pretty(plan.nextActionType) : undefined} />
        </Stack>
      </AccordionDetails>
    </Accordion>
  );
}
