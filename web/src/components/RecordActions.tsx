import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Menu, MenuItem, Stack } from '@mui/material';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import BusinessRoundedIcon from '@mui/icons-material/BusinessRounded';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import AddTaskDialog from './AddTaskDialog';

/**
 * The buttons under a record listed in a report drill-down (owner, 2026-11-26): "a button that sends
 * us to each activity itself, so we can edit it, add information or assign something there."
 *
 * Three actions, each only when the record has what it needs:
 *  - **Open** — the record's own screen (`link`), where it is edited.
 *  - **Agency profile** — when the record belongs to an agency.
 *  - **Add task** — on the agency, on the customer (as a CRM task on their lead), or on the deal.
 *    A deal goes through the deal's own task route, which fills the lead, agency and customer from it.
 *
 * Every action leaves the report; none of them changes anything until the person does so on the
 * screen it opens, or saves the task dialog.
 */
export interface RecordRef {
  link?: string | null;
  openLabel?: string;
  agencyId?: string | null;
  agencyName?: string | null;
  leadId?: string | null;
  customerName?: string | null;
  dealId?: string | null;
}

export default function RecordActions({ r, size = 'small' }: { r: RecordRef; size?: 'small' | 'medium' }) {
  const navigate = useNavigate();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [task, setTask] = useState<null | { target: 'agency' | 'customer' | 'deal' }>(null);
  const customer = (r.customerName ?? '').trim();
  const canTaskAgency = !!r.agencyId;
  const canTaskCustomer = !!(r.leadId || customer);
  const canTaskDeal = !!r.dealId;
  const anyTask = canTaskAgency || canTaskCustomer || canTaskDeal;
  const stop = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap onClick={stop}>
      {r.link && (
        <Button size={size} variant="contained" startIcon={<OpenInNewRoundedIcon />} onClick={() => navigate(r.link!)}>
          {r.openLabel ?? 'Open'}
        </Button>
      )}
      {r.agencyId && (
        <Button size={size} variant="outlined" startIcon={<BusinessRoundedIcon />} onClick={() => navigate(`/agencies/${r.agencyId}`)}>
          Agency profile
        </Button>
      )}
      {anyTask && (
        <Button size={size} variant="outlined" startIcon={<AddTaskRoundedIcon />} onClick={(e) => setMenu(e.currentTarget)}>
          Add task
        </Button>
      )}
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
        {canTaskAgency && (
          <MenuItem onClick={() => { setMenu(null); setTask({ target: 'agency' }); }}>
            Task on the agency{r.agencyName ? ` — ${r.agencyName}` : ''}
          </MenuItem>
        )}
        {canTaskCustomer && (
          <MenuItem onClick={() => { setMenu(null); setTask({ target: 'customer' }); }}>
            CRM task on the customer{customer ? ` — ${customer}` : ''}
          </MenuItem>
        )}
        {canTaskDeal && (
          <MenuItem onClick={() => { setMenu(null); setTask({ target: 'deal' }); }}>
            Task on the deal
          </MenuItem>
        )}
      </Menu>
      {task && (
        <AddTaskDialog
          open
          onClose={() => setTask(null)}
          {...(task.target === 'agency'
            ? { agencyId: r.agencyId ?? undefined, originLabel: r.agencyName ?? 'Agency', defaultTitle: `Follow up: ${r.agencyName ?? 'agency'}` }
            : task.target === 'deal'
              ? { dealId: r.dealId ?? undefined, originLabel: customer || 'Deal', defaultTitle: `Follow up: ${customer || 'deal'}` }
              : {
                  customerLeadId: r.leadId ?? undefined,
                  // a customer with no lead record keeps the name on the task, with the agency beside it
                  customerName: r.leadId ? undefined : customer || undefined,
                  agencyId: r.agencyId ?? undefined,
                  originLabel: customer || 'Customer',
                  defaultTitle: `Follow up: ${customer || 'customer'}`,
                })}
        />
      )}
    </Stack>
  );
}
