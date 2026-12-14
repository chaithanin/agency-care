import { useState } from 'react';
import { Avatar, Badge, Box, ButtonBase, Chip, Collapse, IconButton, Link, Paper, Stack, Tooltip, Typography } from '@mui/material';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import { Link as RouterLink } from 'react-router-dom';

/**
 * The organisation chart on Employee Chat (owner, 2026-12-13: "add here our organization chart design
 * per department and when we click on the photo we can send them message").
 *
 * One card per department. Inside it the reporting lines: a person, a line down, and the people who
 * report to them in a soft panel beneath - a panel rather than one long row, so a department of twenty
 * wraps on a laptop and still reads as one team on a phone. Pressing anyone but yourself opens your
 * direct conversation with them; a green dot says they are connected now.
 *
 * The shape comes from the server (api/src/chat/org-chart.rules.ts); this only draws it.
 */

export interface OrgNode {
  userId: string;
  name: string;
  nickname: string | null;
  photoUrl: string | null;
  title: string;
  online: boolean;
  isMe: boolean;
  reportsToOutside: string | null;
  reports: OrgNode[];
}

export interface OrgGroup {
  key: string;
  name: string;
  fromDepartment: boolean;
  people: number;
  online: number;
  roots: OrgNode[];
}

const initials = (name = '') => name.split(/\s+/).slice(0, 2).map((x) => x[0] ?? '').join('').toUpperCase();
const CARD_W = 136;

function OrgPerson({ node, onMessage, disabled }: { node: OrgNode; onMessage: (n: OrgNode) => void; disabled: boolean }) {
  const face = (
    <Badge color="success" variant="dot" overlap="circular" invisible={!node.online}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      sx={{ '& .MuiBadge-dot': { width: 14, height: 14, borderRadius: '50%', border: '2px solid', borderColor: 'background.paper' } }}>
      <Avatar src={node.photoUrl ?? undefined} alt="" sx={{ width: 60, height: 60, fontWeight: 700, opacity: node.online || node.isMe ? 1 : 0.8 }}>
        {initials(node.name)}
      </Avatar>
    </Badge>
  );
  const body = (
    <Stack alignItems="center" spacing={0.5} sx={{ width: CARD_W, p: 1.25, position: 'relative' }}>
      {face}
      <Typography variant="body2" fontWeight={700} align="center"
        sx={{ lineHeight: 1.25, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere' }}>
        {node.name}{node.nickname ? ` (${node.nickname})` : ''}
      </Typography>
      <Typography variant="caption" color="text.secondary" align="center" noWrap sx={{ maxWidth: '100%' }}>{node.title}</Typography>
      {node.reportsToOutside && (
        <Typography variant="caption" color="text.disabled" align="center" noWrap sx={{ maxWidth: '100%', lineHeight: 1.2 }}>
          Reports to {node.reportsToOutside}
        </Typography>
      )}
      {node.isMe
        ? <Chip size="small" label="You" sx={{ height: 20 }} />
        : (
          <ChatBubbleOutlineRoundedIcon className="msg" fontSize="small" color="primary"
            sx={{ position: 'absolute', top: 8, right: 8, opacity: 0.45, transition: 'opacity .15s' }} />
        )}
    </Stack>
  );
  const frame = {
    borderRadius: 3, border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper',
    transition: 'border-color .15s, box-shadow .15s, transform .15s',
  } as const;
  if (node.isMe) return <Box sx={frame}>{body}</Box>;
  return (
    <Tooltip title={`Message ${node.name}`}>
      <ButtonBase focusRipple disabled={disabled} onClick={() => onMessage(node)} aria-label={`Message ${node.name}`}
        sx={{
          ...frame,
          '&:hover, &.Mui-focusVisible': { borderColor: 'primary.main', boxShadow: 3, transform: 'translateY(-2px)', '& .msg': { opacity: 1 } },
        }}>
        {body}
      </ButtonBase>
    </Tooltip>
  );
}

/** A person, and beneath them the people who report to them. */
function Branch({ node, onMessage, disabled }: { node: OrgNode; onMessage: (n: OrgNode) => void; disabled: boolean }) {
  return (
    <Stack alignItems="center">
      <OrgPerson node={node} onMessage={onMessage} disabled={disabled} />
      {node.reports.length > 0 && (
        <>
          <Box aria-hidden sx={{ width: 2, height: 16, bgcolor: 'divider' }} />
          <Box sx={{
            display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'flex-start', gap: 1.5,
            p: 1.5, borderRadius: 3, border: '1px dashed', borderColor: 'divider', bgcolor: 'action.hover',
          }}>
            {node.reports.map((r) => <Branch key={r.userId} node={r} onMessage={onMessage} disabled={disabled} />)}
          </Box>
        </>
      )}
    </Stack>
  );
}

function Department({ group, onMessage, disabled, canSetDepartments }: {
  group: OrgGroup; onMessage: (n: OrgNode) => void; disabled: boolean; canSetDepartments: boolean;
}) {
  const [open, setOpen] = useState(true);
  return (
    <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}>
      <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap" sx={{ px: 2, py: 1.25, bgcolor: 'action.hover' }}>
        <Box sx={{ minWidth: 0, flex: '1 1 160px' }}>
          <Typography variant="subtitle1" fontWeight={800} noWrap>{group.name}</Typography>
          {!group.fromDepartment && (
            <Typography variant="caption" color="text.secondary">
              No department set — grouped by role.
              {canSetDepartments && <> Set it in <Link component={RouterLink} to="/people/master">People → Master</Link>.</>}
            </Typography>
          )}
        </Box>
        <Chip size="small" label={`${group.people} ${group.people === 1 ? 'person' : 'people'}`} />
        {group.online > 0 && <Chip size="small" color="success" variant="outlined" label={`${group.online} online`} />}
        <IconButton size="small" onClick={() => setOpen((v) => !v)} aria-label={open ? `Hide ${group.name}` : `Show ${group.name}`} aria-expanded={open}>
          <ExpandMoreRoundedIcon sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
        </IconButton>
      </Stack>
      <Collapse in={open} unmountOnExit>
        <Box sx={{ p: 2, overflowX: 'auto' }}>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'flex-start', gap: 2 }}>
            {group.roots.map((n) => <Branch key={n.userId} node={n} onMessage={onMessage} disabled={disabled} />)}
          </Box>
        </Box>
      </Collapse>
    </Paper>
  );
}

export default function OrgChart({ groups, onMessage, disabled = false, canSetDepartments = false }: {
  groups: OrgGroup[];
  onMessage: (n: OrgNode) => void;
  disabled?: boolean;
  /** Managers and admins are told where a missing department is set. */
  canSetDepartments?: boolean;
}) {
  if (!groups.length) {
    return <Typography color="text.secondary" sx={{ p: 2 }}>Nobody on the staff list yet.</Typography>;
  }
  return (
    <Stack spacing={2}>
      {groups.map((g) => (
        <Department key={g.key} group={g} onMessage={onMessage} disabled={disabled} canSetDepartments={canSetDepartments} />
      ))}
    </Stack>
  );
}
